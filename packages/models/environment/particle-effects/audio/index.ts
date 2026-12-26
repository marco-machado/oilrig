import type { AudioHost, AudioVoice, Sound } from '@oilrig/model-api';

export interface RainInputs {
  /** Intensity from 0 to 1. */
  rain: number;
  indoors: boolean;
}

export function createSound(host: AudioHost) {
  const channel = host.createChannel();
  const noise = channel.noise('white');
  let openAir: AudioVoice | undefined;
  let roof: AudioVoice | undefined;
  return {
    ...channel.controls,
    update(_dt, inputs) {
      const levels = rainSettings(inputs);
      if (!openAir?.active) openAir = noise.play({ loop: true, loopStart: Math.random() * 2, gain: 0, filter: 'highpass', frequency: 2200 });
      if (!roof?.active) roof = noise.play({ loop: true, loopStart: Math.random() * 2, gain: 0, filter: 'lowpass', frequency: 700 });
      openAir.update({ gain: levels.openAir, smoothing: 0.15 });
      roof.update({ gain: levels.roof, smoothing: 0.15 });
    },
  } satisfies Sound<RainInputs>;
}

/** Crossfade the two loops at doors so neither filter has to switch mid-sound. */
export function rainSettings({ rain, indoors }: RainInputs) {
  return {
    openAir: indoors ? 0 : 0.22 * rain,
    roof: indoors ? 0.1 * rain : 0,
  };
}
