import { createAudioHost } from '@oilrig/audio';
import { createSound as createElevatorSound } from '@oilrig/platform/audio';
import type { Surface, Vec3 } from '@oilrig/shared';

/** Where a looping sample plays from: its source, level, filter and 3D panner. */
export interface LoopVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  panner: PannerNode;
}

// AudioParam.value is the current point on the ramp. Compare its scheduled destination.
const targets = new WeakMap<AudioParam, number>();
export function setTarget(param: AudioParam, value: number, time: number, smoothing: number) {
  if (targets.get(param) === value) return;
  param.setTargetAtTime(value, time, smoothing);
  targets.set(param, value);
}

export const SPEED_OF_SOUND = 343;
const SFX = '/sfx/';

/**
 * Where the door meets its stop in door-slide.mp3 (s): the rollers run up to it and the thud
 * begins there, where the file's level jumps. A newly generated file has it elsewhere: the
 * door test in tests/e2e/render.spec.ts finds the thud in the file itself and fails until this
 * agrees.
 */
const DOOR_STOP = 1.22;

/** Match the impact of each mono step to its own surface and pace. Measure the
 * decoded attack once, since the tails vary in length and the files are lossy. */
export function prepareSteps(samples: Float32Array, rate: number, cuts: Array<[number, number]>) {
  const steps = cuts.map(([offset, duration]) => {
    const start = Math.round(offset * rate);
    const end = Math.min(samples.length, start + Math.round(Math.min(0.08, duration) * rate));
    let energy = 0;
    for (let i = start; i < end; i++) energy += samples[i] ** 2;
    const rms = Math.sqrt(energy / Math.max(1, end - start));
    // Remove up to 12 ms of quiet pre-roll, retaining 1 ms before the attack.
    // Trigger on actual contact, independent of capture or device latency.
    let attack = start;
    while (attack < end && Math.abs(samples[attack]) < rms * 0.1) attack++;
    const trim = Math.max(0, Math.min(0.012, (attack - start) / rate - 0.001));
    return { offset: offset + trim, duration: duration - trim, rms };
  });
  const levels = steps.map(s => s.rms).sort((a, b) => a - b);
  const median = levels[levels.length >> 1];
  return steps.map(({ offset, duration, rms }) => ({
    offset, duration, gain: rms && median ? Math.max(0.6, Math.min(1.6, median / rms)) : 1,
  }));
}

/**
 * Under a roof: the sea, the wind and anything else outdoors come through at about a third of
 * their level (-10 dB) with only their low end left, and the rain is a murmur on the roof.
 */
export const INDOORS = { level: 0.32, cutoff: 520, rain: 0.1 } as const;

