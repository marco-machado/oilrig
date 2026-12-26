import { expect, type Page, test } from '@playwright/test';
import { build } from 'vite';
import { fileURLToPath } from 'node:url';
import type { SkyPage } from './sky-pixels.ts';

// The sky's shader, checked in the pixels it draws: what no test on the CPU can see. The page
// (sky-pixels.ts) draws the sky alone, so nothing here waits for the game.

declare const skyPage: SkyPage;

let script = '';
test.beforeAll(async () => {
  const output = await build({
    configFile: false,
    logLevel: 'warn',
    build: { write: false, target: 'es2024', lib: { entry: fileURLToPath(new URL('sky-pixels.ts', import.meta.url)), formats: ['es'], fileName: 'sky' } },
  });
  const [result] = [output].flat();
  if (!('output' in result)) throw new Error('No bundle');
  script = result.output[0].code;
});

test.beforeEach(async ({ page }) => {
  // On the site's own address, because a page needs a secure one to have WebGPU.
  await page.route('**/sky-pixels/*', route => route.request().url().endsWith('.js')
    ? route.fulfill({ contentType: 'text/javascript', body: script })
    : route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" src="sky.js"></script>' }));
  page.on('pageerror', error => { throw error; });
  await page.goto('/sky-pixels/');
  await page.waitForFunction(() => 'skyPage' in window, undefined, { timeout: 60_000 });
});

/** The light of the whole sky on level ground, the sun's disc left out. */
const daylight = (page: Page, kind: string, heights: number[]) => page.evaluate(async ({ kind, heights }) => {
  const { set, around, toward } = skyPage;
  const light = [];
  for (const height of heights) {
    const sun = toward(height, 120);
    set(kind as 'clear', sun);
    let sum = 0;
    for (const p of await around(48)) if (p.dir.dot(sun) < 0.9995) sum += p.light * p.dir.y * p.solid;
    light.push(sum);
  }
  return light;
}, { kind, heights });

test('the pixels of an open sky are what the CPU lights the world by', async ({ page }) => {
  const worst = await page.evaluate(async () => {
    const { sky, set, around, toward } = skyPage;
    const worst: Record<string, number> = {};
    for (const height of [85, 45, 20, 7, 3, 1, 0, -1, -2.5, -5, -12]) {
      const sun = toward(height, 120);
      set('open', sun);
      // The night's own glow is not in the CPU's copy (skyRadiance).
      const t = Math.min(1, Math.max(0, sun.y / -0.05));
      const night = t * t * (3 - 2 * t);
      const want = [0, 0, 0];
      let most = 0;
      for (const { rgb, dir } of await around(32)) {
        if (dir.dot(sun) > 0.9999) continue;
        sky.radiance(dir, want);
        const off = rgb.map((v, i) => v / (want[i] + [0.0022, 0.0034, 0.0075][i] * night * ((1 - dir.y) ** 3 * 2 + 1)) - 1);
        // By night a pixel may hold a star, which only adds light.
        if (sun.y < 0.05 && Math.min(...off) > 0) continue;
        most = Math.max(most, ...off.map(Math.abs));
      }
      worst[height] = most;
    }
    return worst;
  });
  for (const [height, off] of Object.entries(worst)) expect(off, `sun at ${height}°`).toBeLessThan(1e-3);
});

for (const kind of ['clear', 'fair', 'overcast', 'rain', 'storm', 'fog']) {
  test(`dusk only darkens in ${kind} weather`, async ({ page }) => {
    const light = await daylight(page, kind, Array.from({ length: 20 }, (_, i) => 3 - i));
    expect(light.every(Number.isFinite)).toBe(true);
    light.forEach((v, i) => { if (i) expect(v, `sun at ${3 - i}°`).toBeLessThanOrEqual(light[i - 1] * 1.002); });
    expect(light[0] / light.at(-1)!).toBeGreaterThan(10);
  });
}

test('a deck hides the moon and the stars, and the moon hides the stars behind it', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { sky, set, look, toward } = skyPage;
    const sun = toward(-30, 300), moon = toward(40, 120), view = { dir: moon, fov: 3, size: 192 };
    const turn = (degrees: number) => {
      const a = (degrees * Math.PI) / 180;
      sky.starEx.value.set(Math.cos(a), 0, Math.sin(a));
      sky.starPole.value.set(-Math.sin(a), 0, Math.cos(a));
    };
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    const disc = async (kind: 'clear' | 'storm') => {
      set(kind, sun, moon);
      const pixels = await look(view);
      return mean(pixels.filter(p => p.dir.distanceTo(moon) < 0.007).map(p => p.light)) / mean(pixels.filter(p => p.dir.distanceTo(moon) > 0.015).map(p => p.light));
    };
    /** Pixels that change when the stars turn. */
    const starry = async (kind: 'clear' | 'storm', moonAt = moon) => {
      set(kind, sun, moonAt);
      let changed = 0, behind = 0;
      const views: Awaited<ReturnType<typeof look>>[] = [];
      for (const degrees of [0, 40, 80, 120]) { turn(degrees); views.push(await look({ ...view, fov: 12 }), await look(view)); }
      for (let v = 2; v < views.length; v++) views[v].forEach((p, i) => {
        if (Math.abs(p.light - views[v % 2][i].light) < 2e-4) return;
        changed++;
        if (p.dir.distanceTo(moon) < 0.0088) behind++;
      });
      return { changed, behind };
    };
    return { open: await disc('clear'), storm: await disc('storm'), clear: await starry('clear'), noMoon: await starry('clear', toward(-40, 0)), deck: await starry('storm') };
  });
  expect(result.open).toBeGreaterThan(5);
  expect(result.storm).toBeLessThan(1.1);
  expect(result.noMoon.behind).toBeGreaterThan(0);
  expect(result.clear.changed).toBeGreaterThan(100);
  expect(result.clear.behind).toBe(0);
  expect(result.deck.changed).toBe(0);
});

