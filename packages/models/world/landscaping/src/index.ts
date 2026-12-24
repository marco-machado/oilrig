import { BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, Group, type Material, Mesh, MeshStandardNodeMaterial } from 'three/webgpu';
import { attribute, color, float, mix, positionLocal, sin, smoothstep, uv, vec3 } from 'three/tsl';
import { Fittings, type Vec3 } from '@oilrig/geometry';
import { createMaterials, createState, disposal, disposeTree, updateState, visualModel, type FinishState } from '@oilrig/geometry/finishes';
import type { Definition, Values } from '@oilrig/model-api';
import { definition } from './definition.ts';

export { definition };

/** Thickness of the soil drawn in a planter, and how far its top is below the rim (m). */
const SOIL = 0.04;
/** Thickness of a planter's walls and of its floor (m). */
const WALL = 0.06;
const FLOOR = 0.04;

/** Soil planted with grass. Blades stand on `position`, the middle of its surface, and `seed` fixes where. */
export interface GrassBed {
  position: Vec3;
  width: number;
  depth: number;
  seed: number;
}

/** What moves and wets the blades. */
export type Weather = Pick<FinishState, 'time' | 'wetness' | 'windDir' | 'windSpeed'>;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function grassMaterial(U: Weather) {
  const m = new MeshStandardNodeMaterial();
  m.side = DoubleSide;
  const sway = attribute('aSway', 'vec2') as any; // (height factor², phase)
  const tint = attribute('aTint', 'float') as any;
  const gust = sin(U.time.mul(0.7).add(sway.y.mul(0.3))).mul(0.5).add(0.5);
  const strength = U.windSpeed.mul(0.018).add(0.02);
  const wave = sin(U.time.mul(2.4).add(sway.y)).mul(0.35).add(0.65).add(gust.mul(0.4));
  const off = vec3(U.windDir.x, 0, U.windDir.y).mul(sway.x.mul(strength).mul(wave));
  m.positionNode = positionLocal.add(off).sub(vec3(0, sway.x.mul(strength).mul(0.35), 0));
  const h = uv().y;
  const base = mix(color(0x3b4a1c), color(0x6f7a2e), tint);
  const tip = mix(color(0xc9b76a), color(0xa8b55a), tint);
  m.colorNode = mix(base, tip, smoothstep(0.1, 1.0, h)).mul(float(1).sub(U.wetness.mul(0.25)));
  m.roughnessNode = float(0.75).sub(U.wetness.mul(0.35));
  m.metalnessNode = float(0);
  return m;
}

