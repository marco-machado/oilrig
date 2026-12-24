import type { AudioHost, AudioVoice, Sound } from '@oilrig/model-api';

export interface RainInputs {
  /** Intensity from 0 to 1. */
  rain: number;
  indoors: boolean;
}

export function createSound(host: AudioHost) {
  const channel = host.createChannel();
  const noise = channel.noise('white');
  let rain: AudioVoice | undefined;
  return {
    ...channel.controls,
    update(_dt, inputs) {
      const { gain, filter, frequency } = rainSettings(inputs);
      if (!rain?.active) rain = noise.play({ loop: true, loopStart: Math.random() * 2, gain: 0, filter, frequency });
      rain.update({ gain, smoothing: 0.5 });
      rain.update({ filter, frequency, smoothing: 0.3 });
    },
  } satisfies Sound<RainInputs>;
}

/** Rain on a roof has its own low-pass response, separate from the outdoor mix. */
export function rainSettings({ rain, indoors }: RainInputs) {
  return {
    gain: rain * (indoors ? 0.1 : 0.22),
    filter: indoors ? 'lowpass' as const : 'highpass' as const,
    frequency: indoors ? 700 : 2200,
  };
}