test('a capture that lights the world holds neither the sun\'s disc nor lightning', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { sky, set, look, toward } = skyPage;
    const sun = toward(35, 120), view = { dir: sun, fov: 3, size: 128 };
    const brightest = async () => Math.max(...(await look(view)).map(p => p.light));
    const captured = async (draw: () => Promise<number>) => { let result!: Promise<number>; sky.withoutFlashes(() => { result = draw(); }); return result; };
    set('open', sun);
    const seen = await brightest(), capture = await captured(brightest);
    set('storm', toward(-30, 120));
    const dark = await captured(brightest);
    sky.lightning.value = 0.02;
    const flash = await brightest(), flashCapture = await captured(brightest);
    sky.lightning.value = 0;
    let failed = false;
    try { sky.withoutFlashes(() => { throw new Error('capture'); }); } catch { failed = true; }
    set('open', sun);
    return { seen, capture, dark, flash, flashCapture, failed, after: await brightest() };
  });
  expect(result.seen / result.capture).toBeGreaterThan(100);
  expect(result.flash / result.dark).toBeGreaterThan(5);
  expect(result.flashCapture).toBeCloseTo(result.dark, 6);
  expect(result.failed).toBe(true);
  expect(result.after).toBe(result.seen);
});

test('stars are whole', async ({ page }) => {
  const shapes = await page.evaluate(async () => {
    const { set, look, toward } = skyPage;
    const shapes: number[] = [], size = 512;
    set('open', toward(-30, 300));
    for (let view = 0; view < 24; view++) {
      const light = (await look({ dir: toward(20 + 2.5 * view, view * 47), fov: 5, size })).map(p => p.light);
      const lit = 1.6 * [...light].sort((a, b) => a - b)[light.length >> 1];
      const seen = new Uint8Array(light.length);
      for (let start = 0; start < light.length; start++) {
        if (seen[start] || light[start] < lit) continue;
        const star = [start], stack = [start];
        seen[start] = 1;
        while (stack.length) {
          const at = stack.pop()!;
          for (const next of [at - 1, at + 1, at - size, at + size]) if (light[next] >= lit && !seen[next]) { seen[next] = 1; star.push(next); stack.push(next); }
        }
        const x = star.map(i => i % size), y = star.map(i => Math.floor(i / size));
        const box = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
        if (star.length < 40 || box[0] < 2 || box[2] < 2 || box[1] > size - 3 || box[3] > size - 3) continue;
        const wide = box[1] - box[0] + 1, high = box[3] - box[2] + 1;
        shapes.push(Math.max(wide, high) / Math.min(wide, high));
      }
    }
    return shapes;
  });
  expect(shapes.length).toBeGreaterThan(150);
  expect(shapes.filter(s => s > 1.25).length).toBeLessThanOrEqual(shapes.length * 0.02);
});

