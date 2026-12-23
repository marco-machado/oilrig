import { BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshStandardNodeMaterial } from 'three/webgpu';
import { attribute, color, float, mix, positionLocal, sin, smoothstep, uv, vec3 } from 'three/tsl';
import { Fittings } from '@oilrig/geometry';
import { createMaterials, createState, disposeTree, updateState, visualModel, type FinishState } from '@oilrig/geometry/finishes';
import type { Definition, Values } from '@oilrig/model-api';
import { definition } from './definition.ts';

export { definition };

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function grassMaterial(U: FinishState) {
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

function grassBed(sx: number, sz: number, density: number, seed: number): BufferGeometry {
  const count = Math.round(sx * sz * density);
  const rand = mulberry32(seed);
  const verts = 5;
  const pos = new Float32Array(count * verts * 3);
  const nor = new Float32Array(count * verts * 3);
  const uvs = new Float32Array(count * verts * 2);
  const sway = new Float32Array(count * verts * 2);
  const tint = new Float32Array(count * verts);
  const idx: number[] = [];
  for (let i = 0; i < count; i++) {
    const bx = (rand() - 0.5) * sx;
    const bz = (rand() - 0.5) * sz;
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
    const shape: Array<[number, number]> = [
      [-w, 0],
      [w, 0],
      [-w * 0.6, 0.5],
      [w * 0.6, 0.5],
      [0, 1],
    ];
    shape.forEach(([s, f], k) => {
      const o = (i * verts + k) * 3;
      const bend = lean * f * f * h;
      pos[o] = bx + px * s + lx * bend;
      pos[o + 1] = f * h;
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
    });
    const b = i * verts;
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  g.setAttribute('uv', new BufferAttribute(uvs, 2));
  g.setAttribute('aSway', new BufferAttribute(sway, 2));
  g.setAttribute('aTint', new BufferAttribute(tint, 1));
  g.setIndex(idx);
  return g;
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
    const soilY = box ? h - 0.04 : 0;
    const inset = box ? 0.06 : 0;
    const bedW = w - 2 * inset;
    const bedD = d - 2 * inset;
    if (box) {
      const { corten, soil } = createMaterials(state);
      // Leave the top open so the inset soil bed is visible at the roots.
      const walls = new Fittings();
      for (const side of [-1, 1]) {
        walls.add(corten, new BoxGeometry(w, h, inset).translate(0, h / 2, side * (d - inset) / 2));
        walls.add(corten, new BoxGeometry(inset, h, bedD).translate(side * (w - inset) / 2, h / 2, 0));
      }
      walls.add(corten, new BoxGeometry(bedW, 0.04, bedD).translate(0, 0.02, 0));
      walls.add(soil, new BoxGeometry(bedW, 0.04, bedD).translate(0, soilY - 0.02, 0));
      group.add(walls.build('planter'));
    }
    if (def.id !== 'planter') {
      const blades = new Mesh(grassBed(bedW, bedD, Number(values.density), Number(values.seed)), grassMaterial(state));
      blades.name = 'grass';
      blades.position.y = soilY;
      blades.receiveShadow = true;
      group.add(blades);
    }
    return {
      group,
      update: (dt: number, v: Values) => updateState(state, dt, v),
      dispose: () => disposeTree(group),
    };
  });
}

export function createModel(options: Values = {}) {
  return createPlanting(definition, options);
}
