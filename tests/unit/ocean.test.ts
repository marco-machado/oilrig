import { seaHeight } from '@oilrig/ocean/definition';
import { expect, test } from 'vitest';
import { LOCAL_DEFAULTS, spectrumParams, SWELL, swellScale, waveVariance } from '../../packages/models/environment/ocean/src/seaState.ts';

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
