import type { AudioHost, AudioVoice, Sound } from '@oilrig/model-api';

export interface WindInputs {
  windSpeed: number;
  /** Wind exposure, from 0 (sheltered) to 1 (fully exposed). */
  exposure: number;
  /** The listener's own speed through the air (m/s): a rush added to the wind, deeper and steadier than a gust. */
  slipstream?: number;
  indoors?: boolean;
  /** How much of the wind and thunder is heard indoors. A light cabin lets more through than a room (0.32). */
  indoorLevel?: number;
}

export interface ThunderEvent {
  type: 'thunder';
  delaySeconds: number;
}

export function windLevels({ windSpeed, exposure, slipstream = 0 }: WindInputs, wander = 0) {
  const speed = windSpeed + slipstream * 0.7;
  return {
    gain: Math.min(0.5, (speed / 18) ** 2 * 0.6) * exposure,
    frequency: 380 + speed * 25 + wander * 120 - slipstream * 6,
  };
}

/** Keep the pitch spread and correlation time independent of the update rate. */
export function windWander(previous: number, dt: number, random = Math.random) {
  if (dt <= 0) return previous;
  const keep = Math.exp(-dt / 3.3);
  return previous * keep + (random() - 0.5) * Math.sqrt(12 * (1 - keep * keep)) * 0.144;
}

export function thunderLevels(seconds: number) {
  const delay = Math.max(0, seconds);
  return {
    delay,
    frequency: 900 / (1 + delay * 0.4),
    peak: 1.2 / (1 + delay * 0.35),
    attack: Math.min(1.2, 0.08 + delay * 0.05),
  };
}

export function createSound(host: AudioHost) {
  const channel = host.createChannel();
  const white = channel.noise('white');
  const brown = channel.noise('brown');
  let wind: AudioVoice | undefined;
  let wander = 0;
  return {
    ...channel.controls,
    update(dt, inputs) {
      channel.setIndoors(inputs.indoors ?? false, inputs.indoorLevel);
      if (!wind?.active) wind = white.play({ outdoors: true, loop: true, loopStart: Math.random() * 2, filter: 'bandpass', frequency: 500, q: 1.4, gain: 0 });
      wander = windWander(wander, dt);
      const { gain, frequency } = windLevels(inputs, wander);
      wind.update({ gain, smoothing: 0.4 });
      wind.update({ frequency, smoothing: 0.6 });
    },
    trigger({ delaySeconds }) {
      const { delay, frequency, peak, attack } = thunderLevels(delaySeconds);
      brown.play({
        outdoors: true, delay, offset: Math.random() * 2, duration: 5.2, loop: true,
        frequencyEnvelope: [[0, frequency], [3.5, 90]],
        gainEnvelope: [[0, 0.0001], [attack, peak], [1.2, peak * 0.5], [5, 0.0001]],
      });
    },
  } satisfies Sound<WindInputs, ThunderEvent>;
}
