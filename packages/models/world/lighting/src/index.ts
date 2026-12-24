import { BoxGeometry, type BufferGeometry, CircleGeometry, Group, type Material, Mesh, MeshStandardNodeMaterial, PointLight, SphereGeometry, Vector3 } from 'three/webgpu';
import { color as tint, uniform } from 'three/tsl';
import { Fittings, type Parts, tubeGeometry, type Vec3 } from '@oilrig/geometry';
import { createMaterials, createState, disposal, disposeTree, updateState, visualModel, type FinishState } from '@oilrig/geometry/finishes';
import type { Definition, Values } from '@oilrig/model-api';
import { definition, type Fixture } from './definition.ts';

export { definition };

const lamps = {
  'bollard-lamp':      { color: 0xffcf96, intensity: 5, distance: 5, y: 0.75 },
  'helipad-edge-light': { color: 0x30ff60, intensity: 6, distance: 8, y: 0.3 },
  floodlight:          { color: 0xfff8ee, intensity: 60, distance: 26, y: 0.6 },
  downlight:           { color: 0xffd2a0, intensity: 14, distance: 7.5, y: 0 },
  'bulkhead-lamp':     { color: 0xffedd0, intensity: 14, distance: 10, y: 0 },
  'obstruction-light': { color: 0xff2010, intensity: 4, distance: 6, y: 0 },
};

type Level = FinishState['time'];

/** How often an obstruction light flashes (Hz), unless told otherwise. */
const BLINK_HZ = 0.5;
/** Whether an obstruction light is lit. At 0 Hz it burns steadily. */
const flashing = (seconds: number, hz: number) => !hz || Math.sin(seconds * 2 * Math.PI * hz) > 0.2;

/** A lens that glows `strength` times brighter than white at full level. */
function lens(base: number, roughness: number, metalness: number, glow: number, strength: number, level: Level) {
  const m = new MeshStandardNodeMaterial({ color: base, roughness, metalness });
  m.emissiveNode = tint(glow).mul(level.mul(strength));
  return m;
}
const lenses = {
  white: (level: Level) => lens(0x2a2a2a, 0.5, 0.3, 0xffd7a3, 18, level),
  green: (level: Level) => lens(0x111111, 0.4, 0, 0x2bff5c, 14, level),
  red: (level: Level) => lens(0x111111, 0.4, 0, 0xff2a14, 30, level),
};
const lensOf = (kind: Fixture) => kind === 'helipad-edge-light' ? 'green' : kind === 'obstruction-light' ? 'red' : 'white';

/** How bright a fixture is, from 0 by day to 1 at night. Pilots see the helipad's edge and the beacons by day too. */
function brightness(kind: Fixture, night: number, flash: boolean) {
  if (kind === 'helipad-edge-light') return 0.15 + 0.85 * night;
  if (kind === 'obstruction-light') return (0.25 + 0.75 * night) * (flash ? 1 : 0.05);
  return night;
}

interface Finishes {
  mullion: Material;
  steelGray: Material;
}
/** What holds the lens. A flood's head is part of the lens, because it turns. */
const body: Partial<Record<Fixture, (parts: Parts, finishes: Finishes, at: Vec3) => void>> = {
  'bollard-lamp'(parts, { mullion }, [x, y, z]) {
    parts.add(mullion, tubeGeometry([x, y, z], [x, y + 0.7, z], 0.07, 12), tubeGeometry([x, y + 0.72, z], [x, y + 0.76, z], 0.09, 12));
  },
  floodlight(parts, { steelGray }, [x, y, z]) {
    parts.add(steelGray, tubeGeometry([x, y, z], [x, y + 0.55, z], 0.04, 8));
  },
};
/** Each lens around its own middle, which stands `lensHeight` above the foot of its fixture. */
const lensGeometry: Record<Fixture, () => BufferGeometry> = {
  'bollard-lamp': () => tubeGeometry([0, -0.05, 0], [0, 0.05, 0], 0.075, 12),
  'helipad-edge-light': () => new SphereGeometry(0.08, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2),
  floodlight: () => new BoxGeometry(0.34, 0.26, 0.14),
  downlight: () => new CircleGeometry(0.09, 16).rotateX(Math.PI / 2),
  'bulkhead-lamp': () => new BoxGeometry(0.28, 0.1, 0.16),
  'obstruction-light': () => new SphereGeometry(0.12, 12, 8),
};
const lensHeight: Record<Fixture, number> = {
  'bollard-lamp': 0.67, 'helipad-edge-light': 0, floodlight: 0.65, downlight: -0.001, 'bulkhead-lamp': 0, 'obstruction-light': 0,
};

