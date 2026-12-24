import { Box3, Group, Mesh, PointLight, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { createMaterials } from '../../apps/client/src/world/materials/index.ts';
import { buildStructure } from '../../apps/client/src/world/structure.ts';
import { getLayout, WORLD } from '@oilrig/shared';
import * as sharedDimensions from '@oilrig/shared/layout/dims.ts';
import { dimensions } from '@oilrig/platform/definition';
import { createModel as platform, createPlatform } from '@oilrig/platform';
import { createModel as elevator } from '@oilrig/platform/elevator';
import { createModel as stairs } from '@oilrig/platform/stairs';
import { createModel as bridge, definition as bridgeDefinition, type DoorMove } from '@oilrig/bridge';
import { createModel as door } from '@oilrig/bridge/sliding-door';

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

test('the game draws the complete static layout once per finish and retains ownership of shared materials', () => {
  const layout = getLayout();
  const materials = createMaterials();
  const full = buildStructure(layout, materials);
  const platform = createPlatform(materials);
  const rest = buildStructure(layout, materials, platform.group);
  const staticMeshes = [...platform.group.children, ...rest.children].filter(o => o instanceof Mesh);
  expect(staticMeshes).toHaveLength(full.children.length);
  for (const expected of full.children as Mesh[]) {
    const actual = staticMeshes.find(o => o.material === expected.material)!;
    expect(actual.geometry.index?.count).toBe(expected.geometry.index?.count);
    expect(actual.geometry.attributes.position.count).toBe(expected.geometry.attributes.position.count);
    expect(actual.castShadow).toBe(expected.castShadow);
  }
  expect(platform.glass[0]).toBe(staticMeshes.find(o => o.material === materials.glassThin));
  let disposed = 0;
  for (const material of Object.values(materials)) material.addEventListener('dispose', () => disposed++);
  platform.dispose();
  expect(disposed).toBe(0);
  for (const mesh of [...full.children, ...rest.children] as Mesh[]) mesh.geometry.dispose();
  for (const material of Object.values(materials)) material.dispose();
});

test('the game batches the platform by finish and keeps the lift and glass available for probe bakes', () => {
  const layout = getLayout();
  const owned = layout.elements.filter(e => e.platform);
  expect(owned).toHaveLength(355);
  expect(owned.every(e => e.render)).toBe(true);
  expect(layout.elements.filter(e => e.render && !e.platform).map(e => e.kind)).toContain('windsock-pole');
  expect(owned.filter(e => e.kind === 'terrace')).toHaveLength(4);
  const model = createPlatform();
  const meshes = model.group.children.filter(o => o instanceof Mesh);
  expect(meshes).toHaveLength(9);
  expect(new Set(meshes.map(o => o.material)).size).toBe(meshes.length);
  expect(model.glass).toEqual(meshes.filter(o => o.material.transparent));
  expect(model.glass).toHaveLength(1);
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
