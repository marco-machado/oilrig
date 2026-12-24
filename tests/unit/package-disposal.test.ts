import { Fittings } from '../../packages/shared/geometry/index.ts';
import { createMaterials, createState, type MaterialSet } from '../../packages/shared/geometry/finishes.ts';
import { createBridge } from '@oilrig/bridge';
import { doorway } from '../../packages/models/world/bridge/src/shell.ts';
import * as facade from '@oilrig/bridge/facade';
import * as floor from '@oilrig/bridge/floor';
import * as roof from '@oilrig/bridge/roof';
import { createSlidingDoors } from '@oilrig/bridge/sliding-door';
import { createDeckEquipment } from '@oilrig/deck-equipment';
import { createLounge } from '@oilrig/furniture';
import { createLandscaping } from '@oilrig/landscaping';
import { createLighting } from '@oilrig/lighting';
import { WaveSampler } from '@oilrig/ocean';
import { createPlatform } from '@oilrig/platform';
import { createMovingLift } from '@oilrig/platform/elevator';
import * as tender from '@oilrig/tender';
import { uniform } from 'three/tsl';
import {
  type BufferAttribute, type BufferGeometry, Color, type EventDispatcher, Group, Material, Mesh, type Object3D, type ReadbackBuffer, Vector2,
  type WebGPURenderer,
} from 'three/webgpu';
import { expect, test } from 'vitest';

const worn = (root: Object3D) => {
  const seen = { geometries: new Set<BufferGeometry>(), materials: new Set<Material>() };
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    seen.geometries.add(node.geometry);
    for (const material of [node.material].flat()) seen.materials.add(material);
  });
  return seen;
};
/** How often each was disposed, from now on. */
function disposals(of: Iterable<BufferGeometry | Material>) {
  const times = new Map([...of].map(it => [it, 0]));
  for (const it of times.keys()) (it as Material).addEventListener('dispose', () => times.set(it, times.get(it)! + 1));
  return () => [...times.values()];
}
const all = (list: readonly number[], times: number) => list.every(n => n === times);
/** Three counts the materials up as they are made. */
const nextId = () => new Material().id;

const wind = { time: uniform(0), windSpeed: uniform(5), windDir: uniform(new Vector2(1, 0)), wetness: uniform(0), nightLights: uniform(0) };

/** What the game asks each factory for, with finishes that are the game's. */
const placed: Record<string, (finishes: MaterialSet) => { root: Object3D; dispose(): void }> = {
  platform(finishes) {
    const { group, dispose } = createPlatform({ finishes, nightLights: wind.nightLights });
    return { root: group, dispose };
  },
  bridge(finishes) {
    const { group, dispose } = createBridge({ finishes });
    return { root: group, dispose };
  },
  'sliding doors'({ glass, steelGray }) {
    const { group, dispose } = createSlidingDoors([doorway('north', [0, 0, 0], [0, 1], 2, 3)], { glass, sill: steelGray, nightLights: wind.nightLights });
    return { root: group, dispose };
  },
  'deck equipment'(finishes) {
    const { group, dispose } = createDeckEquipment({
      finishes, wind, windsocks: [[0, 5, 0]], masts: [{ base: [0, 0, 0], top: [0, 5, 0], radius: 0.06 }], fenders: [[1, 0, 0]],
    });
    return { root: group, dispose };
  },
  lounge(finishes) {
    const { group, dispose } = createLounge({
      finishes, upholstery: new Color('#8a8f94'), time: wind.time,
      pieces: [0, 4].flatMap(x => [
        { kind: 'outdoor-sofa' as const, position: [x, 0, 0] as const, rotationY: 0, width: 2, depth: 0.9 },
        { kind: 'firepit' as const, position: [x, 0, 2] as const, rotationY: 0, radius: 0.6, height: 0.4 },
      ]),
    });
    return { root: group, dispose };
  },
  landscaping({ corten }) {
    const { group, dispose } = createLandscaping({
      corten, weather: wind, density: 20,
      planters: [{ center: [0, 0.3, 0], size: [1.2, 0.6, 2.2] }], beds: [{ position: [0, 0.56, 0], width: 1.1, depth: 2.1, seed: 3 }],
    });
    return { root: group, dispose };
  },
  lighting(finishes) {
    const { group, dispose } = createLighting({
      finishes, fixtures: (['obstruction-light', 'helipad-edge-light', 'bollard-lamp'] as const).map(fixture => ({ fixture, position: [0, 0, 0] })),
    });
    return { root: group, dispose };
  },
  tender({ teakZ, steelGray }) {
    const { hull, dispose } = tender.createTender([8, 2.6, 1.1], { deck: teakZ, steel: steelGray });
    return { root: hull, dispose };
  },
};

