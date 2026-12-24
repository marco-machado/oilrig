import { Fittings, mergeAll } from '../../packages/shared/geometry/index.ts';
import { createMaterials as createFinishes, createState, disposeGeometry, disposeTree } from '../../packages/shared/geometry/finishes.ts';
import { DIMS, getLayout, type Element, type Layout } from '@oilrig/shared';
import { BoxGeometry, type BufferGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, SphereGeometry, Box3, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { createMaterials } from '../../apps/client/src/world/materials.ts';
import { buildStructure } from '../../apps/client/src/world/structure.ts';

function countDisposals(...geometries: BufferGeometry[]) {
  const counts = geometries.map(() => 0);
  geometries.forEach((g, i) => g.addEventListener('dispose', () => counts[i]++));
  return counts;
}
const loose = (g: BufferGeometry) => g.toNonIndexed();

test('merging consumes its inputs once and any copies it had to make', () => {
  const box = new BoxGeometry(), ball = loose(new SphereGeometry(1, 8, 6));
  const vertices = box.index!.count + ball.attributes.position.count;
  // The unindexed copy is made inside: keep hold of it.
  const copy = loose(box);
  box.toNonIndexed = () => copy;
  const counts = countDisposals(box, ball, copy);
  const merged = mergeAll([box, ball]);
  expect(counts).toEqual([1, 1, 1]);
  expect(merged.index).toBeNull();
  expect(merged.attributes.position.count).toBe(vertices);
  const same = [new BoxGeometry(), new BoxGeometry()];
  const released = countDisposals(...same);
  expect(mergeAll(same).index!.count).toBe(72);
  expect(released).toEqual([1, 1]);
});

test('merging geometries that do not match says so and still releases them', () => {
  const bare = new BoxGeometry().deleteAttribute('uv');
  const counts = countDisposals(bare);
  expect(() => mergeAll([bare, new BoxGeometry()])).toThrow(/different attributes/);
  expect(counts).toEqual([1]);
});

test('a collector draws a finish once, wherever its pieces stand, and keeps shadowless ones apart', () => {
  const paint = new MeshBasicMaterial(), pane = new MeshBasicMaterial();
  pane.userData.castShadow = false;
  const parts = new Fittings();
  parts.add(paint, new BoxGeometry());
  parts.at(new Matrix4().makeTranslation(10, 0, 0)).add(paint, loose(new BoxGeometry()));
  parts.shadowless.add(paint, new BoxGeometry());
  parts.add(pane, new BoxGeometry());
  parts.add(new MeshBasicMaterial());
  const meshes = parts.build('all').children as Mesh[];
  expect(meshes.map(m => [m.material === paint, m.castShadow, m.receiveShadow])).toEqual([
    [true, true, true], [false, false, true], [true, false, false],
  ]);
  const { min, max } = new Box3().setFromObject(meshes[0]);
  expect([min.x, max.x]).toEqual([-0.5, 10.5]);
  // Building empties it, so a second group never shares geometry with the first.
  expect(parts.build('again').children).toHaveLength(0);
});

const paint = new MeshBasicMaterial();

test('a tree is released once, instances included, and leaves what it borrowed', () => {
  for (const [release, spared] of [[disposeGeometry, 2], [(root: Group) => disposeTree(root, new Set([paint])), 1]] as const) {
    const parts = new Fittings();
    parts.add(paint, new BoxGeometry());
    const root = parts.build('copies', [new Matrix4(), new Matrix4().makeTranslation(2, 0, 0)]);
    const copies = root.children[0] as InstancedMesh;
    const own = new MeshBasicMaterial();
    root.add(new Mesh(copies.geometry, own));
    const host = new Group().add(root);
    const events: string[] = [];
    copies.addEventListener('dispose', () => events.push('instances'));
    copies.geometry.addEventListener('dispose', () => events.push('geometry'));
    const materials = [paint, own].map(m => {
      let times = 0;
      m.addEventListener('dispose', () => times++);
      return () => times;
    });
    release(root);
    expect(events.sort()).toEqual(['geometry', 'instances']);
    expect(materials.map(times => times())).toEqual(spared === 2 ? [0, 0] : [0, 1]);
    expect(host.children).toHaveLength(0);
  }
});
test('a set of finishes lists the same ones whatever was read, and knows which it has made', () => {
  const set = createFinishes(createState());
  const keys = Object.keys(set);
  expect(keys).toContain('teak');
  expect(set.created().size).toBe(0);
  const { teak } = set;
  expect(set.teak).toBe(teak);
  expect(teak.name).toBe('teak');
  expect([...set.created()]).toEqual([teak]);
  expect(Object.keys(set)).toEqual(keys);
  let released = 0;
  teak.addEventListener('dispose', () => released++);
  const copy = { ...set };
  expect(Object.keys(copy)).toEqual(keys);
  expect(new Set(Object.values(copy))).toEqual(set.created());
  set.dispose();
  expect(released).toBe(1);
  expect(set.created().size).toBe(0);
});

const base = { id: 'probe', kind: 'probe', collide: false, render: true } as const;
const draw = (element: Element) => {
  const materials = createMaterials();
  const layout: Layout = { ...getLayout(), elements: [element] };
  const meshes = buildStructure(layout, materials).children as Mesh[];
  return new Map(meshes.map(m => [(m.material as { name: string }).name, m]));
};

test('the structure builder turns a box as the layout does', () => {
  const half = Math.SQRT1_2;
  const box = draw({
    ...base, type: 'box', material: 'concrete', center: [5, 1, 2], size: [4, 1, 2], rotation: [0, half, 0, half],
  }).get('concrete')!;
  const size = new Box3().setFromObject(box).getSize(new Vector3());
  // A quarter turn about the vertical swaps its length and width.
  [2, 1, 4].forEach((length, i) => expect(size.getComponent(i)).toBeCloseTo(length, 5));
  expect(new Box3().setFromObject(box).getCenter(new Vector3()).distanceTo(new Vector3(5, 1, 2))).toBeLessThan(1e-6);
});

test('stairs and rails are drawn in the material the layout gives them', () => {
  const stair = draw({ ...base, type: 'stair', material: 'teak', bottom: [0, 0, 0], top: [3, 2, 0], width: 1, risers: 10 });
  expect([...stair.keys()].sort()).toEqual(['steelYellow', 'teak']);
  const rail = draw({ ...base, type: 'rail', material: 'steelDark', points: [[0, 0, 0], [3, 0, 0]], height: DIMS.RAIL_HEIGHT });
  expect([...rail.keys()]).toEqual(['steelDark']);
});
