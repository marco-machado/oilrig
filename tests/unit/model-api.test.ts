import { describe, expect, it, test } from 'vitest';
import { bearing, direction, preset, Registry, subtractRects, type Definition } from '@oilrig/model-api';
import { definition as manta } from '@oilrig/manta/definition';
import { createModel } from '@oilrig/rescue-vtol';
import { definition as rescue } from '@oilrig/rescue-vtol/definition';
import { configureAircraft } from '@oilrig/shared/layout/aircraft.ts';
import { Vector2, Vector3 } from 'three/webgpu';

test('bearings run clockwise from north, which is −Z', () => {
  const wind = new Vector2();
  const sun = new Vector3();
  for (const [degrees, x, z] of [[0, 0, -1], [90, 1, 0], [180, 0, 1], [270, -1, 0]]) {
    bearing(wind, degrees);
    expect(wind.distanceTo(new Vector2(x, z))).toBeLessThan(1e-12);
    direction(sun, degrees, 0);
    expect(sun.distanceTo(new Vector3(x, 0, z))).toBeLessThan(1e-12);
  }
  direction(sun, 90, 30);
  expect(sun.distanceTo(new Vector3(Math.sqrt(3) / 2, 0.5, 0))).toBeLessThan(1e-12);
});

test('rectangles less their holes cover what is left, once', () => {
  const outer = { x0: 0, x1: 10, z0: 0, z1: 6 };
  const holes = [{ x0: 2, x1: 4, z0: 1, z1: 3 }, { x0: 3, x1: 6, z0: 2, z1: 9 }];
  const left = subtractRects(outer, holes);
  const inside = (r: typeof outer, x: number, z: number) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1;
  for (let x = 0.25; x < 10; x += 0.5) for (let z = 0.25; z < 6; z += 0.5) {
    expect(left.filter(r => inside(r, x, z)).length, `${x}, ${z}`).toBe(holes.some(h => inside(h, x, z)) ? 0 : 1);
  }
  expect(subtractRects(outer, [])).toEqual([outer]);
  expect(subtractRects(outer, [outer])).toEqual([]);
});

describe('portable model definitions', () => {
  it('reads deployment presets without loading a renderer and keeps independent copies', () => {
    const registry = new Registry<Definition>([manta, rescue]);
    const original = preset(rescue, { length: 9, color: '#aa6633' });
    const copy = registry.resolve(JSON.parse(JSON.stringify(original))).preset;
    copy.parts[0].position[0] = -0.7;
    expect(original.parts[0].position[0]).toBe(-0.53);
    const aircraft = configureAircraft(copy);
    expect(aircraft.seats[0][0]).toBeCloseTo(-0.525);
    expect(aircraft.landing).toHaveLength(3);
    expect(aircraft.body.nose).toBe(-4.5);
    expect(aircraft.cameras).toHaveLength(2);
    expect(aircraft.attachments).toHaveLength(1);
    expect(configureAircraft(preset(manta)).landing).toHaveLength(4);
    expect(() => registry.register(manta)).toThrow('duplicate');
    expect(() => registry.resolve({ ...original, model: 'missing' })).toThrow('Unknown');
    expect(() => registry.resolve({ ...original, version: 'future' })).toThrow('version');
    expect(() => registry.resolve({ ...original, parts: [] })).toThrow('layout');
    for (const parameters of [{ extra: true }, { length: '9' }, { length: 9.123 }, { tilt: 91 }, { color: 'blue' }]) {
      expect(() => registry.resolve({ ...original, parameters })).toThrow('Invalid parameter');
    }
    copy.parts.at(-1)!.size![0] = -1;
    expect(() => registry.resolve(copy)).toThrow('dimensions');
  });

  it('keeps visual dimensions and simulation geometry in agreement', () => {
    const settings = preset(rescue, { length: 10, color: '#ac1133' });
    const model = createModel(settings.parameters);
    const physics = configureAircraft(settings);
    expect(model.hull.color.getHexString()).toBe('ac1133');
    expect(model.validate().dimensions.z).toBeCloseTo(physics.body.tail - physics.body.nose);
    const hub = model.group.getObjectByName('Nacelle_FR')!;
    expect(hub.position.x * model.group.scale.x).toBeCloseTo(physics.fans[0].x);
    model.update(0, { tilt: 30 });
    expect(hub.rotation.x).toBeCloseTo(-Math.PI / 6);
    expect(model.validate().dimensions.z).toBeCloseTo(10);
  });
});
