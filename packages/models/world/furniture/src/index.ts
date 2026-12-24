import {
  AdditiveBlending, BoxGeometry, BufferAttribute, type BufferGeometry, Color, CylinderGeometry, DoubleSide, Group,
  type Material, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, PlaneGeometry, PointLight,
} from 'three/webgpu';
import { abs, color, float, mx_noise_float, positionLocal, sin, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Fittings, mergeAll, type Parts, type Vec3 } from '@oilrig/geometry';
import { createMaterials, createState, disposal, disposeTree, updateState, visualModel, type FinishState } from '@oilrig/geometry/finishes';
import type { Definition, Values } from '@oilrig/model-api';
import { definition } from './definition.ts';

export { definition };

/** The finishes a host can lend. */
export interface FurnitureFinishes {
  teak: Material;
  fabric: Material;
  stone: Material;
  mullion: Material;
}

// Floor at y=0. The front of a sofa faces local +Z.
function drawSofa(parts: Parts, materials: FurnitureFinishes, w: number, d: number, tint: Color) {
  function box(min: Vec3, max: Vec3) {
    const g = new BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    g.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    parts.add(materials.teak, g);
  }
  function cushion(min: Vec3, max: Vec3, radius: number, tilt = 0) {
    const g = new RoundedBoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2], 3, radius);
    g.rotateX(tilt);
    g.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) tint.toArray(colors, 3 * i);
    g.setAttribute('color', new BufferAttribute(colors, 3));
    parts.add(materials.fabric, g);
  }
  const hw = w / 2;
  const hd = d / 2;
  // Teak frame: rails, legs and slatted arms.
  box([-hw, 0.08, -hd], [hw, 0.2, hd]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box([sx * hw - (sx > 0 ? 0.07 : 0), 0, sz * hd - (sz > 0 ? 0.07 : 0)], [sx * hw + (sx < 0 ? 0.07 : 0), 0.08, sz * hd + (sz < 0 ? 0.07 : 0)]);
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -hw : hw - 0.1;
    for (let k = 0; k < 4; k++) box([x0, 0.2 + k * 0.1, -hd], [x0 + 0.1, 0.26 + k * 0.1, hd]);
  }
  box([-hw, 0.2, -hd], [hw, 0.62, -hd + 0.06]);
  const n = Math.max(2, Math.round((w - 0.2) / 0.85));
  const cw = (w - 0.2) / n;
  for (let i = 0; i < n; i++) {
    const x0 = -hw + 0.1 + i * cw;
    cushion([x0 + 0.01, 0.2, -hd + 0.06], [x0 + cw - 0.01, 0.38, hd - 0.02], 0.05);
    cushion([x0 + 0.02, 0.36, -hd + 0.06], [x0 + cw - 0.02, 0.76, -hd + 0.24], 0.07, -0.15);
  }
}

function sofa(materials: FurnitureFinishes, w: number, d: number, tint: Color) {
  const parts = new Fittings();
  drawSofa(parts, materials, w, d, tint);
  return parts.build('sofa');
}

type FireState = Record<'time' | 'power', FinishState['time']>;

function emberMaterial(U: FireState) {
  const m = new MeshStandardNodeMaterial({ color: 0x1a1512, roughness: 0.9 });
  const n = mx_noise_float(vec3(positionLocal.x.mul(9), positionLocal.z.mul(9), U.time.mul(0.6))).mul(0.5).add(0.5);
  m.emissiveNode = color(0xff5a14).mul(smoothstep(0.45, 0.9, n)).mul(3).mul(U.power);
  return m;
}

/** Flames: crossed quads with a scrolling noise mask. They only add light, so their order does not matter and one draw holds them all. */
function flames(U: FireState) {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, blending: AdditiveBlending });
  m.fog = false;
  const q = uv();
  const rise = q.y;
  const n = mx_noise_float(vec3(q.x.mul(4), q.y.mul(3).sub(U.time.mul(2.2)), U.time.mul(0.4))).mul(0.5).add(0.5);
  const sway = sin(U.time.mul(3).add(q.y.mul(4))).mul(0.06).mul(rise);
  const body = smoothstep(0.5, 0.05, abs(q.x.sub(0.5).add(sway)).mul(float(1.6).add(rise.mul(1.8))));
  const shape = body.mul(smoothstep(1, 0.25, rise)).mul(smoothstep(0.0, 0.08, rise));
  const intensity = shape.mul(n.mul(1.4)).mul(smoothstep(0.15, 0.6, shape.add(n.mul(0.3))));
  m.colorNode = color(0xff8a2a).mul(intensity.mul(2.4)).add(color(0xffd27a).mul(intensity.mul(intensity).mul(2)));
  m.opacityNode = intensity.mul(U.power);
  const sheets = [0, 1, 2].map(k => new PlaneGeometry(0.75, 0.75).translate(0, 0.375, 0).rotateY((k / 3) * Math.PI));
  const mesh = new Mesh(mergeAll(sheets), m);
  mesh.name = 'flames';
  mesh.renderOrder = 20;
  return mesh;
}

/** The bowl and its rim, from the floor up. */
function drawFirepit(parts: Parts, materials: FurnitureFinishes, radius: number, height: number) {
  parts.add(materials.stone, new CylinderGeometry(radius, radius - 0.04, height - 0.06, 40).translate(0, (height - 0.06) / 2, 0));
  parts.add(materials.mullion, new CylinderGeometry(radius, radius, 0.06, 40).translate(0, height - 0.03, 0));
}

