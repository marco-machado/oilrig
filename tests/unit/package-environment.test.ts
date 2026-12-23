import { preset, Registry, type Definition } from '@oilrig/model-api';
import { createModel as ocean } from '@oilrig/ocean';
import { definition as sea } from '@oilrig/ocean/definition';
import { createModel as effects } from '@oilrig/particle-effects';
import { definition as particles } from '@oilrig/particle-effects/definition';
import * as splashes from '@oilrig/particle-effects/rain-splashes';
import * as streaks from '@oilrig/particle-effects/rain-streaks';
import * as spray from '@oilrig/particle-effects/rotor-spray';
import { createModel as sky } from '@oilrig/sky';
import { definition as skyDefinition } from '@oilrig/sky/definition';
import { Group, Matrix4, type Mesh, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';

test('environment presets carry controls and never the host renderer', () => {
  const models = new Registry<Definition>([sea, particles, skyDefinition, streaks.definition, splashes.definition, spray.definition]);
  const data = preset(sea, { quality: 'ultra', windDirection: 242, wash: 0.3 });
  expect(models.resolve(JSON.parse(JSON.stringify(data))).preset).toEqual(data);
  expect(() => preset(sea, { renderer: true })).toThrow('Invalid parameter renderer');
  expect(() => ocean(data.parameters)).toThrow(/initialized WebGPU renderer/);
});

test('particle effects can be placed individually without instantiating sibling effects', () => {
  for (const { definition, createModel } of [streaks, splashes, spray]) {
    const instance = createModel();
    const parent = new Group().add(instance.group);
    expect(instance.group.children.map(o => o.name)).toEqual([definition.id]);
    const mesh = instance.group.children[0] as Mesh;
    let released = 0;
    mesh.geometry.addEventListener('dispose', () => released++);
    instance.dispose();
    instance.dispose();
    expect(released).toBe(1);
    expect(instance.group.children).toHaveLength(0);
    expect(parent.children).toHaveLength(0);
  }
});

test('a host can set and clear a cabin on the rain model without rebuilding the streaks', () => {
  for (const model of [effects(), streaks.createModel()]) {
    const drops = model.group.getObjectByName('rain-streaks');
    const worldToVolume = new Matrix4().makeRotationY(0.5).setPosition(3, 2, 1);
    const halfExtents = new Vector3(1.5, 2, 6);
    model.setExclusion({ worldToVolume, halfExtents });
    model.update(0.1);
    expect(() => model.setExclusion({ worldToVolume, halfExtents: new Vector3() })).toThrow(/positive/);
    model.setExclusion(null);
    expect(model.group.getObjectByName('rain-streaks')).toBe(drops);
    model.dispose();
  }
});

test('rain and spray retain independent controls when the host changes only one value', () => {
  const model = effects({ rain: 0, sprayStrength: 1, drops: 1000 });
  const drops = model.group.getObjectByName('rain-streaks') as Mesh;
  const rings = model.group.getObjectByName('rain-splashes') as Mesh;
  const mist = model.group.getObjectByName('rotor-spray')!;
  expect([drops.visible, rings.visible, mist.visible]).toEqual([false, false, true]);
  model.update(0, { rain: 0.9 });
  model.update(0.1, { sprayStrength: 0 });
  expect([drops.visible, rings.visible, mist.visible]).toEqual([true, true, false]);
  expect(drops.geometry.drawRange.count).toBe(6000);
  expect(rings.geometry.drawRange.count).toBe(1800);
  model.dispose();
});

test('a sky applies edits while paused and advances only its own cloud and star clocks', () => {
  const a = sky({ sunElevation: 30, sunAzimuth: 120, moonElevation: 30, moonAzimuth: 120 });
  const b = sky();
  expect(a.sky.hiddenBelow.value).toBe(-2);
  a.sky.hiddenBelow.value = -0.25;
  expect(a.sky.moonIllumination.value).toBeCloseTo(0);
  a.update(2, { cloudCover: 1 });
  const cloudTime = a.sky.cloudTime.value;
  expect(cloudTime).toBeGreaterThan(0);
  a.update(0, { lightning: 0.8, moonElevation: -30, moonAzimuth: 300 });
  expect(a.sky.moonIllumination.value).toBeCloseTo(1);
  expect(a.sky.cloudCoverage.value).toBe(1);
  expect(a.sky.lightning.value).toBe(0.8);
  expect(a.sky.cloudTime.value).toBe(cloudTime);
  expect(a.sky.hiddenBelow.value).toBe(-0.25);
  expect(b.sky.hiddenBelow.value).toBe(-2);
  expect(a.sky.time.value).toBe(2);
  expect(b.sky.time.value).toBe(0);
  expect(b.sky.lightning.value).toBe(0);
  a.dispose();
  expect(a.group.children).toHaveLength(0);
  expect(b.group.children).toHaveLength(1);
  b.dispose();
});
