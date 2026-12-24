import { type AudioPosition, createAudioHost } from '@oilrig/audio';
import { target } from '@oilrig/audio/filters';
import { createSound as createFootsteps } from '@oilrig/audio/footsteps';
import { createSound as createDoorSound } from '@oilrig/bridge/audio';
import { createSound as createMantaSound, type RotorInputs } from '@oilrig/manta/audio';
import { createSound as createSeaSound } from '@oilrig/ocean/audio';
import { createSound as createRainSound } from '@oilrig/particle-effects/audio';
import { createSound as createElevatorSound } from '@oilrig/platform/audio';
import { createSound as createRescueSound } from '@oilrig/rescue-vtol/audio';
import { DIMS, type Surface } from '@oilrig/shared';
import { createSound as createSkySound } from '@oilrig/sky/audio';

/**
 * How much of what is outdoors comes through a roof: about a third of its level (-10 dB). The
 * drone's cabin lets more through than a room: the slipstream is part of flying it.
 */
const INDOORS = { room: 0.32, cabin: 0.6 } as const;

/** What the listener hears the world through, each frame. */
export interface Surroundings {
  heightAboveSea: number;
  windSpeed: number;
  waveHeight: number;
  rain: number;
  /** Under a roof: a room's, or the drone's cabin's. */
  indoors: boolean;
  inCabin: boolean;
  /** The speed of the drone they ride in (m/s): wind rush. */
  slipstream: number;
}

type Host = ReturnType<typeof createAudioHost>;

const createAircraftSound = (host: Host) =>
  DIMS.DRONE.model === 'rescue-vtol' ? createRescueSound(host, Number(DIMS.DRONE.parameters.length)) : createMantaSound(host);

/** The sounds that play samples. */
interface Sampled {
  footsteps: Awaited<ReturnType<typeof createFootsteps>>;
  aircraft: Awaited<ReturnType<typeof createAircraftSound>>;
  elevator: Awaited<ReturnType<typeof createElevatorSound>>;
  doors: Awaited<ReturnType<typeof createDoorSound>>;
}

/** Everything that lives from `start` to `dispose`. */
interface AudioSession {
  ctx: AudioContext;
  /** The last gain before the speakers: open only while the person is aboard (`setAudible`). */
  out: GainNode;
  host: Host;
  sea: ReturnType<typeof createSeaSound>;
  sky: ReturnType<typeof createSkySound>;
  rain: ReturnType<typeof createRainSound>;
  /** Each is there once its samples have loaded. */
  sampled: Partial<Sampled>;
  loaded: Promise<unknown>;
}

/** Starts to load every sampled sound. One that fails is reported and stays silent, and the others play. */
function loadSamples(host: Host, isCurrent: () => boolean) {
  const sampled: Partial<Sampled> = {};
  async function load<K extends keyof Sampled>(key: K, what: string, sound: Promise<Sampled[K]>) {
    try {
      sampled[key] = await sound;
    } catch (error) {
      // Its host went away while it loaded: nothing is wrong.
      if (isCurrent()) console.warn(`${what} did not load:`, error);
    }
  }
  const loaded = Promise.all([
    load('footsteps', 'The footsteps', createFootsteps(host)),
    load('aircraft', 'The drone’s sound', createAircraftSound(host)),
    load('elevator', 'The elevator’s sound', createElevatorSound(host)),
    load('doors', 'The doors’ sound', createDoorSound(host)),
  ]);
  return { sampled, loaded };
}

/** The game's sound: every package's, through one audio host. */
export class SoundEngine {
  private session: AudioSession | null = null;
  // Kept here, so they can be set before there is a session, and the next one starts with them.
  private volume = 0.8;
  private audible = false;

  /** Must be called from a user gesture. */
  start() {
    if (this.session) {
      void this.session.ctx.resume();
      return;
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const out = ctx.createGain();
    out.gain.value = this.audible ? 1 : 0;
    out.connect(ctx.destination);
    const host = createAudioHost(ctx, out, this.volume);
    this.session = {
      ctx, out, host,
      sea: createSeaSound(host),
      sky: createSkySound(host),
      rain: createRainSound(host),
      ...loadSamples(host, () => this.session?.host === host),
    };
  }

  /** Silences everything and gives the audio device back. `start` begins afresh. */
  dispose() {
    if (!this.session) return;
    const { ctx, out, host } = this.session;
    this.session = null;
    host.dispose();
    out.disconnect();
    void ctx.close();
  }

  /** Resolves once the samples are decoded (or failed to load). */
  async ready() {
    await this.session?.loaded;
  }

  /** Heard aboard, silent on the start screen. The fade runs on the audio clock, so it also happens in a hidden tab. */
  setAudible(on: boolean) {
    this.audible = on;
    if (this.session) target(this.session.out.gain, on ? 1 : 0, this.session.ctx.currentTime, on ? 0.03 : 0.1);
  }

  setVolume(v: number) {
    this.volume = v;
    this.session?.host.setVolume(v);
  }

  /** Per-frame ambience update. */
  update(dt: number, { heightAboveSea, windSpeed, waveHeight, rain, indoors, inCabin, slipstream }: Surroundings) {
    if (!this.session) return;
    const { sea, sky, rain: rainfall } = this.session;
    const indoorLevel = inCabin ? INDOORS.cabin : INDOORS.room;
    sea.update(dt, { waveHeight, heightAboveSea, indoors, indoorLevel });
    // Lower down the platform shelters the listener from some of the wind.
    const exposure = 1 - 0.45 * Math.max(0, Math.min(1, 1 - (heightAboveSea - 2) / 22));
    sky.update(dt, { windSpeed, exposure, slipstream, indoors, indoorLevel });
    rainfall.update(dt, { rain, indoors });
  }

  thunder(delaySeconds: number) {
    this.session?.sky.trigger({ type: 'thunder', delaySeconds });
  }

  /** The drone's rotors, each frame. */
  runAircraft(dt: number, rotors: RotorInputs) {
    this.session?.sampled.aircraft?.update(dt, rotors);
  }

  /** A sliding door starts to move, and stops in `seconds`. */
  slideDoor(id: string, position: AudioPosition, seconds: number) {
    this.session?.sampled.doors?.trigger({ type: 'slide', id, position, seconds });
  }

  /** The elevator's landing doors, or the chime that announces them. */
  ringElevator(type: 'open' | 'close' | 'chime', position: AudioPosition) {
    this.session?.sampled.elevator?.trigger({ type, position });
  }

  /** The elevator's motor, each frame. */
  runElevator(dt: number, position: AudioPosition, moving: boolean) {
    this.session?.sampled.elevator?.update(dt, { position, moving });
  }

  /** One footstep of the local player. Without a side it is a landing on both feet. */
  footstep(surface: Surface = 'stone', run: boolean, strength = 1, left?: boolean) {
    this.session?.sampled.footsteps?.trigger({
      surface, gait: run ? 'run' : 'walk', strength, foot: left === undefined ? undefined : left ? 'left' : 'right',
    });
  }

  /** Places the listener at the camera. */
  setListener(p: Vector, forward: Vector, up: Vector) {
    this.session?.host.setListener([p.x, p.y, p.z], [forward.x, forward.y, forward.z], [up.x, up.y, up.z]);
  }
}

interface Vector { x: number; y: number; z: number }
