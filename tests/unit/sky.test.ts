import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import { OceanSky, type SkyParams, closedSky, skyGain, skyRadiance } from '@oilrig/sky';

// How bright the clear sky stands against its own sun, on the model the game lights the world
// by. The shader has the same terms and is given the same gain.

const sunAt = (degrees: number) => new Vector3(Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180), 0);
const clear = { cloudCover: 0, cloudDensity: 0.3, storm: 0, haze: 0, windSpeed: 7 };

// Even the weakest channel of the setting sun matters to the light's colour.
function close(actual: number, expected: number) {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(Math.abs(expected) * 1e-5);
}

describe('the light supplied to the world', () => {
  it.each([
    { degrees: 35, gain: 2.385353, up: [0.2472466, 0.8500317, 2.546254], side: [0.5636482, 1.865208, 4.942884],
      colour: [0.8998239, 0.7838877, 0.5833644], strength: 0.3521491 },
    { degrees: 7, gain: 8, up: [0.1484532, 0.5192739, 1.518643], side: [0.4206738, 1.346393, 3.215027],
      colour: [0.6255487, 0.3388674, 0.09115086], strength: 0.1026416 },
    { degrees: -3, gain: 1, up: [0.006223462, 0.007992905, 0.01211507], side: [0.006716019, 0.007772221, 0.01122005],
      colour: [0.1090020, 0.006020364, 0.00001217258], strength: 0 },
  ])('matches the open sky and direct sun at $degrees°', ({ degrees, gain, up, side, colour, strength }) => {
    const sky = new OceanSky();
    close(sky.setWeather(0, sunAt(degrees), clear).gain, gain);
    const above = sky.radiance(new Vector3(0, 1, 0), []);
    const across = sky.radiance(new Vector3(0, 0.5, 1).normalize(), []);
    const rgb: number[] = [];
    close(sky.sunlight(rgb), strength);
    for (let i = 0; i < 3; i++) {
      close(above[i], up[i]);
      close(across[i], side[i]);
      close(rgb[i], colour[i]);
    }
    sky.dispose();
  });

  it('closes the deck between 55% and 95% cover, weighted by thickness', () => {
    close(closedSky(0.55, 1), 0);
    close(closedSky(0.75, 1), 0.5);
    close(closedSky(0.95, 1), 1);
    close(closedSky(1, 0.8), 0.8);
  });

  it('dims the sky and thickens the air from fair weather to storm', () => {
    const sky = new OceanSky();
    const sun = sunAt(35);
    close(sky.setWeather(0, sun, { ...clear, cloudCover: 0.38, cloudDensity: 0.45, haze: 0.019 }).dim, 0.9332006);
    close(sky.turbidity.value, 2.295);
    close(sky.setWeather(0, sun, { ...clear, cloudCover: 1, cloudDensity: 1, storm: 1, haze: 0.73 }).dim, 0.14);
    close(sky.turbidity.value, 5.85);
    sky.dispose();
  });

  it('evolves cloud shapes with the wind over ten seconds', () => {
    const sky = new OceanSky();
    sky.setWeather(10, sunAt(35), clear);
    close(sky.cloudTime.value, 2.19697);
    sky.dispose();
  });

  it('shares its overcast and closed deck with the light of the world', () => {
    const sky = new OceanSky();
    const deck = sky.setWeather(0, sunAt(35), { ...clear, cloudCover: 0.75, cloudDensity: 1, storm: 1 });
    close(sky.overcast.value, 0.75 ** 2);
    close(sky.closed.value, 0.5);
    expect(sky.closed.value).toBe(deck.closed);
    sky.dispose();
  });

  it('takes the mean of the open sky for the exposure, and less of it under a storm', () => {
    const sky = new OceanSky();
    const sun = sunAt(35);
    const mean = (weather: typeof clear) => { sky.setWeather(0, sun, weather); return sky.meanLuminance(); };
    const open = mean(clear);
    let sum = 0;
    for (const [x, y, z] of [[0, 1, 0], [1, 0.5, 0], [-1, 0.5, 0], [0, 0.5, 1], [0, 0.5, -1]]) {
      const [r, g, b] = sky.radiance(new Vector3(x, y, z).normalize(), []);
      sum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 5;
    }
    close(open, sum);
    const deck = { ...clear, cloudCover: 1, cloudDensity: 1 };
    expect(mean(deck)).toBeLessThan(open);
    expect(mean({ ...deck, storm: 1 })).toBeLessThan(mean(deck) * 0.5);
    sky.dispose();
  });

  it('fades after sunset without brightening again, warm where the sun went down', () => {
    const sky = new OceanSky();
    const at = (degrees: number, dir: Vector3) => {
      sky.setWeather(0, sunAt(degrees), clear);
      return sky.radiance(dir.normalize(), []);
    };
    for (const dir of [new Vector3(0, 1, 0), new Vector3(1, 0.05, 0), new Vector3(-1, 0.05, 0), new Vector3(0, 0.5, 1)]) {
      let last = Infinity;
      for (let degrees = 5; degrees >= -18; degrees -= 0.25) {
        const [r, g, b] = at(degrees, dir);
        const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        expect(light, `${dir.toArray()} with the sun at ${degrees}°`).toBeLessThanOrEqual(last * 1.0001);
        last = light;
      }
    }
    const sunward = at(-4, new Vector3(1, 0.05, 0)), away = at(-4, new Vector3(-1, 0.05, 0));
    expect(sunward[0]).toBeGreaterThan(sunward[2]);
    expect(away[2]).toBeGreaterThan(away[0]);
    // The sunset keeps its own colors.
    at(0, new Vector3(0, 1, 0));
    expect(sky.twilight.value).toBe(0);
    sky.dispose();
  });

  it('wraps star time every minute for a full day and holds it while paused', () => {
    const sky = new OceanSky();
    const sun = sunAt(-3);
    sky.setWeather(0.25, sun, clear);
    let min = Infinity, max = -Infinity;
    for (let second = 0; second < 86400; second++) {
      sky.setWeather(1, sun, clear);
      min = Math.min(min, sky.starTime.value);
      max = Math.max(max, sky.starTime.value);
    }
    expect([min, max, sky.starTime.value]).toEqual([0.25, 59.25, 0.25]);
    sky.setWeather(0, sun, clear);
    expect(sky.starTime.value).toBe(0.25);
    sky.dispose();
  });
});

/** Light of the whole sky on level ground (scene units) with the sun this many degrees up. */
function skylight(degrees: number, gain?: number) {
  const sun = sunAt(degrees);
  const params: SkyParams = { turbidity: 2.2, rayleigh: 1.2, mieCoefficient: 0.005, mieDirectionalG: 0.8, gain: gain ?? skyGain(sun.y, 1), twilight: 0 };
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
