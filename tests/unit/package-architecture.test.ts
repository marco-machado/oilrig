import { Box3, Group, Mesh, PointLight } from 'three/webgpu';
import { expect, test } from 'vitest';
import { getLayout } from '@oilrig/shared';
import { createModel as platform } from '@oilrig/platform';
import { createModel as elevator } from '@oilrig/platform/elevator';
import { createModel as stairs } from '@oilrig/platform/stairs';
import { createModel as bridge } from '@oilrig/bridge';
import { createModel as door } from '@oilrig/bridge/sliding-door';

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
