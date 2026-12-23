import type { AudioHost, AudioVoice, Sound } from '@oilrig/model-api';

export interface WindInputs {
  windSpeed: number;
  /** Wind exposure, from 0 (sheltered) to 1 (fully exposed). */
  exposure: number;
  indoors?: boolean;
}

export interface ThunderEvent {
  type: 'thunder';
  delaySeconds: number;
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
    update(dt, { windSpeed, exposure, indoors = false }) {
      channel.setIndoors(indoors);
      if (!wind?.active) wind = white.play({ outdoors: true, loop: true, filter: 'bandpass', frequency: 500, q: 1.4, gain: 0 });
      if (dt > 0) wander = (wander + (Math.random() - 0.5) * dt * 3) * 0.995;
      wind.update({ gain: Math.min(0.5, (windSpeed / 18) ** 2 * 0.6) * exposure, smoothing: 0.4 });
      wind.update({ frequency: 380 + windSpeed * 25 + wander * 120, smoothing: 0.6 });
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
