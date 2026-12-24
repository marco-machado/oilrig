import { Fittings } from '@oilrig/geometry';
import { Structure, type StructureFinish } from '@oilrig/geometry/structure';
import { DIMS, type Layout } from '@oilrig/shared';
import type { Group, Material } from 'three/webgpu';

/** Draws layout elements from their data, one mesh per finish. The map and the object viewer use it: in the game the model packages draw them. */
export function buildStructure(layout: Layout, materials: Readonly<Record<StructureFinish, Material>>): Group {
  const parts = new Fittings();
  const b = new Structure(materials, parts);
  for (const el of layout.elements) {
    if (!el.render) continue;
    switch (el.type) {
      case 'tube':
        b.tube(el.kind, el.a, el.b, el.radius, el.material);
        break;
      case 'box':
        b.box(el.kind, el.center, el.size, el.material, el.rotation);
        break;
      case 'ibeam':
        b.beam(el.kind, el.a, el.b, el.depth, el.width, el.material);
        break;
      case 'stair':
        b.stair(el.kind, el.bottom, el.top, el.width, el.risers, el.material);
        break;
      case 'rail':
        // A colliding level rail blocks RAIL_GUARD above the handrail: a glass strip on taller posts shows it.
        b.rail(el.kind, el.points, { height: el.height, glass: el.collide, guardHeight: DIMS.RAIL_GUARD, material: el.material });
        break;
      case 'hull':
        break;
    }
  }
  return parts.build('structure');
}
