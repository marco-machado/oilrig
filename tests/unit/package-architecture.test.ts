import { Box3, BoxGeometry, Group, type Material, Mesh, type Object3D, type PointLight, Vector3 } from 'three/webgpu';
import { uniform } from 'three/tsl';
import { expect, test } from 'vitest';
import { Fittings } from '../../packages/shared/geometry/index.ts';
import { disposeGeometry } from '../../packages/shared/geometry/finishes.ts';
import { createMaterials } from '../../apps/client/src/world/materials.ts';
import { buildFurniture } from '../../apps/client/src/world/furniture.ts';
import { buildLights } from '../../apps/client/src/world/lights.ts';
import { buildProps } from '../../apps/client/src/world/props.ts';
import { buildRig } from '../../apps/client/src/world/rig.ts';
import { buildStructure } from '../../apps/client/src/world/structure.ts';
import { getLayout, WORLD } from '@oilrig/shared';
import * as sharedDimensions from '@oilrig/shared/layout/dims.ts';
import { dimensions } from '@oilrig/platform/definition';
import { createModel as platform, createPlatform } from '@oilrig/platform';
import { createModel as elevator, createMovingLift } from '@oilrig/platform/elevator';
import { createModel as stairs } from '@oilrig/platform/stairs';
import { createBridge, createModel as bridge, definition as bridgeDefinition, type DoorMove } from '@oilrig/bridge';
import { createModel as door, createSlidingDoors } from '@oilrig/bridge/sliding-door';

test('standalone dimensions match the shared platform and Bridge layout', () => {
  // The shared elevator also includes simulation settings and stop labels.
  const { SEABED, BRIDGE_FOOTPRINT, ...structure } = dimensions;
  expect({ ...sharedDimensions }).toMatchObject(structure);
  expect(WORLD.seabed).toBe(SEABED);
  expect(sharedDimensions.BRIDGE).toMatchObject(BRIDGE_FOOTPRINT);
  const { x0, x1, z0, z1, floor } = sharedDimensions.BRIDGE;
  const model = bridge();
  model.group.position.set((x0 + x1) / 2, floor, (z0 + z1) / 2);
  model.group.updateMatrixWorld();
  const layout = getLayout();
  for (const kind of ['bridge-floor', 'roof']) {
    const box = layout.elements.find(e => e.kind === kind);
    if (box?.type !== 'box') throw new Error('Missing ' + kind);
    const bounds = new Box3().setFromObject(model.group.getObjectByName(kind)!);
    expect(bounds.getCenter(new Vector3()).distanceTo(new Vector3(...box.center))).toBeCloseTo(0, 5);
    expect(bounds.getSize(new Vector3()).distanceTo(new Vector3(...box.size))).toBeCloseTo(0, 5);
  }
  const panels = model.group.getObjectsByProperty('name', 'panel');
  expect(panels).toHaveLength(layout.doors.length);
  for (const { center, size } of layout.doors) {
    const panel = panels.find(p => p.getWorldPosition(new Vector3()).distanceTo(new Vector3(...center)) < 1e-5);
    const glass = new Box3().setFromObject(panel!.children[0]);
    expect(glass.getSize(new Vector3()).distanceTo(new Vector3(...size))).toBeCloseTo(0, 5);
  }
  model.dispose();
});

test('the smallest roof keeps the sliding panel and handles clear of the south columns', () => {
  const field = bridgeDefinition.parameters.overhang;
  if (field.type !== 'range') throw new Error('Missing overhang range');
  const model = bridge({ overhang: field.min, southWest: 0.5 });
  const columns = model.group.getObjectByName('roof-column')!;
  const panel = model.group.getObjectByName('southWest')!.getObjectByName('panel')!;
  const edge = new Box3().setFromObject(panel).max.z;
  const positions = (columns.children[0] as Mesh).geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const z = positions.getZ(i);
    if (z > 0) expect(z).toBeGreaterThan(edge);
  }
  model.dispose();
});

