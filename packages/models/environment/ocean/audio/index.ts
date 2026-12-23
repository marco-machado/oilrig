import type { AudioHost, AudioVoice, Sound } from '@oilrig/model-api';

export interface OceanInputs {
  heightAboveSea: number;
  waveHeight: number;
  indoors?: boolean;
}

export function seaLevels(phase: number, { heightAboveSea, waveHeight }: OceanInputs) {
  const near = Math.max(0, Math.min(1, 1 - (heightAboveSea - 2) / 22));
  const swell = 0.6 + 0.4 * Math.sin(phase * Math.PI * 2) * Math.sin(phase * 1.7 + 1);
  const sea = Math.min(1, 0.25 + waveHeight * 0.35);
  const slap = Math.max(0, Math.sin(phase * Math.PI * 2 * 1.3)) ** 6;
  return {
    surf: sea * swell * (0.25 + 0.55 * near),
    frequency: 280 + 900 * near + 300 * sea,
    wash: near * sea * slap * 0.35,
  };
}

export function createSound(host: AudioHost) {
  const channel = host.createChannel();
  const brown = channel.noise('brown');
  const white = channel.noise('white');
  let surf: AudioVoice | undefined;
  let wash: AudioVoice | undefined;
  let phase = 0;
  return {
    ...channel.controls,
    update(dt, inputs) {
      channel.setIndoors(inputs.indoors ?? false);
      phase += dt * (0.12 + inputs.waveHeight * 0.05);
      const levels = seaLevels(phase, inputs);
      if (!surf?.active) surf = brown.play({ outdoors: true, loop: true, filter: 'lowpass', frequency: 500, gain: 0 });
      if (!wash?.active) wash = white.play({ outdoors: true, loop: true, filter: 'bandpass', frequency: 1300, q: 0.7, gain: 0 });
      surf.update({ gain: levels.surf, smoothing: 0.3 });
      surf.update({ frequency: levels.frequency, smoothing: 0.5 });
      wash.update({ gain: levels.wash, smoothing: 0.08 });
    },
  } satisfies Sound<OceanInputs>;
}
