/** Optional audio instance. The host supplies seconds, world-space positions in meters,
 * and a separate channel per instance. A sound does not need a visual model. */
export interface Sound<Inputs = object, Event = never> {
  readonly update?: (deltaSeconds: number, inputs: Readonly<Inputs>) => void;
  readonly trigger?: (event: Event) => void;
  readonly setVolume: (volume: number) => void;
  /** Silence current voices. A subsequent trigger or update may play again. */
  readonly stop: () => void;
  /** Release this sound's resources. The host and its other sounds remain usable. */
  readonly dispose: () => void;
}

export type AudioPosition = readonly [x: number, y: number, z: number];
/** Exponential envelope. Times are offsets in seconds from the start of playback. */
export type AudioEnvelope = readonly (readonly [seconds: number, value: number])[];

export interface VoiceUpdate {
  gain?: number;
  rate?: number;
  position?: AudioPosition;
  filter?: 'lowpass' | 'highpass' | 'bandpass';
  frequency?: number;
  /** Time constant in seconds, zero for an immediate change. */
  smoothing?: number;
}

export interface VoiceOptions extends Omit<VoiceUpdate, 'smoothing'> {
  loop?: boolean;
  /** Where a loop starts again (s). Noise loops that each start again elsewhere do not repeat in step. */
  loopStart?: number;
  outdoors?: boolean;
  offset?: number;
  duration?: number;
  delay?: number;
  fadeIn?: number;
  refDistance?: number;
  rolloff?: number;
  pan?: number;
  q?: number;
  gainEnvelope?: AudioEnvelope;
  frequencyEnvelope?: AudioEnvelope;
}

export interface AudioVoice {
  readonly active: boolean;
  update(values: VoiceUpdate): void;
  stop(fadeSeconds?: number): void;
}

export interface AudioClip {
  readonly duration: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
  play(options?: VoiceOptions): AudioVoice;
}

export interface AudioChannel {
  readonly controls: Pick<Sound, 'setVolume' | 'stop' | 'dispose'>;
  load(url: string): Promise<AudioClip>;
  noise(kind: 'white' | 'brown'): AudioClip;
  setIndoors(indoors: boolean, level?: number, cutoff?: number): void;
}

/** Host services available to asset audio factories. No browser or renderer types
 * are needed by a program that consumes model definitions in Node. */
export interface AudioHost {
  readonly now: number;
  readonly listenerPosition: AudioPosition;
  sourceMotion(position: AudioPosition, velocity: AudioPosition): { distance: number; doppler: number };
  createChannel(): AudioChannel;
}