/** Every bed's blades in one geometry, `density` to the square meter. */
function grassGeometry(beds: readonly GrassBed[], density: number): BufferGeometry {
  const counts = beds.map(({ width, depth }) => Math.round(width * depth * density));
  const count = counts.reduce((sum, n) => sum + n, 0);
  const verts = 5;
  const pos = new Float32Array(count * verts * 3);
  const nor = new Float32Array(count * verts * 3);
  const uvs = new Float32Array(count * verts * 2);
  const sway = new Float32Array(count * verts * 2);
  const tint = new Float32Array(count * verts);
  const idx = new (count * verts > 65535 ? Uint32Array : Uint16Array)(count * 9);
  let i = 0;
  beds.forEach(({ position: [x, y, z], width, depth, seed }, bed) => {
    const rand = mulberry32(seed);
    for (const end = i + counts[bed]; i < end; i++) {
      const bx = x + (rand() - 0.5) * width;
      const bz = z + (rand() - 0.5) * depth;
      const h = 0.35 + rand() * 0.45;
      const w = 0.008 + rand() * 0.008;
      const yaw = rand() * Math.PI * 2;
      const lean = rand() * 0.35;
      const lx = Math.cos(yaw);
      const lz = Math.sin(yaw);
      const px = -lz;
      const pz = lx;
      const phase = rand() * Math.PI * 2;
      const t = rand();
      for (let k = 0; k < verts; k++) {
        // Two pairs of edge points and the tip: s across the blade, f up it.
        const f = k < 2 ? 0 : k < 4 ? 0.5 : 1;
        const s = k === 4 ? 0 : (k % 2 ? w : -w) * (k < 2 ? 1 : 0.6);
        const o = (i * verts + k) * 3;
        const bend = lean * f * f * h;
        pos[o] = bx + px * s + lx * bend;
        pos[o + 1] = y + f * h;
        pos[o + 2] = bz + pz * s + lz * bend;
        nor[o] = lx * 0.5;
        nor[o + 1] = 0.85;
        nor[o + 2] = lz * 0.5;
        const u = (i * verts + k) * 2;
        uvs[u] = s > 0 ? 1 : 0;
        uvs[u + 1] = f;
        sway[u] = f * f * h;
        sway[u + 1] = phase;
        tint[i * verts + k] = t;
      }
      const b = i * verts;
      idx.set([b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4], i * 9);
    }
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  g.setAttribute('uv', new BufferAttribute(uvs, 2));
  g.setAttribute('aSway', new BufferAttribute(sway, 2));
  g.setAttribute('aTint', new BufferAttribute(tint, 1));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

interface Planter { center: Vec3; size: Vec3 }

/**
 * A planter's steel box, solid to the rim or open around its soil, and the bed of soil. In a solid
 * box the bed is out of sight and still belongs there: a shadow map holds back faces, and the
 * box's own are so near the deck at its foot that the shadow's bias would leave a lit strip. The
 * bed's are not.
 */
function planter({ center: [x, y, z], size: [w, h, d] }: Planter, open = false) {
  const bedW = w - 2 * WALL;
  const bedD = d - 2 * WALL;
  const block = (sx: number, sy: number, sz: number, dx = 0, dy = 0, dz = 0) => new BoxGeometry(sx, sy, sz).translate(x + dx, y + dy, z + dz);
  return {
    box: open
      ? [
        ...[-1, 1].flatMap((side) => [
          block(w, h, WALL, 0, 0, side * (d - WALL) / 2),
          block(WALL, h, bedD, side * (w - WALL) / 2),
        ]),
        block(bedW, FLOOR, bedD, 0, (FLOOR - h) / 2),
      ]
      : [block(w, h, d)],
    bed: block(bedW, SOIL, bedD, 0, h / 2 - 1.5 * SOIL),
  };
}

function grass(beds: readonly GrassBed[], density: number, weather: Weather) {
  const blades = new Mesh(grassGeometry(beds, density), grassMaterial(weather));
  blades.name = 'grass';
  blades.receiveShadow = true;
  return blades;
}

export function createPlanting(def: Definition, options: Values) {
  return visualModel(def, options, ['width', 'depth', 'height', 'seed', 'density'], values => {
    const group = new Group();
    group.name = def.id;
    const state = createState();
    const w = Number(values.width);
    const d = Number(values.depth);
    const h = Number(values.height);
    const box = def.id !== 'grass';
    const soilY = box ? h - SOIL : 0;
    const inset = box ? WALL : 0;
    const bedW = w - 2 * inset;
    const bedD = d - 2 * inset;
    if (box) {
      const { corten, soil } = createMaterials(state);
      // Leave the top open so the inset soil bed is visible at the roots.
      const { box: walls, bed } = planter({ center: [0, h / 2, 0], size: [w, h, d] }, true);
      const parts = new Fittings();
      parts.add(corten, ...walls);
      parts.add(soil, bed);
      group.add(parts.build('planter'));
    }
    if (def.id !== 'planter') {
      const blades = grass([{ position: [0, 0, 0], width: bedW, depth: bedD, seed: Number(values.seed) }], Number(values.density), state);
      blades.position.y = soilY;
      group.add(blades);
    }
    return {
      group,
      update: (dt: number, v: Values) => updateState(state, dt, v),
      dispose: () => disposeTree(group),
    };
  });
}

export interface LandscapingInputs {
  /** The planter boxes, solid up to the rim. */
  planters: readonly Planter[];
  beds: readonly GrassBed[];
  /** Blades to the square meter. 0 leaves the grass out. */
  density: number;
  corten: Material;
  weather: Weather;
  /** Collects the planters. Without it they are in `group`. */
  into?: Fittings;
}

/** A host's planters and grass, in its world's frame: one mesh for all the boxes and one for all the blades. */
export function createLandscaping({ planters, beds, density, corten, weather, into }: LandscapingInputs) {
  const own = new Fittings();
  // The beds cannot be seen in there. They take the box's finish to stay in one mesh.
  const drawn = planters.map((def) => planter(def));
  (into ?? own).add(corten, ...drawn.flatMap(({ box }) => box), ...drawn.map(({ bed }) => bed));
  const group = own.build('landscaping');
  const blades = beds.length && density > 0 ? [grass(beds, density, weather)] : [];
  for (const mesh of blades) group.add(mesh);
  return { group, dispose: disposal(group, blades.map(({ material }) => material)) };
}

export function createModel(options: Values = {}) {
  return createPlanting(definition, options);
}
