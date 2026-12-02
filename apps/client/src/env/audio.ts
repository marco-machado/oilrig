import type { DronePose, Surface, Vec3 } from '@oilrig/shared';

/** Where a looping sample plays from: its source, level, filter and 3D panner. */
interface LoopVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  panner: PannerNode;
}

// AudioParam.value is the current point on the ramp. Compare its scheduled destination.
const targets = new WeakMap<AudioParam, number>();
function setTarget(param: AudioParam, value: number, time: number, smoothing: number) {
  if (targets.get(param) === value) return;
  param.setTargetAtTime(value, time, smoothing);
  targets.set(param, value);
}

const SPEED_OF_SOUND = 343;
const SFX = '/sfx/';
/**
 * Under a roof: the sea, the wind and anything else outdoors come through at about a third of
 * their level (-10 dB) with only their low end left, and the rain is a murmur on the roof.
 */
const INDOORS = { level: 0.32, cutoff: 520, rain: 0.1 } as const;

/**
 * Ambience (sea, wind, rain, thunder) is synthesized with WebAudio. Footsteps, the drone,
 * the elevator and the doors are sound effects generated with ElevenLabs (scripts/sfx.ts):
 * footsteps come as one sprite per surface and gait, cut into single steps that are played
 * in a shuffled order with small pitch and level changes so no two in a row sound alike.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private ambience!: BiquadFilterNode;
  /** The level of everything that comes from outdoors: down under a roof. */
  private outdoors!: GainNode;
  /** Whether the listener is under a roof (a room, the drone's cabin). */
  private indoors = false;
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
  private readonly listenerPos = [0, 0, 0];
  private readonly buffers = new Map<string, AudioBuffer>();
  private steps: Record<string, Array<[number, number]>> = {};
  private readonly lastStep = new Map<string, number>();
  private leftFoot = false;
  private drone: LoopVoice | null = null;
  private lift: LoopVoice | null = null;
  /** Speed through the air aboard the drone: wind rush in the cabin. */
  private slipstream = 0;
  /** Inside the drone cabin: its own hum is close and muffled, the outside is quieter. */
  private inCabin = false;
  private loaded: Promise<void> | null = null;

  /** Must be called from a user gesture. */
  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    this.master.connect(comp).connect(ctx.destination);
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
    this.loaded = this.loadSamples();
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
      this.steps = await res.json();
      // The loops and the surfaces underfoot most often first; the rest follow.
      const first = ['drone-loop.flac', 'elevator-loop.flac', 'steps-wood-walk.ogg', 'steps-wood-run.ogg', 'steps-grating-walk.ogg', 'steps-grating-run.ogg', 'steps-stone-walk.ogg', 'steps-stone-run.ogg'];
      await Promise.all(first.map((n) => this.fetchBuffer(n)));
      const rest = Object.keys(this.steps)
        .map((k) => `steps-${k}.ogg`)
        .filter((n) => !first.includes(n))
        .concat(['elevator-chime.mp3', 'elevator-doors.mp3', 'door-slide.mp3']);
      await Promise.all(rest.map((n) => this.fetchBuffer(n)));
    } catch (e) {
      console.warn('Sound effects did not load:', e);
    }
  }

  /** Resolves once the sample files are decoded (or failed to load). */
  ready() {
    return this.loaded ?? Promise.resolve();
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
    const ws = o.windSpeed + this.slipstream * 0.7;
    const exposure = 0.55 + 0.45 * (1 - near);
    setTarget(this.windGain.gain, Math.min(0.5, (ws / 18) ** 2 * 0.6) * exposure, t, 0.4);
    setTarget(this.windFilter.frequency, 380 + ws * 25 + this.windWander * 120 - this.slipstream * 6, t, 0.6);

    // Indoors the rain is a soft drumming on the roof, quieter than the hiss of it outside.
    setTarget(this.rainGain.gain, o.rain * (o.indoors ? INDOORS.rain : 0.22), t, 0.5);
    const rainType = o.indoors ? 'lowpass' : 'highpass';
    if (this.rainFilter.type !== rainType) this.rainFilter.type = rainType;
    setTarget(this.rainFilter.frequency, o.indoors ? 700 : 2200, t, 0.3);
    setTarget(this.ambience.frequency, o.indoors ? INDOORS.cutoff : 18000, t, 0.25);
    // (The drone's cabin lets more through than a room: the slipstream is part of flying it.)
    setTarget(this.outdoors.gain, o.indoors ? (this.inCabin ? 0.6 : INDOORS.level) : 1, t, 0.25);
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

  private place(p: PannerNode, x: number, y: number, z: number, smooth = 0.03) {
    const t = this.ctx!.currentTime;
    if (p.positionX) {
      setTarget(p.positionX, x, t, smooth);
      setTarget(p.positionY, y, t, smooth);
      setTarget(p.positionZ, z, t, smooth);
    } else {
      p.setPosition(x, y, z);
    }
  }

  private loopVoice(name: string, refDistance: number, bus: AudioNode): LoopVoice | null {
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
   * Both views aboard the drone travel with its rotors. Only the cabin muffles them.
   */
  setDrone(pose: DronePose | null, aboard: boolean, inCabin: boolean) {
    this.inCabin = inCabin;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.slipstream = aboard && pose ? Math.hypot(...pose.velocity) : 0;
    if (!pose || !pose.visible || pose.rotor < 0.01) {
      if (this.drone) setTarget(this.drone.gain.gain, 0, t, 0.4);
      return;
    }
    this.drone ??= this.loopVoice('drone-loop.flac', 14, this.master);
    const v = this.drone;
    if (!v) return;
    const [x, y, z] = pose.position;
    const lx = x - this.listenerPos[0];
    const ly = y + 1.5 - this.listenerPos[1];
    const lz = z - this.listenerPos[2];
    const dist = Math.max(1, Math.hypot(lx, ly, lz));
    // Doppler from the speed along the line of sight (positive = receding).
    const vr = aboard ? 0 : (pose.velocity[0] * lx + pose.velocity[1] * ly + pose.velocity[2] * lz) / dist;
    const doppler = SPEED_OF_SOUND / (SPEED_OF_SOUND + Math.max(-150, Math.min(150, vr)));
    const rpm = Math.max(0, pose.rotor);
    setTarget(v.src.playbackRate, Math.max(0.3, (0.55 + 0.5 * rpm) * doppler), t, 0.08);
    // Heard from a room it is outside the walls: down, and without its highs.
    const walls = this.indoors && !aboard;
    setTarget(v.gain.gain, Math.min(1.2, rpm * rpm * 1.1) * (inCabin ? 0.55 : walls ? INDOORS.level : 1), t, 0.15);
    // Air absorbs the highs over distance; the cabin muffles them for whoever sits inside.
    const air = Math.max(500, 15000 * Math.exp(-dist / 380));
    setTarget(v.filter.frequency, inCabin ? 1800 : walls ? Math.min(air, 900) : air, t, 0.1);
    this.place(v.panner, x, y + 1.5, z);
  }

  /** The elevator car: motor hum while it travels. */
  setElevator(carCenter: Vec3, moving: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.lift ??= this.loopVoice('elevator-loop.flac', 3, this.master);
    const v = this.lift;
    if (!v) return;
    setTarget(v.gain.gain, moving ? 0.55 : 0, ctx.currentTime, moving ? 0.4 : 0.25);
    this.place(v.panner, carCenter[0], carCenter[1], carCenter[2]);
  }

  /** A one-shot sample at a point in the world. */
  playAt(name: 'elevator-chime.mp3' | 'elevator-doors.mp3' | 'door-slide.mp3', at: Vec3, level = 1, refDistance = 4) {
    const ctx = this.ctx;
    const buf = this.buffers.get(name);
    if (!ctx || !buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;
    const g = ctx.createGain();
    g.gain.value = level;
    const p = this.panner(refDistance, 1.2);
    this.place(p, at[0], at[1], at[2], 0.001);
    src.connect(g).connect(p).connect(this.master);
    src.start();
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
  footstep(surface: Surface | undefined, run: boolean, strength = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    const key = `${surface ?? 'stone'}-${run ? 'run' : 'walk'}`;
    const slices = this.steps[key];
    const buf = this.buffers.get(`steps-${key}.ogg`);
    if (!slices?.length || !buf) return;
    let i = Math.floor(Math.random() * slices.length);
    if (slices.length > 1 && i === this.lastStep.get(key)) i = (i + 1 + Math.floor(Math.random() * (slices.length - 1))) % slices.length;
    this.lastStep.set(key, i);
    const [offset, duration] = slices[i];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.94 + Math.random() * 0.12;
    const g = ctx.createGain();
    const level = (run ? 0.62 : 0.5) * strength * (0.82 + Math.random() * 0.3);
    g.gain.value = Math.min(1.4, level);
    this.leftFoot = !this.leftFoot;
    const pan = ctx.createStereoPanner();
    pan.pan.value = this.leftFoot ? -0.14 : 0.14;
    src.connect(g).connect(pan).connect(this.master);
    src.start(ctx.currentTime, offset, duration);
  }
}
