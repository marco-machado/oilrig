import type { AudioHost, Sound } from '@oilrig/model-api';
import cuts from './footsteps.json' with { type: 'json' };

export type Surface = 'metal' | 'grating' | 'wood' | 'stone' | 'hollow' | 'soft';
export interface FootstepEvent {
  surface: Surface;
  gait: 'walk' | 'run';
  /** Omit the side for a centered, two-footed landing. */
  foot?: 'left' | 'right';
  strength?: number;
}
type Key = keyof typeof cuts;

/** Match the impact of each mono step to its own surface and pace. Measure the
 * decoded attack once, since the tails vary in length and the files are lossy. */
export function prepareSteps(samples: Float32Array, rate: number, cuts: readonly number[][]) {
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

/** Keep each key's previous selection private to the walker. */
export function pickStep(count: number, previous?: number) {
  let index = Math.floor(Math.random() * count);
  if (count > 1 && index === previous) index = (index + 1 + Math.floor(Math.random() * (count - 1))) % count;
  return index;
}

export async function createSound(host: AudioHost) {
  const channel = host.createChannel();
  try {
    const sprites = new Map(await Promise.all((Object.keys(cuts) as Key[]).map(async key => {
      const clip = await channel.load(new URL(`./steps-${key}.ogg`, import.meta.url).href);
      const steps = prepareSteps(clip.getChannelData(0), clip.sampleRate, cuts[key]);
      return [key, { clip, steps }] as const;
    })));
    const previous = new Map<Key, number>();
    return {
      ...channel.controls,
      trigger({ surface, gait, foot, strength = 1 }) {
        const key: Key = `${surface}-${gait}`;
        const { clip, steps } = sprites.get(key)!;
        const index = pickStep(steps.length, previous.get(key));
        previous.set(key, index);
        const { offset, duration, gain } = steps[index];
        const level = (gait === 'run' ? 0.24 : 0.19) * strength * gain * (0.96 + Math.random() * 0.08);
        clip.play({
          offset, duration, gain: Math.max(0, Math.min(1.4, level)),
          rate: 0.94 + Math.random() * 0.12, pan: foot === 'left' ? -0.14 : foot === 'right' ? 0.14 : 0,
        });
      },
    } satisfies Sound<object, FootstepEvent>;
  } catch (error) {
    channel.controls.dispose();
    throw error;
  }
}
