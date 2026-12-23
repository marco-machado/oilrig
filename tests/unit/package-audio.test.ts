import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createAudioHost } from '@oilrig/audio';
import { createSound as footsteps, pickStep, prepareSteps } from '@oilrig/audio/footsteps';
import { sourceMotion } from '@oilrig/audio/spatial';
import { createSound as bridge, doorOffset } from '@oilrig/bridge/audio';
import { createSound as platform } from '@oilrig/platform/audio';
import { createSound as ocean, seaLevels } from '@oilrig/ocean/audio';
import { createSound as sky, thunderLevels } from '@oilrig/sky/audio';
import { createSound as rain, rainSettings } from '@oilrig/particle-effects/audio';
import { createSound as manta } from '@oilrig/manta/audio';
import { createSound as rescue } from '@oilrig/rescue-vtol/audio';
import cuts from '../../packages/audio/src/footsteps/footsteps.json' with { type: 'json' };

it('imports every standalone sound factory in Node without creating a context', () => {
  for (const factory of [createAudioHost, footsteps, platform, bridge, manta, rescue, ocean, rain, sky]) {
    expect(factory).toBeTypeOf('function');
  }
});

it('ships all 92 step cuts and original samples with their respective owners', () => {
  const sameSample = (directory: string, name: string) => {
    const sample = readFileSync(`packages/${directory}/${name}`);
    expect(sample.equals(readFileSync(`apps/client/public/sfx/${name}`)), name).toBe(true);
  };
  expect(Object.keys(cuts)).toHaveLength(12);
  expect(Object.values(cuts).flat()).toHaveLength(92);
  sameSample('audio/src/footsteps', 'footsteps.json');
  for (const key of Object.keys(cuts)) sameSample('audio/src/footsteps', `steps-${key}.ogg`);
  for (const name of ['elevator-loop.flac', 'elevator-doors.mp3', 'elevator-chime.mp3']) {
    sameSample('models/world/platform/audio', name);
  }
  sameSample('models/world/bridge/audio', 'door-slide.mp3');
  for (const id of ['manta', 'rescue-vtol']) sameSample(`models/aircraft/${id}/audio`, 'drone-loop.flac');
});

it('matches step attacks without extending the cuts or repeating the last step', () => {
  const samples = new Float32Array(600);
  const levels = [0.12, 0.16, 0.24];
  levels.forEach((level, i) => samples.fill(level, i * 200 + 8, i * 200 + 68));
  const steps = prepareSteps(samples, 1000, [[0, 0.15], [0.2, 0.15], [0.4, 0.15]]);
  for (const [i, step] of steps.entries()) {
    expect(step.offset).toBeCloseTo(i * 0.2 + 0.007, 5);
    expect(step.offset + step.duration).toBeCloseTo(i * 0.2 + 0.15, 5);
    expect(step.gain * levels[i]).toBeCloseTo(0.16, 5);
    const next = pickStep(steps.length, i);
    expect(next).not.toBe(i);
    expect(steps[next]).toBeDefined();
  }
});

it('matches the bridge impact on both short reversals and full travels', () => {
  for (const seconds of [0.02, 0.23, 0.6]) {
    for (const rate of [0.96, 1, 1.04]) {
      expect(doorOffset(seconds, rate) + seconds * rate).toBeCloseTo(1.22);
    }
  }
});

it('varies pitch with radial source motion and distance, independent of scene objects', () => {
  const listener = [0, 0, 0] as const;
  const source = [0, 0, -15] as const;
  expect(sourceMotion(listener, source, [0, 0, -12]).doppler).toBeLessThan(1);
  expect(sourceMotion(listener, source, [0, 0, 12]).doppler).toBeGreaterThan(1);
  expect(sourceMotion(listener, source, [12, 0, 0])).toEqual({ distance: 15, doppler: 1 });
});

it('modulates sea wash, rooftop rain and the distant thunder roll', () => {
  const near = seaLevels(0.2, { waveHeight: 2, heightAboveSea: 2 });
  const far = seaLevels(0.2, { waveHeight: 2, heightAboveSea: 24 });
  expect(near.surf).toBeGreaterThan(far.surf);
  expect(near.wash).toBeGreaterThan(0);
  expect(far.wash).toBe(0);
  expect(rainSettings({ rain: 1, indoors: true })).toEqual({ gain: 0.1, frequency: 700, filter: 'lowpass' });
  expect(rainSettings({ rain: 0, indoors: false }).gain).toBe(0);
  expect(thunderLevels(5).peak).toBeLessThan(thunderLevels(0).peak);
  expect(thunderLevels(5).frequency).toBeLessThan(thunderLevels(0).frequency);
});
