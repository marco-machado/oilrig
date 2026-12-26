import { preset, Registry, type Definition } from '@oilrig/model-api';
import { createModel as ocean } from '@oilrig/ocean';
import { definition as sea } from '@oilrig/ocean/definition';
import { createModel as effects, createRain, createRotorSpray, rainUniforms } from '@oilrig/particle-effects';
import { definition as particles } from '@oilrig/particle-effects/definition';
import * as splashes from '@oilrig/particle-effects/rain-splashes';
import * as streaks from '@oilrig/particle-effects/rain-streaks';
import * as spray from '@oilrig/particle-effects/rotor-spray';
import { createModel as sky, OceanSky } from '@oilrig/sky';
import { definition as skyDefinition } from '@oilrig/sky/definition';
import { Box3, Group, type InstancedBufferGeometry, type Material, Matrix4, type Mesh, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import { float, uniform, vec2, vec3 } from 'three/tsl';
import { expect, test } from 'vitest';
import { exclusionUniforms, rainTravel, setExclusion, worldSite } from '../../packages/models/environment/particle-effects/src/particles.ts';

/** How many quads of one effect are drawn. */
const drawn = (group: Group, name: string) => ((group.getObjectByName(name) as Mesh).geometry as InstancedBufferGeometry).instanceCount;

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

test('a host draws 1000 streaks and 300 splashes only above 0.02 rain', () => {
  const inputs = rainUniforms();
  const rain = createRain(1000, { covers: [], decks: [], dry: [] }, inputs);
  inputs.rain.value = 0.02;
  rain.update();
  expect(rain.group.visible).toBe(false);
  inputs.rain.value = 0.021;
  rain.update();
  expect(rain.group.visible).toBe(true);
  expect(['rain-streaks', 'rain-splashes'].map(name => drawn(rain.group, name))).toEqual([1000, 300]);
  rain.dispose();
});

test.each([
  [90, 1, 0, 80, 0],
  [0, 0, -1, 0, 3320],
])('rain falls 80 m and travels downwind at a bearing of %i° in ten seconds', (_, dx, dz, x, z) => {
  const inputs = rainUniforms();
  const { travel, update } = rainTravel(inputs);
  inputs.windSpeed.value = 10;
  inputs.windDir.value.set(dx, dz);
  inputs.time.value = 10;
  update();
  expect(travel.value.toArray()).toEqual([x, 2120, z]);
});

test('a gust after an hour moves rain only for the time the new wind blows', () => {
  const inputs = rainUniforms();
  const { travel, update } = rainTravel(inputs);
  inputs.windSpeed.value = 10;
  inputs.windDir.value.set(1, 0);
  inputs.time.value = 3600;
  update();
  const before = travel.value.clone();
  inputs.windSpeed.value = 5;
  inputs.windDir.value.set(0, -1);
  update();
  expect(travel.value).toEqual(before);
  inputs.time.value += 10;
  update();
  expect(travel.value.toArray()).toEqual([1600, 1920, 3360]);
});

test('rain travel stays inside 100 boxes over eight hours at 60 fps', () => {
  const inputs = rainUniforms();
  const { travel, update } = rainTravel(inputs);
  inputs.windSpeed.value = 12.5;
  inputs.windDir.value.set(0.6, -0.8);
  const bounds = new Box3();
  for (let frame = 1; frame <= 8 * 3600 * 60; frame++) {
    inputs.time.value = frame / 60;
    update();
    bounds.expandByPoint(travel.value);
  }
  expect(Math.min(...bounds.min.toArray())).toBeGreaterThanOrEqual(0);
  expect(bounds.max.x).toBeLessThan(3400);
  expect(bounds.max.y).toBeLessThan(2200);
  expect(bounds.max.z).toBeLessThan(3400);
  expect(travel.value.distanceTo(new Vector3(2800, 600, 800))).toBeLessThan(1e-5);
});

test('a rain wrap skips whole boxes at all 31 streak speeds', () => {
  const inputs = rainUniforms();
  const { travel, update } = rainTravel(inputs);
  inputs.windSpeed.value = 10;
  inputs.windDir.value.set(1, 0);
  inputs.time.value = 424; // One second before the 3400 m wrap.
  update();
  const before = travel.value.x;
  inputs.time.value++;
  update();
  const boxes = (before + 8 - travel.value.x) / 34;
  expect(boxes).toBe(100);
  for (let i = 0; i < 31; i++) {
    const speed = 0.85 + i / 100;
    expect(speed * boxes).toBeCloseTo(Math.round(speed * boxes), 6);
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
  const rain = createRain(10, { covers: [], decks: [], dry: [] }, rainUniforms());
  expect(() => rain.setExclusion({ worldToVolume: new Matrix4(), halfExtents: new Vector3(1, 0, 1) })).toThrow(/positive/);
  rain.dispose();
});

test('a volume keeps dry from when it is set until it is cleared, wherever its host moves it', () => {
  const u = exclusionUniforms();
  const cabin = { worldToVolume: new Matrix4(), halfExtents: new Vector3(1.5, 2, 6) };
  expect(u.exclude.value).toBe(false);
  setExclusion(u, cabin);
  expect(u.exclude.value).toBe(true);
  cabin.worldToVolume.makeTranslation(4, 0, 0);
  expect(u.worldToVolume.value.equals(new Matrix4())).toBe(true);
  setExclusion(u, cabin);
  expect(u.worldToVolume.value.equals(cabin.worldToVolume)).toBe(true);
  expect(u.halfExtents.value.equals(cabin.halfExtents)).toBe(true);
  setExclusion(u, null);
  expect(u.exclude.value).toBe(false);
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
  expect([drawn(model.group, 'rain-streaks'), drawn(model.group, 'rain-splashes')]).toEqual([1000, 300]);
  model.dispose();
});

test('a sky turns the stars and wind independently while paused', () => {
  const model = sky();
  model.update(0, { starRotation: 90, windDirection: 225 });
  expect(model.sky.starEx.value.distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-10);
  expect(model.sky.starPole.value.distanceTo(new Vector3(-1, 0, 0))).toBeLessThan(1e-10);
  expect(model.sky.windDir.value.x).toBeCloseTo(-Math.SQRT1_2, 10);
  expect(model.sky.windDir.value.y).toBeCloseTo(Math.SQRT1_2, 10);
  model.dispose();
});

test('a sky centres itself on each camera under a transformed host', () => {
  const { group, sky: dome, dispose } = sky();
  group.position.set(4, -3, 2);
  group.rotation.y = 0.6;
  const scene = new Scene().add(group);
  const rig = new Group();
  rig.position.set(12, 10, 5);
  scene.add(rig);
  for (const x of [3, -7]) {
    const camera = new PerspectiveCamera();
    camera.position.set(x, 1, -2);
    rig.add(camera);
    dome.onBeforeRender(null!, scene, camera, dome.geometry, dome.material, group);
    const centre = new Vector3().setFromMatrixPosition(dome.matrixWorld);
    expect(centre.distanceTo(camera.getWorldPosition(new Vector3()))).toBeLessThan(1e-10);
  }
  dispose();
});

test.each([[90, 140, 0], [0, 0, -140]])('clouds drift downwind at a bearing of %i°', (windDirection, x, z) => {
  const model = sky({ windSpeed: 7, windDirection });
  model.update(10);
  const { cloudDrift, cloudOffset } = model.sky;
  expect(cloudDrift.x).toBeCloseTo(x, 9);
  expect(cloudDrift.y).toBeCloseTo(z, 9);
  expect(cloudOffset.value.x).toBeCloseTo(-x / 1500 * 0.0002 / 0.55, 12);
  expect(cloudOffset.value.y).toBeCloseTo(-z / 1500 * 0.0002 / 0.55, 12);
  model.dispose();
});

test('turning the wind after an hour leaves past drift alone, and calm air only changes the shapes', () => {
  const model = sky({ windSpeed: 7, windDirection: 90 });
  model.update(3600);
  const { cloudDrift, cloudOffset, cloudTime } = model.sky;
  const drift = cloudDrift.clone(), offset = cloudOffset.value.clone(), time = cloudTime.value;
  model.update(0, { windDirection: 130 });
  expect(cloudDrift).toEqual(drift);
  expect(cloudOffset.value).toEqual(offset);
  expect(cloudTime.value).toBe(time);
  model.update(10, { windSpeed: 0 });
  expect(cloudDrift).toEqual(drift);
  expect(cloudOffset.value).toEqual(offset);
  expect(cloudTime.value).toBeCloseTo(time + 0.5, 9);
  model.dispose();
});

test('standalone lightning covers the game flash range in thousandths', () => {
  expect(skyDefinition.parameters.lightning).toMatchObject({ min: 0, max: 0.02, step: 0.001 });
  expect(preset(skyDefinition, { lightning: 0.019 }).parameters.lightning).toBe(0.019);
  expect(() => preset(skyDefinition, { lightning: 0.021 })).toThrow('Invalid parameter lightning');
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
  a.update(0, { lightning: 0.018, moonElevation: -30, moonAzimuth: 300 });
  expect(a.sky.moonIllumination.value).toBeCloseTo(1);
  expect(a.sky.cloudCoverage.value).toBe(1);
  expect(a.sky.lightning.value).toBe(0.018);
  expect(a.sky.cloudTime.value).toBe(cloudTime);
  expect(a.sky.hiddenBelow.value).toBe(-0.25);
  expect(b.sky.hiddenBelow.value).toBe(-2);
  expect(a.sky.starTime.value).toBe(2);
  expect(b.sky.starTime.value).toBe(0);
  expect(b.sky.lightning.value).toBe(0);
  a.dispose();
  expect(a.group.children).toHaveLength(0);
  expect(b.group.children).toHaveLength(1);
  b.dispose();
});

test('rain over a world without decks or covers falls to the sea and splashes on nothing', () => {
  const site = worldSite({ covers: [], decks: [], dry: [] }, exclusionUniforms());
  const { y, wet } = site.surface(vec2(0, 0));
  expect(y).toMatchObject({ value: 0 });
  expect(wet).toMatchObject({ value: false });
  expect(() => site.room(vec3(0, 5, 0), float(1))).not.toThrow();
  // One deck is the last one too, with nothing below it to choose from.
  const one = worldSite({ covers: [], decks: [{ x0: 0, x1: 1, z0: 0, z1: 1, top: 3 }], dry: [] }, exclusionUniforms());
  expect(one.surface(vec2(0, 0)).y).toMatchObject({ value: 3 });
});

test('a host draws rotor spray only while its strength is positive', () => {
  const spray = createRotorSpray(uniform(0));
  expect(spray.mesh.visible).toBe(false);
  spray.strength.value = 0.01;
  spray.update();
  expect(spray.mesh.visible).toBe(true);
  spray.strength.value = 0;
  spray.update();
  expect(spray.mesh.visible).toBe(false);
  spray.dispose();
});

test('a host releases its rain and its rotor spray the same way', () => {
  const rain = createRain(10, { covers: [], decks: [], dry: [] }, rainUniforms());
  const spray = createRotorSpray(uniform(0));
  const scene = new Group().add(rain.group, spray.mesh);
  let released = 0;
  for (const mesh of [...rain.group.children, spray.mesh] as Mesh[]) {
    mesh.geometry.addEventListener('dispose', () => released++);
    (mesh.material as Material).addEventListener('dispose', () => released++);
  }
  for (const it of [rain, spray, rain, spray]) it.dispose();
  expect(released).toBe(6);
  expect(scene.children).toHaveLength(0);
});

test('the weather lights the sky by the sun it is given, whatever the sky showed before', () => {
  const clear = { cloudCover: 0, cloudDensity: 0.3, storm: 0, haze: 0, windSpeed: 5 };
  const noon = new Vector3(0, 1, 0), evening = new Vector3(0.99, 0.12, 0).normalize();
  const used = new OceanSky(), fresh = new OceanSky();
  used.setWeather(1, noon, { ...clear, cloudCover: 1, storm: 1 });
  const low = used.setWeather(1, evening, clear);
  expect(low).toEqual(fresh.setWeather(1, evening, clear));
  expect(low).toEqual({ closed: 0, dim: used.dim.value, gain: used.gain.value });
  expect(used.sunPosition.value.equals(evening)).toBe(true);
  expect(low.gain).toBeGreaterThan(fresh.setWeather(1, noon, clear).gain);
});
