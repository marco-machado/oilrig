import { Color } from 'three/webgpu';
import { createLounge, type LoungePiece } from '@oilrig/furniture';
import type { Fittings } from '@oilrig/geometry';
import type { FurnitureDef, Layout } from '@oilrig/shared';
import { U } from '../state.ts';
import type { MaterialSet } from './materials.ts';

// The colliders come from the same layout, so what you see is what you bump into.

const LINEN = new Color(0xcac1ae);

const piece = ({ kind, position, rotationY, size: [width, height, depth] }: FurnitureDef): LoungePiece =>
  kind === 'firepit' ? { kind, position, rotationY, radius: width / 2, height } : { kind, position, rotationY, width, depth };

/** The package's lounge, placed by the layout. Without `into` its frames, cushions and bowls are in `group` too. */
export function buildFurniture(layout: Layout, materials: MaterialSet, into?: Fittings) {
  const { group, flames, update, dispose } = createLounge({
    pieces: layout.furniture.map(piece), finishes: materials, upholstery: LINEN, time: U.time, into,
  });
  return {
    group,
    /** Hidden while the interior light probes bake. */
    flames,
    update: (time: number) => update(time, U.nightLights.value),
    dispose,
  };
}