test('the platform owns the structure and lift, with independently switchable sections', () => {
  const model = platform();
  const part = (name: string) => model.group.getObjectByName(name)!;
  const sections = model.group.children[0];
  const otherAssets = new Set(['windsock-pole', 'planter', 'bridge-floor', 'roof', 'fascia', 'roof-column',
    'glass-wall', 'mullion', 'glazing-channel']);
  const expected = getLayout().elements.filter(e => e.render && !otherAssets.has(e.kind)).map(e => e.kind);
  const structure = sections.children.filter(s => s.name !== 'lift').flatMap(s => s.children.map(c => c.name));
  expect(new Set(structure)).toEqual(new Set(expected));
  expect(new Box3().setFromObject(part('helideck')).max.y).toBeCloseTo(20);
  expect(new Box3().setFromObject(part('boat-landing')).max.y).toBeCloseTo(3);
  model.update(0, { railings: false, elevator: false, gangways: false });
  for (const name of ['deck-rail', 'walkway-rail', 'elevator', 'lift', 'gangways']) expect(part(name).visible).toBe(false);
  expect(part('deck').visible).toBe(true);
  model.update(0, { elevator: true });
  expect(part('lift').visible).toBe(true);
  expect(part('deck-rail').visible).toBe(false);
  model.dispose();
});

