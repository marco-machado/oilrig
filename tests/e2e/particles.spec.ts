import { expect, test } from '@playwright/test';
import type { ParticlePage } from './particle-pixels.ts';
import { openPixels } from './pixels.ts';

// Where rain and spray land and whether they show, checked in the pixels they draw: their positions
// are worked out in shaders, which no test on the CPU can see.

declare const particlePage: ParticlePage;

test.beforeEach(({ page }) => openPixels(page, 'particle-pixels', 'particlePage'));
test.afterEach(async ({ page }) => expect(await page.evaluate(() => particlePage.errors)).toEqual([]));

test('a drop falls, and leans and moves downwind', async ({ page }) => {
  const { from, to, slope } = await page.evaluate(async () => {
    const rain = particlePage.makeDrop([0, 10.5, -5]);
    rain.inputs.windSpeed.value = 10;
    rain.inputs.windDir.value.set(1, 0);
    /** The middle of the streak and its slope, on the plane 5 m ahead. */
    const see = async () => {
      const pixels = (await particlePage.look(rain.group, { at: [0, 10, 0], to: [0, 10, -1] })).map(p => ({ light: p.light, x: -5 * p.x / p.z, y: -5 * p.y / p.z }));
      const sum = (of: (p: (typeof pixels)[number]) => number) => pixels.reduce((s, p) => s + p.light * of(p), 0);
      const all = sum(() => 1), x = sum(p => p.x) / all, y = sum(p => p.y) / all;
      return { x, y, slope: sum(p => (p.x - x) * (p.y - y)) / sum(p => (p.y - y) ** 2) };
    };
    const from = await see();
    rain.inputs.time.value += 0.05;
    rain.update();
    const to = await see();
    return { from, to, slope: from.slope };
  });
  // In 0.05 s it falls 0.4 m at 8 m/s, and the wind of 10 m/s takes it 0.8 of its way.
  expect(to.y - from.y).toBeCloseTo(-0.4, 1);
  expect(to.x - from.x).toBeCloseTo(0.4, 1);
  expect(slope).toBeCloseTo(-1, 1);
});

test('a drop fades in and out where it wraps around the camera', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    // The eye is at (0, 10, 0), and the rain reaches 11 m above and below it and 17 m to each side.
    const light = async (x: number, y: number) => {
      const at: [number, number, number] = [x, 10 + y, -6];
      return (await particlePage.look(particlePage.makeDrop(at).group, { at: [0, 10, 0], to: at })).reduce((all, p) => all + p.light, 0);
    };
    const share = async (edge: number, inside: number, side = false) => {
      const [out, full] = [await light(side ? edge : 0, side ? 0 : edge), await light(side ? inside : 0, side ? 0 : inside)];
      return { full, share: out / full };
    };
    return { above: await share(10.9, 7.5), below: await share(-10.9, -7.5), east: await share(16.9, 12, true), west: await share(-16.9, -12, true) };
  });
  for (const [where, { full, share }] of Object.entries(seen)) {
    expect(full, where).toBeGreaterThan(0.1);
    expect(share, where).toBeLessThan(0.02);
  }
});

test('rain ends on a roof, and falls beside it', async ({ page }) => {
  const { above, below, beside } = await page.evaluate(async () => {
    // With the eye level with the roof, all that is under it is below the horizon.
    const roof = { x0: 0, x1: 60, z0: -60, z1: 60, top: 10 };
    const rain = particlePage.makeRain(20000, { covers: [roof] }, 'rain-streaks');
    const pixels = await particlePage.look(rain.group, { at: [0, 10, 0], to: [0, 10, -1] });
    const light = (of: (p: (typeof pixels)[number]) => boolean) => pixels.reduce((s, p) => s + (of(p) ? p.light : 0), 0);
    return { above: light(p => p.x > 0.02 && p.y > 0), below: light(p => p.x > 0.02 && p.y < -0.005), beside: light(p => p.x < -0.02 && p.y < -0.005) };
  });
  expect(above).toBeGreaterThan(10);
  expect(beside).toBeGreaterThan(10);
  expect(below).toBe(0);
});

