import { createMaterials as createFinishes, type MaterialSet } from '@oilrig/geometry/finishes';
import { DIMS } from '@oilrig/shared';
import { U } from '../state.ts';

export type { MaterialSet };

/** The packages' finishes for the game: one set for the whole world, painted in world space under the game's weather. */
export const createMaterials = (): MaterialSet => createFinishes(U, { space: 'world', pad: DIMS.HELIPAD });
