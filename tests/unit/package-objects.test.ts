import { describe, expect, it } from 'vitest';
import { Box3, Group, InstancedMesh, Material, Matrix4, Mesh, PointLight, Vector3 } from 'three/webgpu';
import { preset, Registry } from '@oilrig/model-api';
import * as lighting from '@oilrig/lighting';
import * as bollard from '@oilrig/lighting/bollard-lamp';
import * as edge from '@oilrig/lighting/helipad-edge-light';
import * as flood from '@oilrig/lighting/floodlight';
import * as downlight from '@oilrig/lighting/downlight';
import * as bulkhead from '@oilrig/lighting/bulkhead-lamp';
import * as obstruction from '@oilrig/lighting/obstruction-light';
import * as landscaping from '@oilrig/landscaping';
import * as planter from '@oilrig/landscaping/planter';
import * as grass from '@oilrig/landscaping/grass';
import * as furniture from '@oilrig/furniture';
import * as sofa from '@oilrig/furniture/sofa';
import * as firepit from '@oilrig/furniture/firepit';
import * as fire from '@oilrig/furniture/fire';
import * as equipment from '@oilrig/deck-equipment';
import * as windsock from '@oilrig/deck-equipment/windsock';
import * as ladder from '@oilrig/deck-equipment/boarding-ladder';
import * as fender from '@oilrig/deck-equipment/dock-fender';
import * as line from '@oilrig/deck-equipment/mooring-line';
import * as tender from '@oilrig/tender';
import { Fittings } from '../../packages/shared/geometry/index.ts';
import { createMaterials, createState } from '../../packages/shared/geometry/finishes.ts';

const fixtures = [bollard, edge, flood, downlight, bulkhead, obstruction];
const models = [lighting, ...fixtures, landscaping, planter, grass, furniture, sofa, firepit, fire,
  equipment, windsock, ladder, fender, line, tender];
const lamp = (group: Group) => group.getObjectByProperty('isPointLight', true) as PointLight;