test('clouds are where the wind has carried them', async ({ page }) => {
  const match = await page.evaluate(async () => {
    const { sky, set, look, toward, Vector3 } = skyPage;
    const size = 160, step = 20, sun = toward(25, 200);
    // Straight up, a pixel is one distance on the deck, 1.5 km up, everywhere.
    const view = { dir: new Vector3(0, 1, 0), fov: 100, size };
    const metres = (2 * Math.tan((50 * Math.PI) / 180) * 1500) / size;
    const clouds = async (x: number, z: number) => {
      const state = { x, z, time: 40 };
      const weather = { cloudDensity: 0.45, storm: 0, haze: 0, windSpeed: 7 };
      sky.setWeather(0, sun, { ...weather, cloudCover: 0 }, state);
      const open = await look(view);
      sky.setWeather(0, sun, { ...weather, cloudCover: 0.5 }, state);
      return (await look(view)).map((p, i) => Math.abs(p.light / open[i].light - 1) > 0.05 ? 1 : 0);
    };
    const [before, after] = [await clouds(0, 0), await clouds(step * metres, 0)];
    const open = await look(view);
    const east = Math.sign(open[size * (size / 2) + size - 1].dir.x);
    /** How well the clouds agree with themselves this many pixels on: 1 for the same clouds. */
    const match = (shift: number) => {
      let n = 0, a = 0, b = 0, both = 0;
      for (let y = 0; y < size; y++) for (let x = step; x < size - step; x++) {
        const was = before[y * size + x], is = after[y * size + x + shift];
        n++; a += was; b += is; both += was * is;
      }
      return (both - (a * b) / n) / Math.sqrt((a - (a * a) / n) * (b - (b * b) / n));
    };
    return { downwind: match(step * east), upwind: match(-step * east), still: match(0) };
  });
  expect(match.downwind).toBeGreaterThan(0.8);
  expect(match.still).toBeLessThan(0.3);
  expect(match.upwind).toBeLessThan(0.3);
});

test('weather, haze and the hidden sea change the sky as they should', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { sky, set, look, around, toward } = skyPage;
    const mean = async (inside = (_height: number) => true) => {
      const rgb = [0, 0, 0];
      let all = 0;
      for (const p of await around(48)) if (inside(p.dir.y) && p.dir.dot(sun) < 0.99) { all += p.solid; p.rgb.forEach((v, i) => { rgb[i] += v * p.solid; }); }
      return rgb.map(v => v / all);
    };
    const sun = toward(40, 120);
    set('open', sun);
    const open = await mean();
    const width = (await look({ dir: sun, fov: 2, size: 256 })).filter(p => p.light > 5000).reduce((sum, p) => sum + p.solid, 0);
    set('fair', sun);
    const fair = await mean();
    set('overcast', sun);
    const overcast = await mean(height => height > 0.4);
    set('storm', sun);
    const storm = await mean(height => height > 0.4);
    sky.dim.value *= 0.5;
    const halved = await mean(height => height > 0.4);
    set('open', sun);
    sky.haze.value = 0.9;
    const hazy = await mean(height => height < 0.1);
    set('open', sun);
    const low = await mean(height => height < 0.1);
    sky.hiddenBelow.value = 0.3;
    const pixels = await around(48);
    sky.hiddenBelow.value = -2;
    // A half moon, lit from the west: its bright side is the one toward the sun.
    const dusk = toward(-10, 270), moon = toward(40, 180);
    set('open', dusk, moon);
    const disc = (await look({ dir: moon, fov: 1.4, size: 128 })).filter(p => p.dir.distanceTo(moon) < 0.008);
    const side = (sign: number) => disc.filter(p => Math.sign(p.dir.x - moon.x) === sign && Math.abs(p.dir.x - moon.x) > 0.002).reduce((sum, p) => sum + p.light, 0);
    return { open, fair, overcast, storm, halved, hazy, low, width, hidden: Math.max(...pixels.filter(p => p.dir.y < 0.29).map(p => p.light)), shown: Math.min(...pixels.filter(p => p.dir.y > 0.31).map(p => p.light)), west: side(-1), east: side(1) };
  });
  const blue = (rgb: number[]) => rgb[2] / rgb[0];
  expect(blue(result.open)).toBeGreaterThan(3);
  expect(result.fair[0]).toBeGreaterThan(result.open[0] * 1.1);
  expect(blue(result.overcast)).toBeLessThan(2);
  expect(blue(result.storm)).toBeLessThan(1.4);
  expect(result.halved[1] / result.storm[1]).toBeCloseTo(0.5, 2);
  expect(blue(result.hazy)).toBeLessThan(blue(result.low) * 0.8);
  // The sun's width in degrees: twice the real one, as in three's Sky.
  expect(2 * Math.sqrt(result.width / Math.PI) * (180 / Math.PI)).toBeCloseTo(1.05, 1);
  expect(result.hidden).toBe(0);
  expect(result.shown).toBeGreaterThan(0);
  expect(result.west).toBeGreaterThan(result.east * 5);
});