test('a cabin keeps dry and the rain outside it stays', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const eye = { at: [0, 10, 0] as [number, number, number], to: [0, 10, -1] as [number, number, number] };
    const seen: Record<string, boolean[]> = {};
    for (const [name, z] of [['inside', -1.4], ['outside', -5]] as const) {
      const rain = particlePage.makeDrop([0, 10.4, z]);
      const lit = async () => (await particlePage.look(rain.group, eye)).length > 0;
      const before = await lit();
      // A box of 2 m each way around the eye.
      const { worldToVolume, halfExtents } = particlePage.cabin([0, 10, 0], 2);
      rain.setExclusion({ worldToVolume, halfExtents });
      const during = await lit();
      rain.setExclusion(null);
      seen[name] = [before, during, await lit()];
    }
    return seen;
  });
  expect(seen).toEqual({ inside: [true, false, true], outside: [true, true, true] });
});

test('drops splash on the open decks, each at its own height', async ({ page }) => {
  const { upper, lower, neither, dry } = await page.evaluate(async () => {
    // The upper deck starts 4 m to the west, over the lower one. The north of both is dry.
    const decks = [{ x0: -60, x1: -4, z0: -60, z1: 60, top: 3 }, { x0: -60, x1: 60, z0: -60, z1: 60, top: 0 }];
    const rain = particlePage.makeRain(20000, { decks, dry: [{ x0: -60, x1: 60, z0: -60, z1: 0 }] }, 'rain-splashes');
    rain.inputs.time.value = 1.7;
    const at: [number, number, number] = [0, 3.5, 0];
    const light = { upper: 0, lower: 0, neither: 0 };
    for (const p of await particlePage.look(rain.group, { at, to: [-4, 0, 4], fov: 90 })) {
      // Where the pixel's ray meets a deck of this height. No ray meets both decks where they are open.
      const x = (top: number) => p.x * (at[1] - top) / -p.y;
      if (p.y < 0 && x(3) < -3.8) light.upper += p.light;
      else if (p.y < 0 && x(0) > -4.3) light.lower += p.light;
      else light.neither += p.light;
    }
    return { ...light, dry: (await particlePage.look(rain.group, { at, to: [-4, 0, -4], fov: 60 })).length };
  });
  expect(upper).toBeGreaterThan(1);
  expect(lower).toBeGreaterThan(1);
  expect(neither / (upper + lower)).toBeLessThan(0.02);
  expect(dry).toBe(0);
});

test('spray shows over the deck and thins out towards it', async ({ page }) => {
  const { heights, none } = await page.evaluate(async () => {
    const spray = particlePage.makeSpray();
    // From the deck itself, so that a height over the horizon is a height over the deck.
    const eye = { at: [0, 0, 24] as [number, number, number], to: [0, 0, 0] as [number, number, number], fov: 40 };
    const heights = [0, 0, 0];
    for (const p of await particlePage.look(spray.mesh, eye)) {
      const height = 24 * p.y / -p.z;
      if (height < 0) heights[0] += p.light;
      else if (height < 0.1) heights[1] += p.light / 0.1;
      else if (height > 0.6 && height < 1.1) heights[2] += p.light / 0.5;
    }
    spray.strength.value = 0;
    return { heights, none: (await particlePage.look(spray.mesh, eye)).length };
  });
  const [under, onDeck, over] = heights;
  expect(over).toBeGreaterThan(100);
  expect(onDeck).toBeLessThan(over * 0.2);
  expect(under).toBeLessThan(over * 0.02);
  expect(none).toBe(0);
});

// The anti-aliasing mixes each frame into a history, and once took half of the light of the rain with it.
for (const quality of ['low', 'high', 'ultra'] as const) {
  test(`rain keeps its light through the anti-aliasing on ${quality}, at any frame rate`, async ({ page }) => {
    for (const fps of [30, 144]) {
      const { plain, share } = await page.evaluate(([quality, fps]) => particlePage.kept(quality, fps), [quality, fps] as const);
      expect(plain).toBeGreaterThan(100);
      expect(share, `${fps} frames a second`).toBeGreaterThan(0.95);
      expect(share, `${fps} frames a second`).toBeLessThan(1.05);
    }
  });
}