const emberGeometry = (radius: number, height: number) =>
  new CylinderGeometry(radius - 0.14, radius - 0.14, 0.064, 32).translate(0, height - 0.028, 0);

/** The flames and the light they give, around the middle of the rim's opening. */
function fire(state: FireState, radius: number) {
  const group = new Group();
  const sheets = flames(state);
  sheets.position.y = -0.02;
  sheets.scale.setScalar((radius - 0.14) / 0.51);
  const light = new PointLight(0xff8a3c, 0, 9, 2);
  light.position.y = 0.5;
  group.add(sheets, light);
  return { group, sheets, light };
}

const flicker = (time: number) => 0.75 + 0.25 * Math.sin(time * 13.7) * Math.sin(time * 7.3 + 1) + 0.1 * Math.sin(time * 31);
const fireIntensity = (time: number, night: number) => (2 + 18 * night) * flicker(time);

export function createFurniture(def: Definition, options: Values) {
  const structural = ['width', 'depth', 'upholstery', 'diameter', 'height'];
  return visualModel(def, options, structural, values => {
    const state = { ...createState(), power: uniform(1) };
    const group = new Group();
    const materials = createMaterials(state);
    if (def.id === 'sofa' || def.id === 'furniture') {
      const w = Number(values.width), d = Number(values.depth);
      const tint = new Color(String(values.upholstery));
      const main = sofa(materials, w, d, tint);
      group.add(main);
      if (def.id === 'furniture') {
        const sideWidth = Math.max(1.2, w - 0.4);
        const distance = Math.max(w / 2 + d / 2 + 0.1, Number(values.diameter) / 2 + d / 2 + 1.15);
        main.position.z = distance;
        main.rotation.y = Math.PI;
        for (const side of [-1, 1]) {
          const seat = sofa(materials, sideWidth, d, tint);
          seat.position.x = side * distance;
          seat.rotation.y = -side * Math.PI / 2;
          group.add(seat);
        }
      }
    }
    let light: PointLight | undefined;
    if (def.id !== 'sofa') {
      const housing = def.id !== 'fire';
      const radius = Number(values.diameter) / 2;
      const height = housing ? Number(values.height) : 0.06;
      const parts = new Fittings();
      if (housing) drawFirepit(parts, materials, radius, height);
      const pit = parts.build(housing ? 'firepit' : 'fire');
      const embers = new Mesh(emberGeometry(radius, height), emberMaterial(state));
      embers.name = 'embers';
      const burning = fire(state, radius);
      burning.group.position.y = height;
      light = burning.light;
      pit.add(embers, burning.group);
      group.add(pit);
    }
    return {
      group,
      update(dt: number, v: Values) {
        updateState(state, dt, v);
        if (!light) return;
        state.power.value = Number(v.intensity);
        light.intensity = fireIntensity(state.time.value, state.nightLights.value) * state.power.value;
      },
      dispose: () => disposeTree(group),
    };
  });
}

interface Placed { position: Vec3; rotationY: number }
export type LoungePiece = Placed & (
  | { kind: 'outdoor-sofa'; width: number; depth: number }
  | { kind: 'firepit'; radius: number; height: number }
);

export interface LoungeInputs {
  pieces: readonly LoungePiece[];
  finishes: FurnitureFinishes;
  upholstery: Color;
  /** The clock the flames run on. */
  time: FinishState['time'];
  /** Collects the frames, the cushions and the firepits' bowls. Without it they are in `group`, one mesh per finish. */
  into?: Fittings;
}

/** A host's sofas and firepits, in its world's frame. */
export function createLounge({ pieces, finishes, upholstery, time, into }: LoungeInputs) {
  const state = { time, power: uniform(1) };
  const own = new Fittings();
  const embers: BufferGeometry[] = [];
  const fires: Array<ReturnType<typeof fire>> = [];
  for (const piece of pieces) {
    const [x, y, z] = piece.position;
    const place = new Matrix4().makeRotationY(piece.rotationY).setPosition(x, y, z);
    const parts = (into ?? own).at(place);
    if (piece.kind === 'outdoor-sofa') {
      drawSofa(parts, finishes, piece.width, piece.depth, upholstery);
      continue;
    }
    const { radius, height } = piece;
    drawFirepit(parts, finishes, radius, height);
    embers.push(emberGeometry(radius, height).applyMatrix4(place));
    const burning = fire(state, radius);
    burning.group.position.set(x, y + height, z);
    fires.push(burning);
  }
  const group = own.build('lounge');
  const made: Material[] = fires.map(f => f.sheets.material);
  for (const burning of fires) group.add(burning.group);
  if (embers.length) {
    const glowing = emberMaterial(state);
    made.push(glowing);
    const bed = new Mesh(mergeAll(embers), glowing);
    bed.name = 'embers';
    bed.castShadow = bed.receiveShadow = true;
    group.add(bed);
  }
  return {
    group,
    flames: fires.map(f => f.sheets),
    update(seconds: number, night: number) {
      for (const { light } of fires) light.intensity = fireIntensity(seconds, night);
    },
    dispose: disposal(group, made),
  };
}

export function createModel(options: Values = {}) {
  return createFurniture(definition, options);
}
