import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import { type SkyParams, closedSky, skyGain, skyRadiance } from '../../apps/client/src/env/sky.ts';

// How bright the clear sky stands against its own sun, on the model the game lights the world
// by. The shader has the same terms and is given the same gain.

const sunAt = (degrees: number) => new Vector3(Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180), 0);

/** Light of the whole sky on level ground (scene units) with the sun this many degrees up. */
function skylight(degrees: number, gain?: number) {
  const sun = sunAt(degrees);
  const params: SkyParams = { turbidity: 2.2, rayleigh: 1.2, mieCoefficient: 0.005, mieDirectionalG: 0.8, gain: gain ?? skyGain(sun.y, 1) };
  const dir = new Vector3();
  const rings = 30;
  const steps = 60;
  let sum = 0;
  for (let i = 0; i < rings; i++) {
    const y = (i + 0.5) / rings;
    const r = Math.sqrt(1 - y * y);
    for (let j = 0; j < steps; j++) {
      const a = ((j + 0.5) / steps) * Math.PI * 2;
      const [red, green, blue] = skyRadiance(params, sun, dir.set(Math.cos(a) * r, y, Math.sin(a) * r));
      sum += ((0.2126 * red + 0.7152 * green + 0.0722 * blue) * y * 2 * Math.PI) / (rings * steps);
    }
  }
  return sum;
}

describe('the brightness of a clear sky', () => {
  it('holds as the sun sinks to a low evening, then fades into dusk', () => {
    const noon = skylight(60);
    for (let degrees = 50; degrees >= 8; degrees -= 3) expect(skylight(degrees) / noon).toBeGreaterThan(0.7);
    let last = skylight(7);
    for (const degrees of [5, 3, 1, 0, -1, -2]) {
      const now = skylight(degrees);
      expect(now).toBeLessThan(last);
      last = now;
    }
  });

  it('is raised eight times on a clear evening and never by more', () => {
    expect(skyGain(sunAt(7).y, 1)).toBeCloseTo(8, 0);
    for (let degrees = -20; degrees <= 90; degrees++) {
      const gain = skyGain(sunAt(degrees).y, 1);
      expect(gain).toBeGreaterThanOrEqual(1);
      expect(gain).toBeLessThanOrEqual(8);
    }
  });

  it('is left alone at night and under a closed deck', () => {
    expect(skyGain(sunAt(-3).y, 1)).toBe(1);
    expect(skylight(-10)).toBeCloseTo(skylight(-10, 1), 9);
    expect(skyGain(sunAt(7).y, 1 - closedSky(1, 1))).toBe(1);
  });
});
