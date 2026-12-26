import RAPIER from '@dimforge/rapier3d-compat';
import { buildStaticWorld, DIMS, getLayout } from '@oilrig/shared';
import { beforeAll, expect, test } from 'vitest';
import { SITE } from '../../apps/client/src/env/rain.ts';

// The rain knows the platform as a few rectangles. Here they are held against the world people walk in.

type Rect = { x0: number; x1: number; z0: number; z1: number };
const inside = (x: number, z: number, r: Rect) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1;

/** The height of the first solid thing under the sky. */
let ground: (x: number, z: number) => number;
beforeAll(async () => {
  await RAPIER.init();
  const { world } = buildStaticWorld(RAPIER, getLayout(), {});
  world.step();
  ground = (x, z) => 60 - (world.castRay(new RAPIER.Ray({ x, y: 60, z }, { x: 0, y: -1, z: 0 }), 80, true)?.timeOfImpact ?? 60);
});

function* columns(r: Rect, step = 0.25) {
  for (let x = r.x0 + step / 2; x < r.x1; x += step) for (let z = r.z0 + step / 2; z < r.z1; z += step) yield [x, z] as const;
}

/** Where the rain ends in a column: on the highest cover over it, or in the sea. */
const rainEnds = (x: number, z: number) => Math.max(0, ...SITE.covers.filter(c => inside(x, z, c)).map(c => c.top));

test('rain falls through the stairwell opening onto the stairs, and nowhere else through the main deck', () => {
  const { opening } = DIMS.NORTH_STAIR;
  for (const [x, z] of columns(opening)) expect(rainEnds(x, z), `${x}, ${z}`).toBeLessThanOrEqual(ground(x, z) + 0.05);
  for (const [x, z] of columns(DIMS.DECK)) {
    if (!inside(x, z, opening)) expect(rainEnds(x, z), `${x}, ${z}`).toBeGreaterThanOrEqual(DIMS.DECK.top);
  }
});

test('splashes land on a floor, not over an opening or under the roof', () => {
  let open = 0;
  for (const [x, z] of columns(DIMS.DECK)) {
    const deck = SITE.decks.find(d => inside(x, z, d));
    if (!deck || SITE.dry.some(r => inside(x, z, r))) continue;
    open++;
    expect(ground(x, z), `${x}, ${z}`).toBeGreaterThan(deck.top - 0.3);
  }
  expect(open).toBeGreaterThan(1000);
});
