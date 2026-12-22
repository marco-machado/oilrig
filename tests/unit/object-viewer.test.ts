import { describe, expect, it } from 'vitest';
import type { Mesh, Object3D } from 'three/webgpu';
import { getLayout } from '@oilrig/shared';
import { CATALOG } from '../../apps/client/src/viewer/catalog.ts';
import { createMaterials } from '../../apps/client/src/world/materials/index.ts';
import { buildStructure } from '../../apps/client/src/world/structure.ts';

// The object viewer shows everything the platform is built from, as the game builds it.

function triangles(root: Object3D) {
  let n = 0;
  root.traverse((o) => {
    const g = (o as Mesh).geometry;
    if (g) n += (g.index ?? g.getAttribute('position')).count / 3;
  });
  return n;
}

describe('the object viewer', () => {
  const layout = getLayout();

  it('has every kind of element the game draws in exactly one entry', () => {
    const drawn = new Set(layout.elements.filter((e) => e.render).map((e) => e.kind));
    expect(CATALOG.flatMap((e) => e.kinds ?? []).sort()).toEqual([...drawn].sort());
  });

  it('draws each part of the structure as the game does', async () => {
    const materials = createMaterials();
    const game = (kinds: string[]) => triangles(buildStructure({ ...layout, elements: layout.elements.filter((e) => kinds.includes(e.kind)) }, materials));
    const structure = CATALOG.filter((e) => e.category === 'Structure');
    expect(structure.length).toBeGreaterThan(0);
    for (const entry of structure) {
      const { root, controls } = await entry.build(materials);
      const kinds = entry.kinds!;
      expect(triangles(root), entry.id).toBe(game(kinds));
      for (const c of controls) {
        if (c.type !== 'select') continue;
        for (const kind of kinds) {
          c.set(kind);
          expect(triangles(root), `${entry.id}: ${kind}`).toBe(game([kind]));
        }
      }
    }
  });
});
