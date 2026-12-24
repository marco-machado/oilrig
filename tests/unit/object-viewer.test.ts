import { describe, expect, it } from 'vitest';
import { type Material, Mesh, type Object3D } from 'three/webgpu';
import { getLayout } from '@oilrig/shared';
import { CATALOG } from '../../apps/client/src/viewer/catalog.ts';
import { createMaterials } from '../../apps/client/src/world/materials.ts';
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

  it('releases what a variant made when another is picked, and keeps the finishes', async () => {
    const materials = createMaterials();
    const made = (root: Object3D) => {
      const all = new Set<Mesh['geometry'] | Material>();
      root.traverse((o) => { if (o instanceof Mesh) for (const it of [o.geometry, o.material].flat()) all.add(it); });
      return all;
    };
    let own = 0;
    // Everything built by these factories alone; the vehicles and people have their own lifecycles.
    for (const entry of CATALOG.filter((e) => ['Furniture', 'Fittings', 'Props', 'Light fixtures'].includes(e.category))) {
      const { root, controls } = await entry.build(materials);
      for (const c of controls) {
        if (c.type !== 'select' || c.options.length < 2) continue;
        for (const [value] of c.options) {
          const released = new Set<unknown>();
          const before = made(root);
          for (const it of before) it.addEventListener('dispose', () => released.add(it));
          c.set(value);
          const after = made(root);
          const gone = [...before].filter((it) => !after.has(it) && !materials.created().has(it as Material));
          expect(gone.filter((it) => !released.has(it)), `${entry.id}: ${value}`).toEqual([]);
          expect([...released].filter((it) => materials.created().has(it as Material))).toEqual([]);
          own += [...released].filter((it) => (it as Material).isMaterial).length;
        }
      }
    }
    expect(own).toBeGreaterThan(0);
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