/** Each finish's triangles as text, counted, so two drawings compare whatever their order, their indexing and their meshes. */
function drawing(roots: Object3D[]) {
  const finishes = new Map<string, Map<string, number>>();
  const meshes: Mesh[] = [];
  for (const root of roots) root.traverse(o => { if (o instanceof Mesh) meshes.push(o); });
  for (const { geometry, material } of meshes) {
    const name = (material as Material).name || 'of its own';
    const counts = finishes.get(name) ?? new Map<string, number>();
    finishes.set(name, counts);
    const { index, attributes: { position } } = geometry;
    const vertex = (i: number) => {
      const v = index ? index.getX(i) : i;
      return [position.getX(v), position.getY(v), position.getZ(v)].map(n => (Math.round(n * 1e3) + 0) / 1e3).join();
    };
    for (let i = 0; i < (index ?? position).count; i += 3) {
      const key = [vertex(i), vertex(i + 1), vertex(i + 2)].sort().join(' ');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return finishes;
}

test('the packages draw the layout and the parts it has no elements for, and nothing else, in one mesh per finish', () => {
  const layout = getLayout();
  const materials = createMaterials();
  const structure = buildStructure(layout, materials);
  // The lounge, the light fixtures and the ladder and fenders are pieces of the layout, not elements of it.
  const pieces = [buildFurniture(layout, materials), buildLights(layout, materials), buildProps({ ...layout, elements: [] }, materials, 0)];
  // The layout's planters are solid. The soil bed inside each casts the shadow at its foot.
  const beds = layout.elements.flatMap(e => {
    if (e.type !== 'box' || e.kind !== 'planter') return [];
    const { center: [x, y, z], size: [w, h, d] } = e;
    return [new Mesh(new BoxGeometry(w - 0.12, 0.04, d - 0.12).translate(x, y + h / 2 - 0.06, z), materials.corten)];
  });
  expect(beds).toHaveLength(7);
  const rig = buildRig(layout, materials, 0);
  const expected = drawing([structure, ...pieces.map(p => p.group), ...beds]);
  const actual = drawing([rig.building, rig.clutter, rig.props.group, rig.furniture.group, rig.lights.group]);
  expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());
  for (const [finish, triangles] of expected) {
    const drawn = actual.get(finish)!;
    const differ = [...new Set([...triangles.keys(), ...drawn.keys()])].filter(key => triangles.get(key) !== drawn.get(key));
    expect(differ.slice(0, 3), `${finish}: ${differ.length} triangles missing or extra`).toEqual([]);
  }
  for (const { material, castShadow } of structure.children as Mesh[]) {
    const own = (rig.building.children as Mesh[]).filter(o => o.material === material);
    expect(own.map(o => o.castShadow), (material as Material).name).toEqual([castShadow]);
  }
  // Baked and hidden surfaces are apart, and in each batch a finish is one mesh.
  for (const batch of [rig.building, rig.clutter]) {
    expect(batch.children.every(o => o instanceof Mesh)).toBe(true);
    expect(new Set((batch.children as Mesh[]).map(o => o.material)).size).toBe(batch.children.length);
  }
  expect((rig.clutter.children as Mesh[]).map(o => (o.material as Material).name).filter(Boolean).sort())
    .toEqual(['lamp', 'mullion', 'rubber', 'steelGray']);
  // The panes the probe bakes hide are the ones in the scene.
  expect(rig.glass).toHaveLength(2);
  expect(rig.glass).toEqual((rig.building.children as Mesh[]).filter(o => (o.material as Material).transparent));
  for (const part of [...pieces, rig]) part.dispose();
  disposeGeometry(new Group().add(structure, ...beds));
  materials.dispose();
});

test('the rig releases its geometry and its own finishes once, and leaves the host its own', () => {
  const materials = createMaterials();
  const rig = buildRig(getLayout(), materials, 1);
  const scene = new Group().add(...rig.groups);
  const released = new Map<object, number>();
  const watch = (o: Material | Mesh['geometry']) => {
    released.set(o, 0);
    o.addEventListener('dispose', () => released.set(o, released.get(o)! + 1));
  };
  const all = new Set<Material | Mesh['geometry']>();
  scene.traverse(o => {
    if (o instanceof Mesh) all.add(o.geometry).add(o.material);
  });
  const borrowed: ReadonlySet<object> = materials.created();
  for (const o of [...all, ...materials.created()]) if (!released.has(o)) watch(o);
  rig.dispose();
  expect(scene.children).toHaveLength(0);
  const wrong = [...released].filter(([o, times]) => times !== (borrowed.has(o) ? 0 : 1));
  expect(wrong.map(([o, times]) => [(o as Material).type, (o as Material).name, times])).toEqual([]);
});

test('the platform draws one mesh per finish by itself, with a lift that moves', () => {
  const model = createPlatform();
  const meshes = model.group.children.filter(o => o instanceof Mesh);
  expect(meshes).toHaveLength(9);
  expect(new Set(meshes.map(o => o.material)).size).toBe(meshes.length);
  const panes = meshes.filter(o => o.material.transparent);
  expect(panes).toHaveLength(1);
  expect(panes[0].castShadow).toBe(false);
  expect(model.lift.group.parent).toBe(model.group);
  const car = model.lift.group.getObjectByName('elevator-car')!;
  const lamp = car.getObjectByProperty('isPointLight', true) as PointLight;
  const stops = model.lift.group.children.filter(o => o.name === 'landing-doors');
  const leaves = () => stops.map(stop => stop.getObjectByName('right-inner')!.position.x);
  const inputs = { y: 20, stop: 1, doors: 1, destination: null, calling: null, wetness: 0, night: 0 };
  model.update(inputs);
  expect(leaves()).toEqual([0.25, 1.25]);
  // At departure height still equals the old stop. Only the timeline decides which gates can open.
  model.update({ ...inputs, stop: null, destination: 0, calling: 1, wetness: 1, night: 1 });
  expect(leaves()).toEqual([0.25, 0.25]);
  expect(lamp.intensity).toBe(5.5);
  model.update({ ...inputs, y: 3, stop: 0 });
  expect(car.position.y).toBe(3);
  expect(leaves()).toEqual([1.25, 0.25]);
  expect(lamp.intensity).toBe(1.5);
  model.dispose();
});

test('a host lights the platform by its own night, and collects geometry only with finishes of its own', () => {
  const finishes = createMaterials();
  const nightLights = uniform(0);
  const into = new Fittings();
  const model = createPlatform({ finishes, nightLights, into });
  expect(model.group.children).toEqual([model.lift.group]);
  const lamp = model.group.getObjectByProperty('isPointLight', true) as PointLight;
  const inputs = { y: 3, stop: 0, doors: 0, destination: null, calling: null };
  model.update(inputs);
  expect(lamp.intensity).toBe(1.5);
  nightLights.value = 1;
  model.update(inputs);
  expect(lamp.intensity).toBe(5.5);
  model.dispose();
  disposeGeometry(into.build('structure'));
  // Finishes that a package made for itself would be left behind in the host's collector.
  // @ts-expect-error
  void (() => createPlatform({ into }));
  // @ts-expect-error
  void (() => createBridge({ into }));
  finishes.dispose();
});

test('a lift can be shown with one landing', () => {
  const { stops } = sharedDimensions.ELEVATOR;
  for (const served of [stops, [stops[0]]]) {
    const lift = createMovingLift(served);
    expect(lift.group.children.filter(o => o.name === 'landing-doors').map(o => o.position.y)).toEqual([...served]);
    lift.dispose();
  }
});

test('only doors at the current stop open and the moving car carries the lamp', () => {
  const model = elevator({ doors: 1 });
  const lift = model.group.getObjectByName('lift')!;
  const car = lift.getObjectByName('elevator-car')!;
  const light = car.getObjectByProperty('isPointLight', true) as PointLight;
  const stops = lift.children.filter(c => c.name === 'landing-doors');
  const leaves = () => stops.map(stop => stop.getObjectByName('right-inner')!.position.x);
  expect(leaves()).toEqual([1.25, 0.25]);
  expect(light.intensity).toBe(1.5);
  model.update(1, { carHeight: 12, night: 1 });
  expect(car.position.y).toBe(12);
  expect(light.intensity).toBe(5.5);
  expect(leaves()).toEqual([0.25, 0.25]);
  model.update(1, { carHeight: 20 });
  expect(leaves()).toEqual([0.25, 1.25]);
  model.dispose();
});

test('resizing a flight releases the original geometry while preserving host placement', () => {
  const model = stairs();
  const host = new Group().add(model.group);
  model.group.position.set(4, 3, 2);
  const geometry = (model.group.getObjectByProperty('isMesh', true) as Mesh).geometry;
  let released = 0;
  geometry.addEventListener('dispose', () => released++);
  model.update(0, { wetness: 1 });
  expect(released).toBe(0);
  model.update(0, { run: 8 });
  expect(released).toBe(1);
  expect(model.group.position.toArray()).toEqual([4, 3, 2]);
  model.dispose();
  model.dispose();
  expect(host.children).toHaveLength(0);
});

test('Bridge sensors move the nearest of five doors, hold, close and reverse mid-slide', () => {
  const model = bridge();
  const panel = (name: string) => model.group.getObjectByName(name)!.getObjectByName('panel')!;
  const ids = ['north', 'east', 'west', 'southWest', 'southEast'];
  const closed = ids.map(id => panel(id).position.clone());
  model.setVisitors([[2, 0, -8]]);
  model.update(0.3);
  const half = panel('north').position.x;
  expect(half).toBeCloseTo(2 - 2.28 / 2);
  expect(ids.slice(1).map(id => panel(id).position)).toEqual(closed.slice(1));
  model.update(0.3);
  model.setVisitors([]);
  model.update(1.5);
  expect(panel('north').position.x).toBeCloseTo(2 - 2.28);
  model.update(0.3);
  expect(panel('north').position.x).toBeCloseTo(half);
  model.setVisitors([[2, 0, -6]]);
  model.update(0.1);
  expect(panel('north').position.x).toBeLessThan(half);
  model.dispose();
});

test('a paused frame preserves automatic travel and the hold can expire within a long frame', () => {
  const model = door();
  const panel = model.group.getObjectByName('panel')!;
  model.setVisitors([[0, 0, 1]]);
  model.update(0.3);
  model.update(0, { night: 1 });
  expect(panel.position.x).toBeCloseTo(-1.14);
  model.setVisitors([]);
  model.update(1.8);
  expect(panel.position.x).toBeCloseTo(-1.14);
  model.update(0.3);
  expect(panel.position.x).toBeCloseTo(0);
  model.dispose();
});

test('the wider sensor expires at the same time across frame rates', () => {
  for (const frames of [1, 90]) {
    const model = door();
    model.setVisitors([[0, 0, 1]]);
    model.update(0.2);
    model.setVisitors([]);
    for (let i = 0; i < frames; i++) model.update(1.5 / frames);
    model.setVisitors([[0, 0, 2.7]]);
    model.update(0.3);
    expect(model.group.getObjectByName('panel')!.position.x).toBeCloseTo(-1.14);
    model.dispose();
  }
});

test('a detached sliding door uses the panel height for its sensor, independently of the sill', () => {
  const model = door();
  const panel = model.group.getObjectByName('panel')!;
  model.setVisitors([[0, -0.59, 0]]);
  model.update(0.6);
  expect(panel.position.x).toBe(0);
  model.setVisitors([[0, 3.09, 0]]);
  model.update(0.6);
  expect(panel.position.x).toBeCloseTo(-2.28);
  model.setVisitors([]);
  model.update(2.1);
  expect(panel.position.x).toBe(0);
  model.update(0, { open: 0.5 });
  expect(panel.position.x).toBeCloseTo(-1.14);
  model.dispose();
});

test('door movement reports the world position and remaining time only at starts and reversals', () => {
  const model = bridge();
  const parent = new Group().add(model.group);
  parent.position.set(10, 2, 4);
  parent.rotation.y = Math.PI / 2;
  const moves: DoorMove[] = [];
  model.onMove = move => moves.push(move);
  model.setVisitors([[2, 0, -8]]);
  model.update(0);
  expect(moves).toHaveLength(0);
  model.update(0.2);
  model.update(0.4);
  model.setVisitors([]);
  model.update(1.5);
  expect(moves).toHaveLength(1);
  expect(moves[0]).toMatchObject({ id: 'north', type: 'slide', seconds: 0.6 });
  expect(new Vector3(...moves[0].position).distanceTo(new Vector3(2.93, 3.56, 2))).toBeCloseTo(0);
  model.update(0.15);
  model.setVisitors([[2, 0, -8]]);
  model.update(0.1);
  model.update(0.1);
  expect(moves.map(m => m.type)).toEqual(['slide', 'slide', 'reverse']);
  expect(moves[2].seconds).toBeCloseTo(0.15);
  model.dispose();
});

test('a standalone door retains its movement callback when resized', () => {
  const model = door();
  const moves: DoorMove[] = [];
  model.onMove = move => moves.push(move);
  model.update(0, { doorWidth: 1.8, open: 0.5 });
  model.setVisitors([[0, 0, 1]]);
  model.update(0.1);
  expect(moves).toHaveLength(1);
  expect(moves[0]).toMatchObject({ id: 'open', type: 'slide', seconds: 0.3 });
  model.dispose();
});

test('a wall without doors gets an empty set, and each door comes first under its ID', () => {
  const { glass, steelDark } = createMaterials();
  const finishes = { glass, sill: steelDark, nightLights: uniform(0) };
  const none = createSlidingDoors([], finishes);
  expect(none.panels).toEqual([]);
  expect(none.group.children).toHaveLength(0);
  const { doors: defs } = getLayout();
  const { group, panels, dispose } = createSlidingDoors(defs, finishes);
  expect(group.children.slice(0, defs.length).map(o => o.name)).toEqual(defs.map(d => d.id));
  defs.forEach((d, i) => expect(group.getObjectByName(d.id)!.children).toEqual([panels[i].group]));
  // Taken down, the set releases what it made and leaves the host its glass and sill.
  const released = new Map<Material, number>();
  group.traverse(o => { if (o instanceof Mesh) released.set(o.material, 0); });
  for (const material of released.keys()) material.addEventListener('dispose', () => released.set(material, released.get(material)! + 1));
  new Group().add(group);
  dispose();
  expect(group.parent).toBeNull();
  expect(released.size).toBeGreaterThan(5);
  for (const [material, times] of released) expect(times, material.name).toBe(material === glass || material === steelDark ? 0 : 1);
  none.dispose();
});