export function createFixture(def: Definition, options: Values) {
  return visualModel(def, options, ['fixture'], values => {
    const kind = (def.id === 'lighting' ? values.fixture : def.id) as Fixture;
    const state = createState();
    const level = uniform(0);
    const parts = new Fittings();
    body[kind]?.(parts, createMaterials(state), [0, 0, 0]);
    const group = parts.build(kind);
    const { color, intensity, distance, y } = lamps[kind];
    const light = new PointLight(color, 0, distance, 2);
    light.position.y = y;
    const bulb = new Mesh(lensGeometry[kind](), lenses[lensOf(kind)](level));
    bulb.position.y = lensHeight[kind];
    bulb.castShadow = bulb.receiveShadow = true;
    group.add(light, bulb);
    const flood = kind === 'floodlight';
    if (flood || kind === 'downlight') Object.assign(light.userData, { aim: new Vector3(0, -1, 0), cone: 0.62 });
    if (kind === 'bulkhead-lamp') Object.assign(light.userData, { aim: new Vector3(0, -1, 0), cone: 0.05 });
    return {
      group,
      update(dt: number, v: Values) {
        updateState(state, dt, v);
        const flash = flashing(state.time.value, Number(v.blinkRate));
        // Clustered lighting reads a world-space beam even when the host rotates the fixture.
        if (flood) {
          bulb.rotation.set(Number(v.depression) * Math.PI / 180, Number(v.heading) * Math.PI / 180, 0, 'YXZ');
          bulb.getWorldDirection(light.userData.aim);
        } else if (light.userData.aim) {
          group.updateWorldMatrix(true, false);
          light.userData.aim.set(0, -1, 0).transformDirection(group.matrixWorld);
        }
        level.value = brightness(kind, state.nightLights.value, flash) * Number(v.brightness);
        light.intensity = v.spill ? intensity * level.value : 0;
      },
      dispose: () => disposeTree(group),
    };
  });
}

/** A light in the host's scene. An aimed one reaches only a cone around `aim`, whose half angle has cosine `cone`. */
export interface Lamp {
  fixture: Fixture;
  position: Vec3;
  color: number;
  intensity: number;
  distance: number;
  aim?: Vec3;
  cone?: number;
}

export interface LightingInputs {
  lamps?: readonly Lamp[];
  /** The fixtures to draw. Many have no lamp of their own: a glowing lens is enough. `rotationY` turns a flood's head. */
  fixtures?: ReadonlyArray<{ fixture: Fixture; position: Vec3; rotationY?: number }>;
  finishes: Finishes & { lamp: Material };
  /** How often the obstruction lights flash (Hz). */
  blinkRate?: number;
  /** The collector for each kind of fixture. Without it they are in `group`, one mesh per finish. */
  into?: (fixture: Fixture) => Fittings;
}

/** Lenses set in or on the building. They are too small and too bright to show a shadow. */
const flush = new Set<Fixture>(['downlight', 'bulkhead-lamp', 'obstruction-light']);

/** A host's lights and their fixtures, in its world's frame. */
export function createLighting({ lamps: placed = [], fixtures = [], finishes, blinkRate = BLINK_HZ, into }: LightingInputs) {
  const blink = uniform(0);
  const edge = uniform(0);
  /** The colored lenses, made for the fixtures that have them. */
  const own = new Map<'green' | 'red', Material>();
  function glass(fixture: Fixture) {
    const color = lensOf(fixture);
    if (color === 'white') return finishes.lamp;
    let made = own.get(color);
    if (!made) own.set(color, made = lenses[color](color === 'green' ? edge : blink));
    return made;
  }
  const local = new Fittings();
  for (const { fixture, position, rotationY = 0 } of fixtures) {
    const [x, y, z] = position;
    const parts = into?.(fixture) ?? local;
    body[fixture]?.(parts, finishes, position);
    (flush.has(fixture) ? parts.shadowless : parts)
      .add(glass(fixture), lensGeometry[fixture]().rotateY(rotationY).translate(x, y + lensHeight[fixture], z));
  }
  const group = local.build('lights');
  const lights = placed.map(({ fixture, position, color, intensity, distance, aim, cone }) => {
    const light = new PointLight(color, 0, distance, 2);
    light.position.set(...position);
    if (aim && cone !== undefined) Object.assign(light.userData, { aim: new Vector3(...aim), cone });
    group.add(light);
    return { fixture, intensity, light };
  });
  return {
    group,
    update(seconds: number, night: number) {
      const flash = flashing(seconds, blinkRate);
      blink.value = brightness('obstruction-light', night, flash);
      edge.value = brightness('helipad-edge-light', night, flash);
      // Intensity only, never visibility: the light set is part of every lit material's
      // shader key, so hiding a light rebuilds the scene's shaders (multi-second freezes).
      for (const { fixture, intensity, light } of lights) light.intensity = intensity * brightness(fixture, night, flash);
    },
    /** A host takes what it collected out of its scene first: the colored lenses go with the lights. */
    dispose: disposal(group, [...own.values()]),
  };
}

export function createModel(options: Values = {}) {
  return createFixture(definition, options);
}
