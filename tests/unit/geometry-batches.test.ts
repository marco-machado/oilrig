import { Fittings, mergeAll } from '../../packages/shared/geometry/index.ts';
import { disposeGeometry, disposeTree } from '../../packages/shared/geometry/finishes.ts';
import { BoxGeometry, type BufferGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, SphereGeometry, Box3 } from 'three/webgpu';
import { expect, test } from 'vitest';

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
