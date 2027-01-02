// What the baked sky light was made from, so that a test can tell when it is out of date.
import { createHash } from 'node:crypto';
import { getLayout } from '@oilrig/shared';

/** The bake's grid. Keep these three the same as in apps/client/src/render/skyVisibility.ts. */
export const MIN = [-36, -2, -26];
export const CELLS = [104, 64, 54];
export const CELL = [1, 0.5, 1];

/** A hash of the layout and the grid. Rounded, so that it does not hang on a last digit. */
export function skyKey() {
  const round = (_: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v);
  return createHash('sha256').update(JSON.stringify([getLayout().elements, MIN, CELLS, CELL], round)).digest('hex');
}