describe('private world model factories', () => {
  it('flashes an obstruction light at one rate, by itself or among a host\'s lights', () => {
    const finishes = createMaterials(createState());
    const sequence = (blinkRate?: number) => {
      const inputs: { blinkRate?: number } = blinkRate === undefined ? {} : { blinkRate };
      const alone = obstruction.createModel(blinkRate === undefined ? {} : { blinkRate });
      const placed = lighting.createLighting({
        ...inputs, finishes,
        lamps: [{ fixture: 'obstruction-light', position: [0, 0, 0], color: 0xff0000, intensity: 1, distance: 5 }],
      });
      const seen = Array.from({ length: 40 }, (_, i) => {
        alone.update(i ? 0.1 : 0, { night: 1 });
        placed.update(i * 0.1, 1);
        return [lamp(alone.group), lamp(placed.group)].map(l => l.intensity);
      });
      const [a, b] = [0, 1].map(i => {
        const brightest = Math.max(...seen.map(s => s[i]));
        return seen.map(s => s[i] > brightest / 2);
      });
      expect(a).toEqual(b);
      return a;
    };
    const usual = sequence();
    expect(new Set(usual).size).toBe(2);
    expect(sequence(0.5)).toEqual(usual);
    expect(sequence(2)).not.toEqual(usual);
    expect(new Set(sequence(0))).toEqual(new Set([true]));
  });

  it('collects each fixture where its host sends it, and makes only the lenses it needs', () => {
    const finishes = createMaterials(createState());
    const { lamp: white, mullion, steelGray } = finishes;
    const id = () => new Material().id;
    const first = id();
    const bollards = lighting.createLighting({ finishes, fixtures: [{ fixture: 'bollard-lamp', position: [0, 0, 0] }] });
    expect(id() - first).toBe(1);
    bollards.dispose();
    const building = new Fittings(), clutter = new Fittings();
    const lights = lighting.createLighting({
      finishes,
      fixtures: (['obstruction-light', 'downlight', 'helipad-edge-light', 'floodlight'] as const).map(fixture => ({ fixture, position: [0, 0, 0] })),
      into: fixture => (fixture === 'obstruction-light' || fixture === 'downlight' ? building : clutter),
    });
    expect(lights.group.children).toHaveLength(0);
    const [inBuilding, inClutter] = [building, clutter].map(parts => (parts.build('parts').children as Mesh[]).map(o => o.material as Material));
    expect(inBuilding).toEqual([inBuilding[0], white]);
    expect(inClutter).toEqual([inClutter[0], steelGray, white]);
    const lenses = [inBuilding[0], inClutter[0]];
    const released: Material[] = [];
    for (const material of [...lenses, white, mullion, steelGray]) material.addEventListener('dispose', () => released.push(material));
    lights.dispose();
    expect(new Set(released)).toEqual(new Set(lenses));
    expect(released).toHaveLength(2);
  });

  it('places equipment that stands still without any wind', () => {
    const finishes = createMaterials(createState());
    const masts = new Fittings(), rest = new Fittings();
    const fixed = equipment.createDeckEquipment({
      finishes, masts: [{ base: [0, 0, 0], top: [0, 5, 0], radius: 0.06 }], fenders: [[1, 0, 0]],
      into: part => (part === 'masts' ? masts : rest),
    });
    fixed.update();
    expect(fixed.group.children).toHaveLength(0);
    expect([masts, rest].map(parts => (parts.build('parts').children as Mesh[]).map(o => o.material))).toEqual([[finishes.steelGray], [finishes.rubber]]);
    // A sock cannot fly without wind.
    // @ts-expect-error
    void (() => equipment.createDeckEquipment({ finishes, windsocks: [[0, 5, 0]] }));
    fixed.dispose();
  });

  it('registers every root and individual asset with distinct preset IDs', () => {
    const registry = new Registry(models.map(m => m.definition));
    for (const { definition, createModel } of models) {
      const saved = preset(definition);
      expect(registry.resolve(JSON.parse(JSON.stringify(saved))).preset).toEqual(saved);
      const model = createModel(saved.parameters);
      model.group.position.set(1, 2, 3);
      model.update(0.1);
      expect(model.group.position.toArray()).toEqual([1, 2, 3]);
      const bounds = new Box3().setFromObject(model.group);
      expect(bounds.isEmpty(), definition.id).toBe(false);
      expect([...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)).toBe(true);
      model.dispose();
      expect(model.group.children).toHaveLength(0);
    }
  });

  it('matches the night and daytime outputs of each fixture, and aims the flood', () => {
    const model = lighting.createModel();
    for (const { definition } of fixtures) {
      model.update(0, { fixture: definition.id, night: 1, blinkRate: 0 });
      const light = lamp(model.group);
      expect(light.intensity).toBeGreaterThan(0);
      if (definition.id === 'floodlight') {
        model.update(0, { heading: 90, depression: 0 });
        expect(light.userData.aim.x).toBeCloseTo(1);
      }
      model.update(0, { night: 0 });
      expect(light.intensity > 0).toBe(definition === edge.definition || definition === obstruction.definition);
      model.update(0, { spill: false, night: 1 });
      expect(light.intensity).toBe(0);
      expect(light.visible).toBe(true);
      model.update(0, { spill: true });
    }
    model.dispose();
  });

  it('aims clustered beams in world space when their parent rotates', () => {
    const host = new Group();
    for (const fixture of [flood, downlight, bulkhead]) {
      const model = fixture.createModel({ heading: 0, depression: 0 });
      host.add(model.group);
      const aim = lamp(model.group).userData.aim as Vector3;
      host.rotation.set(0, 0, 0);
      model.update(0);
      const local = fixture === flood ? new Vector3(0, 0, 1) : new Vector3(0, -1, 0);
      expect(aim.distanceTo(local)).toBeCloseTo(0);
      if (fixture === flood) host.rotation.y = Math.PI / 2;
      else host.rotation.z = Math.PI / 2;
      model.update(0);
      expect(aim.distanceTo(new Vector3(1, 0, 0))).toBeCloseTo(0);
      model.dispose();
    }
  });

  it('animates obstruction lights on independent clocks', () => {
    const a = obstruction.createModel();
    const b = obstruction.createModel();
    a.update(0.5);
    expect(lamp(a.group).intensity).toBeGreaterThan(lamp(b.group).intensity);
    b.update(0.5);
    expect(lamp(a.group).intensity).toEqual(lamp(b.group).intensity);
    a.dispose();
    b.dispose();
  });

  it('positions a repeatable grass bed on soil, retaining dimensions across edits', () => {
    const model = landscaping.createModel({ width: 1.12, depth: 2.12, seed: 90, density: 100 });
    const blades = () => model.group.getObjectByName('grass') as Mesh;
    const vertices = () => blades().geometry.getAttribute('position');
    const original = vertices().array;
    expect(blades().position.y).toBeCloseTo(0.56);
    expect(vertices().count).toBe(2 * 100 * 5);
    model.update(0, { seed: 91 });
    expect(vertices().array[0]).not.toBe(original[0]);
    model.update(0, { seed: 90 });
    expect(vertices().array).toEqual(original);
    const mesh = blades();
    model.update(0.1, { windSpeed: 20, wetness: 0.8 });
    expect(blades()).toBe(mesh);
    model.dispose();
  });

  it('builds three sofas around the animated fire and releases changed geometry', () => {
    const lounge = furniture.createModel();
    expect(lounge.group.getObjectsByProperty('name', 'sofa')).toHaveLength(3);
    // Three crossed sheets, two triangles each, in one draw.
    expect((lounge.group.getObjectByName('flames') as Mesh).geometry.index?.count).toBe(3 * 2 * 3);
    const light = lamp(lounge.group);
    const first = light.intensity;
    lounge.update(0.1);
    expect(light.intensity).not.toBe(first);
    lounge.update(0, { intensity: 0 });
    expect(light.intensity).toBe(0);
    const ember = lounge.group.getObjectByName('embers') as Mesh;
    let released = 0;
    ember.geometry.addEventListener('dispose', () => released++);
    lounge.update(0, { diameter: 1.6 });
    expect(released).toBe(1);
    expect(lamp(lounge.group).intensity).toBe(0);
    lounge.dispose();
  });

  it('responds to wind without rotating the mast or the host', () => {
    const model = windsock.createModel({ windSpeed: 0 });
    const sock = model.group.getObjectByName('sock')!;
    expect(sock.rotation.z).toBeCloseTo(-1.25);
    model.update(0, { windSpeed: 14, windDirection: 0 });
    expect(sock.rotation.z).toBeCloseTo(0);
    expect(sock.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(model.group.rotation.y).toBe(0);
    model.dispose();
  });

  it('updates line endpoints and sag in the local frame with no geometry rebuild', () => {
    const model = line.createModel({ startY: 1, endX: 6, endY: 1, sag: 0.1 });
    const rope = model.group.getObjectByName('rope') as InstancedMesh;
    const m = new Matrix4();
    rope.getMatrixAt(6, m);
    expect(m.elements[13]).toBeCloseTo(0.4);
    model.update(0, { endX: 9 });
    rope.getMatrixAt(11, m);
    const end = new Vector3(0, 1, 0).applyMatrix4(m);
    expect(end.x).toBeCloseTo(9);
    expect(end.y).toBeCloseTo(1);
    model.dispose();
  });

  it('poses the tender beneath the host and switches windshields with hysteresis', () => {
    const boat = tender.createModel({ heave: 1.5, roll: 10 });
    boat.group.position.set(8, 12, 0);
    boat.update(0, { cameraDistance: 44 });
    boat.update(0, { cameraDistance: 40 });
    expect(boat.group.getObjectByName('tender-windscreen')?.visible).toBe(false);
    boat.update(0, { cameraDistance: 37 });
    expect(boat.group.getObjectByName('tender-windscreen')?.visible).toBe(true);
    boat.update(0, { length: 6 });
    const hull = boat.group.getObjectByName('tender-hull')!;
    expect(hull.position.y).toBeCloseTo(1.5);
    expect(hull.rotation.z).toBeCloseTo(Math.PI / 18);
    expect(boat.group.position.toArray()).toEqual([8, 12, 0]);
    boat.dispose();
  });
});