/**
 * Ambience (sea, wind, rain, thunder) is synthesized with WebAudio. Footsteps, the drone
 * (its voice is `DroneSound` in world/drone.ts), the elevator and the doors are sound effects
 * generated with ElevenLabs (scripts/sfx.ts):
 * footsteps come as one sprite per surface and gait, cut into single steps that are played
 * in a shuffled order with small pitch and level changes so no two in a row sound alike.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  /** The last gain before the speakers: open only while the person is aboard (`setAudible`). */
  private out!: GainNode;
  private ambience!: BiquadFilterNode;
  /** The level of everything that comes from outdoors: down under a roof. */
  private outdoors!: GainNode;
  /** Whether the listener is under a roof (a room, the drone's cabin), as of the last `update`. */
  indoors = false;
  private white!: AudioBuffer;
  private brown!: AudioBuffer;
  private surfGain!: GainNode;
  private surfFilter!: BiquadFilterNode;
  private washGain!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private rainGain!: GainNode;
  private rainFilter!: BiquadFilterNode;
  private volume = 0.8;
  private windWander = 0;
  private washPhase = 0;
  /** Where the listener is (`setListener`). */
  readonly listenerPos = [0, 0, 0];
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly steps = new Map<string, ReturnType<typeof prepareSteps>>();
  private readonly lastStep = new Map<string, number>();
  elevator?: Awaited<ReturnType<typeof createElevatorSound>>;
  /** Each sliding door's latest sound, and when its door stops (context time). */
  private readonly sliding = new Map<string, { src: AudioBufferSourceNode; gain: GainNode; stops: number }>();
  /**
   * Riding in a vehicle's cabin (the drone sets it): `inside`, its own hum is close and muffled
   * and the outside is quieter; `slipstream`, the speed through the air, is wind rush.
   */
  readonly cabin = { inside: false, slipstream: 0 };
  private loaded: Promise<void> | null = null;

  /** Must be called from a user gesture. */
  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.master.connect(comp).connect(this.out).connect(ctx.destination);
    // Outdoor ambience bus: indoors it is muffled and well down, as behind walls and glass.
    this.ambience = ctx.createBiquadFilter();
    this.ambience.type = 'lowpass';
    this.ambience.frequency.value = 18000;
    this.outdoors = ctx.createGain();
    this.ambience.connect(this.outdoors).connect(this.master);

    this.white = this.noise(ctx, 'white');
    this.brown = this.noise(ctx, 'brown');

    // Surf: brown noise, low-passed, swelling with a slow wave rhythm.
    this.surfFilter = ctx.createBiquadFilter();
    this.surfFilter.type = 'lowpass';
    this.surfFilter.frequency.value = 500;
    this.surfGain = ctx.createGain();
    this.surfGain.gain.value = 0;
    this.loop(this.brown).connect(this.surfFilter).connect(this.surfGain).connect(this.ambience);
    // Wash: band-passed white noise for water slapping the legs.
    const washBand = ctx.createBiquadFilter();
    washBand.type = 'bandpass';
    washBand.frequency.value = 1300;
    washBand.Q.value = 0.7;
    this.washGain = ctx.createGain();
    this.washGain.gain.value = 0;
    this.loop(this.white).connect(washBand).connect(this.washGain).connect(this.ambience);
    // Wind.
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 500;
    this.windFilter.Q.value = 1.4;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.loop(this.white).connect(this.windFilter).connect(this.windGain).connect(this.ambience);
    // Rain (its own filter so indoors can sound like rain on the roof).
    this.rainFilter = ctx.createBiquadFilter();
    this.rainFilter.type = 'highpass';
    this.rainFilter.frequency.value = 2200;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    this.loop(this.white).connect(this.rainFilter).connect(this.rainGain).connect(this.master);
    // The listener and compressor already belong to the game audio context.
    const host = createAudioHost(ctx, this.master, { compress: false });
    const elevator = createElevatorSound(host).then(sound => {
      this.elevator = sound;
    }).catch(error => {
      host.dispose();
      console.warn('Elevator sounds did not load:', error);
    });
    this.loaded = Promise.all([this.loadSamples(), elevator]).then(() => {});
  }

  private async fetchBuffer(name: string) {
    const res = await fetch(SFX + name);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    const buf = await this.ctx!.decodeAudioData(await res.arrayBuffer());
    this.buffers.set(name, buf);
    return buf;
  }

  private async loadSamples() {
    try {
      const res = await fetch(`${SFX}footsteps.json`);
      const cuts: Record<string, Array<[number, number]>> = await res.json();
      const load = async (name: string) => {
        const buffer = await this.fetchBuffer(name);
        const key = /^steps-(.+)\.ogg$/.exec(name)?.[1];
        if (key && cuts[key]) this.steps.set(key, prepareSteps(buffer.getChannelData(0), buffer.sampleRate, cuts[key]));
      };
      // The loops and the surfaces underfoot most often first; the rest follow.
      const first = ['drone-loop.flac', 'steps-wood-walk.ogg', 'steps-wood-run.ogg', 'steps-grating-walk.ogg', 'steps-grating-run.ogg', 'steps-stone-walk.ogg', 'steps-stone-run.ogg'];
      await Promise.all(first.map(load));
      const rest = Object.keys(cuts)
        .map((k) => `steps-${k}.ogg`)
        .filter((n) => !first.includes(n))
        .concat(['door-slide.mp3']);
      await Promise.all(rest.map(load));
    } catch (e) {
      console.warn('Sound effects did not load:', e);
    }
  }

  /** Resolves once the sample files are decoded (or failed to load). */
  ready() {
    return this.loaded ?? Promise.resolve();
  }

  /** Heard aboard, silent on the start screen. The fade runs on the audio clock, so it also happens in a hidden tab. */
  setAudible(on: boolean) {
    if (this.ctx) setTarget(this.out.gain, on ? 1 : 0, this.ctx.currentTime, on ? 0.03 : 0.1);
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) setTarget(this.master.gain, v, this.ctx.currentTime, 0.1);
  }

  private noise(ctx: AudioContext, kind: 'white' | 'brown') {
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') d[i] = w;
      else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
    return buf;
  }

  private loop(buf: AudioBuffer) {
    const s = this.ctx!.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.loopStart = Math.random() * 2;
    s.start(0, Math.random() * 3);
    return s;
  }

  /** Per-frame ambience update. */
  update(dt: number, o: { heightAboveSea: number; windSpeed: number; waveHeight: number; rain: number; indoors: boolean }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const near = Math.max(0, Math.min(1, 1 - (o.heightAboveSea - 2) / 22));
    this.washPhase += dt * (0.12 + o.waveHeight * 0.05);
    const swell = 0.6 + 0.4 * Math.sin(this.washPhase * Math.PI * 2) * Math.sin(this.washPhase * 1.7 + 1);
    const sea = Math.min(1, 0.25 + o.waveHeight * 0.35);
    setTarget(this.surfGain.gain, sea * swell * (0.25 + 0.55 * near), t, 0.3);
    setTarget(this.surfFilter.frequency, 280 + 900 * near + 300 * sea, t, 0.5);
    const slap = Math.max(0, Math.sin(this.washPhase * Math.PI * 2 * 1.3)) ** 6;
    setTarget(this.washGain.gain, near * sea * slap * 0.35, t, 0.08);

    this.windWander += (Math.random() - 0.5) * dt * 3;
    this.windWander *= 0.995;
    // Aboard the drone the slipstream adds to the wind, deeper and steadier than a gust.
    const ws = o.windSpeed + this.cabin.slipstream * 0.7;
    const exposure = 0.55 + 0.45 * (1 - near);
    setTarget(this.windGain.gain, Math.min(0.5, (ws / 18) ** 2 * 0.6) * exposure, t, 0.4);
    setTarget(this.windFilter.frequency, 380 + ws * 25 + this.windWander * 120 - this.cabin.slipstream * 6, t, 0.6);

    // Indoors the rain is a soft drumming on the roof, quieter than the hiss of it outside.
    setTarget(this.rainGain.gain, o.rain * (o.indoors ? INDOORS.rain : 0.22), t, 0.5);
    const rainType = o.indoors ? 'lowpass' : 'highpass';
    if (this.rainFilter.type !== rainType) this.rainFilter.type = rainType;
    setTarget(this.rainFilter.frequency, o.indoors ? 700 : 2200, t, 0.3);
    setTarget(this.ambience.frequency, o.indoors ? INDOORS.cutoff : 18000, t, 0.25);
    // (The drone's cabin lets more through than a room: the slipstream is part of flying it.)
    setTarget(this.outdoors.gain, o.indoors ? (this.cabin.inside ? 0.6 : INDOORS.level) : 1, t, 0.25);
    this.indoors = o.indoors;
  }

  /** Places the listener at the camera. */
  setListener(p: { x: number; y: number; z: number }, forward: { x: number; y: number; z: number }, up: { x: number; y: number; z: number }) {
    const ctx = this.ctx;
    this.listenerPos[0] = p.x;
    this.listenerPos[1] = p.y;
    this.listenerPos[2] = p.z;
    if (!ctx) return;
    const l = ctx.listener;
    const t = ctx.currentTime;
    if (l.positionX) {
      setTarget(l.positionX, p.x, t, 0.02);
      setTarget(l.positionY, p.y, t, 0.02);
      setTarget(l.positionZ, p.z, t, 0.02);
      setTarget(l.forwardX, forward.x, t, 0.02);
      setTarget(l.forwardY, forward.y, t, 0.02);
      setTarget(l.forwardZ, forward.z, t, 0.02);
      setTarget(l.upX, up.x, t, 0.02);
      setTarget(l.upY, up.y, t, 0.02);
      setTarget(l.upZ, up.z, t, 0.02);
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
  }

  private panner(refDistance: number, rolloff = 1) {
    const p = this.ctx!.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = refDistance;
    p.rolloffFactor = rolloff;
    p.maxDistance = 20000;
    return p;
  }

  /** The audio clock, or null before `start`. */
  get now(): number | null {
    return this.ctx ? this.ctx.currentTime : null;
  }

  /** Moves a voice's panner to a point in the world. */
  place(p: PannerNode, x: number, y: number, z: number, smooth = 0.03) {
    const t = this.ctx!.currentTime;
    if (p.positionX) {
      setTarget(p.positionX, x, t, smooth);
      setTarget(p.positionY, y, t, smooth);
      setTarget(p.positionZ, z, t, smooth);
    } else {
      p.setPosition(x, y, z);
    }
  }

  /** A looping sample at a point in the world, silent until its gain is raised; null until the sample has loaded. */
  loopVoice(name: string, refDistance: number, bus: AudioNode = this.master): LoopVoice | null {
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 16000;
    const panner = this.panner(refDistance);
    src.connect(filter).connect(gain).connect(panner).connect(bus);
    src.start(0, Math.random() * buf.duration);
    return { src, gain, filter, panner };
  }

  /**
   * A one-shot sample at a point in the world. With `lands`, the moment `lands.at` s into the
   * file is heard `lands.in` s from now: the sample starts that far ahead of it, part-way in.
   */
  private playAt(name: 'door-slide.mp3', at: Vec3, level = 1, refDistance = 4, lands?: { at: number; in: number }) {
    const ctx = this.ctx;
    const buf = this.buffers.get(name);
    if (!ctx || !buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const rate = 0.96 + Math.random() * 0.08;
    src.playbackRate.value = rate;
    const from = lands ? Math.max(0, lands.at - lands.in * rate) : 0;
    const g = ctx.createGain();
    g.gain.value = from > 0 ? 0 : level;
    if (from > 0) {
      // A sample that starts part-way in fades in, or its first instant is a click.
      g.gain.setValueAtTime(0, ctx.currentTime);
      g.gain.linearRampToValueAtTime(level, ctx.currentTime + 0.08);
    }
    const p = this.panner(refDistance, 1.2);
    this.place(p, at[0], at[1], at[2], 0.001);
    src.connect(g).connect(p).connect(this.master);
    src.start(0, from);
    return { src, gain: g };
  }

  /** A sliding door that will be `seconds` on the move: its rollers, then the thud as it stops. */
  doorSlide(id: string, at: Vec3, seconds: number) {
    const now = this.ctx?.currentTime ?? 0;
    // A door that turns back part-way never reaches the stop its sound was going to thud for.
    const was = this.sliding.get(id);
    if (was && now < was.stops) {
      was.gain.gain.cancelScheduledValues(now);
      was.gain.gain.setTargetAtTime(0, now, 0.02);
      was.src.stop(now + 0.15);
    }
    const voice = this.playAt('door-slide.mp3', at, 0.7, 3, { at: DOOR_STOP, in: seconds });
    if (voice) this.sliding.set(id, { ...voice, stops: now + seconds });
  }

  thunder(delaySeconds: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime + delaySeconds;
    const src = ctx.createBufferSource();
    src.buffer = this.brown;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(900 / (1 + delaySeconds * 0.4), t0);
    f.frequency.exponentialRampToValueAtTime(90, t0 + 3.5);
    const g = ctx.createGain();
    const peak = 1.2 / (1 + delaySeconds * 0.35);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + 0.08 + delaySeconds * 0.05);
    g.gain.exponentialRampToValueAtTime(peak * 0.5, t0 + 1.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 5);
    // Through the outdoor bus: under a roof thunder is a duller, more distant roll.
    src.connect(f).connect(g).connect(this.ambience);
    src.start(t0, Math.random() * 2);
    src.stop(t0 + 5.2);
  }

  /** One footstep of the local player: a random step from the surface's set, never the same one
   * twice running, a little to the left and to the right in turn. */
  footstep(surface: Surface | undefined, run: boolean, strength = 1, left?: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const key = `${surface ?? 'stone'}-${run ? 'run' : 'walk'}`;
    const slices = this.steps.get(key);
    const buf = this.buffers.get(`steps-${key}.ogg`);
    if (!slices?.length || !buf) return;
    let i = Math.floor(Math.random() * slices.length);
    if (slices.length > 1 && i === this.lastStep.get(key)) i = (i + 1 + Math.floor(Math.random() * (slices.length - 1))) % slices.length;
    this.lastStep.set(key, i);
    const { offset, duration, gain } = slices[i];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.94 + Math.random() * 0.12;
    const g = ctx.createGain();
    // Leave room for wind and surf under the close, dry footstep recordings.
    const level = (run ? 0.24 : 0.19) * strength * gain * (0.96 + Math.random() * 0.08);
    g.gain.value = Math.min(1.4, level);
    const pan = ctx.createStereoPanner();
    pan.pan.value = left === undefined ? 0 : left ? -0.14 : 0.14;
    src.connect(g).connect(pan).connect(this.master);
    src.start(ctx.currentTime, offset, duration);
  }
}
