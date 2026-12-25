import { bearingVector, type CloudState, stepClouds } from '@oilrig/model-api';
import { cloudsAfter } from '@oilrig/shared';
import { OceanSky } from '@oilrig/sky';
import { Vector3 } from 'three/webgpu';
import { expect, it } from 'vitest';
import { CloudMotion } from '../../apps/client/src/net/clouds.ts';

const zero = { x: 0, z: 0, time: 0 };
const wind = { windDirection: 125, windSpeed: 7 };

function sameLayer(actual: CloudState, expected: CloudState) {
  for (const key of ['x', 'z', 'time'] as const) expect(actual[key]).toBeCloseTo(expected[key], 8);
}

it('advances the same distance and shape time at 60 fps and one server tick per second', () => {
  const start: CloudState = Object.freeze({ x: 30, z: -40, time: 2 });
  const direction = bearingVector(wind.windDirection);
  let ticks = start, frames = start;
  for (let i = 0; i < 60; i++) {
    ticks = cloudsAfter(ticks, wind, 1);
    for (let j = 0; j < 60; j++) frames = stepClouds(frames, wind.windSpeed, direction, 1 / 60);
  }
  expect(Math.hypot(ticks.x - start.x, ticks.z - start.z)).toBeCloseTo(840, 8);
  sameLayer(frames, ticks);
});

it('applies a welcome exactly and advances online clouds only once per frame', () => {
  const initial = { x: 480, z: -1000, time: 230 };
  const motion = new CloudMotion(initial);
  expect(motion.advance(0, 0, wind)).toEqual(initial);
  const sky = new OceanSky();
  const weather = { ...wind, cloudCover: 0.5, cloudDensity: 0.5, storm: 0, haze: 0 };
  const sun = new Vector3(0, 1, 0);
  const expected = cloudsAfter(initial, wind, 1);
  sky.setWeather(1, sun, weather, motion.advance(1, 1000, wind));
  sameLayer({ x: sky.cloudDrift.x, z: sky.cloudDrift.y, time: sky.cloudTime.value }, expected);
  expect(sky.cloudOffset.value.x).toBeCloseTo(-expected.x / 1500 * 0.0002 / 0.55, 12);
  expect(sky.starTime.value).toBe(1);
  sky.dispose();
});

it('closes a 500 m gap over two seconds while both layers move and a new snapshot arrives', () => {
  const motion = new CloudMotion();
  const ahead = { x: 300, z: 400, time: 60 };
  motion.receive({ t: 0, clouds: ahead, weather: wind });
  sameLayer(motion.advance(0, 0, wind), zero);
  let gap = 500;
  for (let i = 1; i <= 120; i++) {
    if (i === 61) motion.receive({ t: 1000, clouds: cloudsAfter(ahead, wind, 1), weather: wind });
    const shown = motion.advance(1 / 60, i * 1000 / 60, wind);
    const target = cloudsAfter(ahead, wind, i / 60);
    const remaining = Math.hypot(target.x - shown.x, target.z - shown.z);
    expect(remaining).toBeLessThanOrEqual(gap);
    expect(gap - remaining).toBeLessThanOrEqual(500 / 120 + 1e-9);
    expect(target.time - shown.time).toBeCloseTo(60 * (1 - i / 120), 8);
    gap = remaining;
  }
  expect(gap).toBeCloseTo(0, 8);
});

it('keeps moving through dropped updates and accounts for a delayed snapshot', () => {
  const motion = new CloudMotion();
  sameLayer(motion.advance(4, 4000, wind), cloudsAfter(zero, wind, 4));
  const latest = { x: -91, z: 24, time: 70 };
  motion.receive({ t: 3000, weather: wind, clouds: zero });
  motion.receive({ t: 4000, weather: wind, clouds: latest });
  let shown = zero;
  for (let i = 1; i <= 20; i++) shown = motion.advance(0.1, 4250 + i * 100, wind);
  sameLayer(shown, cloudsAfter(latest, wind, 2.25));
});