test.each(Object.keys(placed))('%s releases what it made once and what it borrowed never', name => {
  const finishes = createMaterials(createState());
  const { root, dispose } = placed[name](finishes);
  const borrowed = finishes.created();
  const host = new Group().add(root);
  const { geometries, materials } = worn(root);
  const made = [...materials].filter(m => !borrowed.has(m));
  const owned = disposals([...geometries, ...made]);
  const others = disposals(borrowed);
  expect(borrowed.size).toBeGreaterThan(0);
  dispose();
  dispose();
  expect(all(owned(), 1), owned().join()).toBe(true);
  expect(all(others(), 0), others().join()).toBe(true);
  expect(host.children).toHaveLength(0);
  // Nothing was made only to be let go.
  expect(finishes.created().size).toBe(borrowed.size);
  finishes.dispose();
  expect(all(others(), 1)).toBe(true);
});

test('the moving lift of an elevator is released once, with the finishes it made', () => {
  const lift = createMovingLift([20]);
  const { geometries, materials } = worn(lift.group);
  const released = disposals([...geometries, ...materials]);
  lift.dispose();
  lift.dispose();
  expect(all(released(), 1), released().join()).toBe(true);
});

test.each(['platform', 'bridge'])('the %s leaves the finishes of a host that disposed them first', name => {
  const finishes = createMaterials(createState());
  const { root, dispose } = placed[name](finishes);
  const borrowed = disposals(finishes.created());
  const geometry = disposals(worn(root).geometries);
  finishes.dispose();
  expect(all(borrowed(), 1)).toBe(true);
  dispose();
  expect(all(borrowed(), 1), borrowed().join()).toBe(true);
  expect(all(geometry(), 1)).toBe(true);
});

test.each([
  ['platform', createPlatform], ['bridge', createBridge],
] as const)('the %s disposes finishes of its own', (_, create) => {
  const { group, dispose } = create();
  const { materials } = worn(group);
  const released = disposals(materials);
  dispose();
  dispose();
  expect(materials.size).toBeGreaterThan(1);
  expect(all(released(), 1), released().join()).toBe(true);
});

test.each([
  ['floor', floor, {}], ['roof', roof, {}], ['facade without a doorway', facade, { doorway: false }],
] as const)('the Bridge\'s %s makes only the finishes it wears', (_, { createModel }, options) => {
  const first = nextId();
  const model = createModel(options);
  const { materials } = worn(model.group);
  expect(nextId() - first - 1).toBe(materials.size);
  const released = disposals(materials);
  model.dispose();
  expect(all(released(), 1)).toBe(true);
});

test('the tender model releases its boat and its finishes once', () => {
  const first = nextId();
  const model = tender.createModel();
  const { geometries, materials } = worn(model.group);
  expect(nextId() - first - 1).toBe(materials.size);
  const released = disposals([...geometries, ...materials]);
  model.dispose();
  model.dispose();
  expect(all(released(), 1), released().join()).toBe(true);
});

/** Stands in for the GPU, which Node has not got: a readback arrives when the test says so. */
function gpu() {
  const arrivals: Array<{ arrive(...heights: number[]): void; fail(): void }> = [];
  const renderer = {
    compute() {},
    getArrayBufferAsync: (_: unknown, readback: ReadbackBuffer) => new Promise<void>((resolve, reject) => arrivals.push({
      arrive(...heights) {
        readback.buffer = new Float32Array(heights).buffer;
        resolve();
      },
      fail: () => reject(new Error('the buffer was destroyed')),
    })),
  };
  return { arrivals, renderer: renderer as unknown as WebGPURenderer };
}
const settled = () => new Promise(resolve => setTimeout(resolve));

test('a wave sampler reads heights until it is disposed, and frees its buffers once', async () => {
  const { arrivals, renderer } = gpu();
  const sampler = new WaveSampler(renderer, [], 1);
  const { input, output, kernel, readback } = sampler as unknown as Record<string, { value: BufferAttribute } & EventDispatcher<{ dispose: object; release: object }>>;
  const events: string[] = [];
  for (const [name, it] of [['kernel', kernel], ['input', input.value], ['output', output.value], ['readback', readback]] as const) {
    (it as typeof kernel).addEventListener('dispose', () => events.push(name));
  }
  readback.addEventListener('release', () => events.push('release'));
  sampler.update();
  arrivals[0].arrive(1, 2, 3, 0);
  await settled();
  expect([...sampler.result]).toEqual([1, 2, 3]);
  expect(events.splice(0)).toEqual(['release']);
  sampler.dispose();
  sampler.dispose();
  expect(events.sort()).toEqual(['input', 'kernel', 'output', 'readback']);
  sampler.update();
  expect(arrivals).toHaveLength(1);
});

test.each(['arrive', 'fail'] as const)('a readback under way when the sampler is disposed comes to nothing (%s)', async how => {
  const { arrivals, renderer } = gpu();
  const sampler = new WaveSampler(renderer, [], 1);
  const { readback } = sampler as unknown as { readback: ReadbackBuffer };
  let releases = 0;
  readback.addEventListener('release', () => releases++);
  sampler.update();
  sampler.dispose();
  arrivals[0][how](7, 7, 7, 0);
  await settled();
  expect([...sampler.result]).toEqual([0, 0, 0]);
  expect([releases, sampler.readbacks]).toEqual([0, 0]);
});
