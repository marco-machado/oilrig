import { seaHeight } from '@oilrig/ocean/definition';
import { expect, test } from 'vitest';
import { gaussianNoise } from '../../packages/models/environment/ocean/src/gaussianNoise.ts';
import { coversBelow, LOCAL_DEFAULTS, spectrumParams, SWELL, swellScale, waveVariance } from '../../packages/models/environment/ocean/src/seaState.ts';

test.each([
  [2.5, 0.448, 1.074, 1.163],
  [4.5, 0.752, 1.153, 1.376],
  [7, 1.109, 1.345, 1.744],
  [11, 1.651, 1.576, 2.282],
  [17, 2.422, 1.835, 3.039],
  [25, 3.400, 1.867, 3.879],
])('significant heights of the wind sea, swell and both at %s m/s', (windSpeed, windSea, swell, combined) => {
  const local = spectrumParams({ ...LOCAL_DEFAULTS, windSpeed, windDirection: 0 });
  const remote = spectrumParams(SWELL, swellScale(windSpeed));
  expect(Math.abs(4 * Math.sqrt(waveVariance(local)) - windSea)).toBeLessThan(0.01 * windSea);
  expect(Math.abs(4 * Math.sqrt(waveVariance(remote)) - swell)).toBeLessThan(0.01 * swell);
  expect(Math.abs(seaHeight(windSpeed) - combined)).toBeLessThan(0.01 * combined);
});

test('the sea rises above the wind floor and interpolates between half-metre wind speeds', () => {
  expect(seaHeight(0)).toBe(seaHeight(1.5));
  for (let speed = 2; speed <= 50; speed += 0.5) {
    expect(seaHeight(speed)).toBeGreaterThan(seaHeight(speed - 0.5));
    expect(seaHeight(speed - 0.25)).toBeCloseTo((seaHeight(speed) + seaHeight(speed - 0.5)) / 2, 10);
  }
  expect(seaHeight(51)).toBe(seaHeight(50));
});

test.each([
  [20, 7, -0.003338],
  [20, 17, -0.003673],
  [2.3, 7, -2],
])('sky coverage from %s m in a %s m/s wind', (height, wind, expected) => {
  expect(coversBelow(height, wind, 7289)).toBeCloseTo(expected, 6);
});

test('each resolution uses the same noise for every shared wave number', () => {
  const full = gaussianNoise(512);
  for (const n of [128, 256]) {
    const grid = gaussianNoise(n);
    expect(grid).toHaveLength(n * n * 2);
    const offset = 256 - n / 2;
    for (let y = 0; y < n; y++) {
      const start = ((y + offset) * 512 + offset) * 2;
      expect(grid.subarray(y * n * 2, (y + 1) * n * 2)).toEqual(full.subarray(start, start + n * 2));
    }
  }
  expect(() => gaussianNoise(1024)).toThrow(RangeError);
});

test('the seeded ocean keeps its random pairs at known wave numbers', () => {
  const grid = gaussianNoise(512);
  for (const [x, z, first, second] of [
    [0, 1, -0.91519, -1.22209],
    [5, -3, 0.54099, -2.08741],
    [-64, 63, -0.32489, 0.65415],
    [-128, 127, -1.35773, 0.36979],
  ]) {
    const i = ((z + 256) * 512 + x + 256) * 2;
    expect(Math.abs(grid[i] - first)).toBeLessThan(1e-4);
    expect(Math.abs(grid[i + 1] - second)).toBeLessThan(1e-4);
  }
});
