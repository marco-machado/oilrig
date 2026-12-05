import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LatheGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  LOD,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type PerspectiveCamera,
  PointLight,
  Quaternion,
  RepeatWrapping,
  RGBAFormat,
  Shape,
  Sphere,
  SphereGeometry,
  SRGBColorSpace,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraPosition,
  color,
  cross,
  float,
  fract,
  frontFacing,
  max,
  min,
  mix,
  mx_noise_float,
  normalize,
  output,
  positionLocal,
  positionWorld,
  rand,
  screenCoordinate,
  select,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  type AutopilotStage,
  DIMS,
  DroneAutopilot,
  DroneFlight,
  type DronePose,
  type DronePoseMsg,
  type DroneState,
  PLAYER,
  type Vec3,
  altitudeOf,
  droneClearPath,
  dronePose,
  lerpAngle,
  padOccupied,
} from '@oilrig/shared';
import { INDOORS, type LoopVoice, SPEED_OF_SOUND, type SoundEngine, setTarget } from '../env/audio.ts';
import { type Game, LOCAL_ID } from '../game/game.ts';
import type { Controls } from '../player/controls.ts';
import type { AimedLight } from '../render/stableClusteredLighting.ts';
import { U } from '../state.ts';
import { el, keys, reveal, setText } from '../ui/components/index.ts';
import { tubeGeometry } from './structure.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

// The platform's passenger drone: a four-seat electric air taxi. A lofted pearl-white
// fuselage with a flat floor and a graphite belly, a wrap-around canopy from the nose over
// the front seats, four swept carbon arms carrying airfoil-section ducts with three-blade
// rotors, skids, a four-seat pearl cabin with a curved flight display, navigation
// lights, a beacon, a strobe and a landing light. Built in its body frame (x right, y up from
// the skids, nose towards -z) and driven by a DronePose. It also owns the rotor wash:
// uniforms the ocean reads (flattening under it) and a spray of particles over whatever deck
// it hovers above.
//
// Everything about the drone that only the drone needs is in this file: the airframe and the
// cabin, the model that draws a pose, the poses a pilot streams, this player's seat (boarding,
// flying, climbing out), its sound and the flight overlay. What others share stays with them:
// the schedule, flight model and autopilot (shared sim/drone.ts), the dimensions (DIMS.DRONE),
// the view from behind (game/chaseCamera.ts), the sea and the rain that make way for it.

// ================================================================ airframe

const D = DIMS.DRONE;
const B = D.body;

/** Where the glass is, in the body frame (heights above the skids, stations along z). */
const GLASS = {
  /** Window sill and dash line: glass above it. */
  sill: 1.46,
  /** Top of the side windows, where the solid roof begins. */
  doorTop: 2.14,
  /** The glass roof over the front seats ends here; solid roof behind. */
  roofBar: -0.42,
  /** The windscreen meets the side glass. */
  aPillar: -1.05,
  /** Between the front and rear doors. */
  bPillar: 0.48,
  /** Back edge of the side glass. */
  cPillar: 1.78,
  /** How low the windscreen glass dips at the nose cap, for the view down over the nose. */
  noseSill: 1.14,
} as const;

/** Height of the glass's lower edge at station z: the sill along the cabin, dipping ahead of the A-pillars. */
function sillAt(z: number) {
  if (z >= GLASS.aPillar) return GLASS.sill;
  return lerp(GLASS.sill, GLASS.noseSill, smooth01((GLASS.aPillar - z) / (GLASS.aPillar - B.nose)));
}
/** Vertical position of the widest line of the fuselage, as a fraction of its height. */
const SHOULDER = 0.45;
const N_TOP = 2.4;
const N_BOT = 3.3;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth01 = (v: number) => {
  const u = clamp01(v);
  return u * u * (3 - 2 * u);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

interface Section {
  /** Half-width at the shoulder line. */
  w: number;
  top: number;
  bottom: number;
  /** Height of the shoulder line. */
  yc: number;
  /** How close to a tip this station is (0 in the cabin, 1 at the nose or tail), where the section rounds off. */
  tip: number;
}

/** The fuselage's cross-section at station z: a plateau through the cabin, elliptical tips. */
export function section(z: number): Section {
  const u = clamp01((z - B.nose) / (B.tail - B.nose));
  // Plan view: full width from the A-pillars back past the rear seats, a blunt nose, a longer tail.
  const uw = 0.47;
  let w: number;
  if (u < uw - 0.1) {
    const t = (uw - 0.1 - u) / (uw - 0.1);
    w = B.halfWidth * Math.sqrt(Math.max(0, 1 - Math.pow(t, 2.3)));
  } else if (u > uw + 0.1) {
    const t = (u - uw - 0.1) / (1 - uw - 0.1);
    w = B.halfWidth * Math.pow(Math.max(0, 1 - Math.pow(t, 1.75)), 0.6);
  } else w = B.halfWidth;
  // Round both halves of the nose into the low windshield sill. A higher tip
  // puts the sill below the keel, wrapping the glass under the fuselage.
  const tipY = lerp(1.36, 1.5, u) - (1.36 - GLASS.noseSill) * (1 - smooth01(u / 0.22));
  const tt = Math.max(0, (Math.abs(u - 0.5) - 0.13) / (0.5 - 0.13));
  const top = tipY + (B.roof - tipY) * Math.sqrt(Math.max(0, 1 - tt * tt));
  const noseT = Math.max(0, 1 - u / 0.31);
  const tailT = Math.max(0, (u - 0.73) / 0.27);
  const bottom = B.belly + (GLASS.noseSill - B.belly) * (1 - Math.sqrt(1 - noseT * noseT))
    + (tipY - B.belly) * tailT ** 2.2;
  const yc = bottom + (top - bottom) * SHOULDER;
  const tip = smooth01((0.5 - w) / 0.42);
  return { w: u === 0 ? 0 : Math.max(w, 0.004), top, bottom, yc, tip };
}

/** Superellipse exponent at angle φ (−π/2 belly … π/2 roof) for a section. */
function exponentAt(s: Section, phi: number) {
  const nt = lerp(N_TOP, 2, s.tip);
  const nb = lerp(N_BOT, 2, s.tip);
  return lerp(nb, nt, smooth01((phi + 0.45) / 0.9));
}

/** A point on the shell: φ runs from −π/2 (belly) through 0 (right shoulder) to π/2 (roof) and on round. */
function shellPoint(s: Section, phi: number): [number, number] {
  const c = Math.cos(phi);
  const sn = Math.sin(phi);
  const n = exponentAt(s, Math.atan2(sn, Math.abs(c)));
  const h = sn >= 0 ? s.top - s.yc : s.yc - s.bottom;
  const x = s.w * Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
  const y = s.yc + h * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n);
  return [x, y];
}

/** Half-width of the inside of the shell at height y and station z (0 outside it). */
function halfWidthAt(y: number, z: number) {
  const s = section(z);
  const up = y >= s.yc;
  const h = up ? s.top - s.yc : s.yc - s.bottom;
  const t = Math.abs(y - s.yc) / Math.max(h, 1e-6);
  if (t >= 1) return 0;
  const n = exponentAt(s, up ? Math.PI / 2 : -Math.PI / 2);
  return s.w * Math.pow(1 - Math.pow(t, n), 1 / n);
}

/** Height of the roof at (x, z). */
function roofAt(x: number, z: number) {
  const s = section(z);
  if (!s.w) return s.top;
  const n = exponentAt(s, Math.PI / 2);
  const t = Math.min(1, Math.abs(x) / s.w);
  return s.yc + (s.top - s.yc) * Math.pow(1 - Math.pow(t, n), 1 / n);
}

/** Measurements of the live loft, shared with cabin fittings in body coordinates. */
export const droneCabinEnvelope = {
  halfWidthAt, roofAt, sillAt, glass: GLASS,
  archPoint(z: number, t: number): [number, number] {
    const lower = phiAtHeight(z, sillAt(z));
    return shellPoint(section(z), lerp(lower, Math.PI - lower, t));
  },
};

/** Ring layout: vertices per segment from the belly up the right side, over the roof, and down the left. */
const RING = { belly: 22, window: 14, roof: 30 } as const;
const RING_N = RING.belly * 2 + RING.window * 2 + RING.roof;

/**
 * The lofted shell as two index sets over one vertex set: the painted body and the glass.
 * Each ring runs through the sill and the window-top heights as grid lines, and the stations
 * include the pillars and the roof bar, so the glass's edges fall exactly on the grid.
 */
export function loft(): { body: BufferGeometry; glass: BufferGeometry } {
  const NZ = 120;
  const stations: number[] = [];
  for (let i = 0; i <= NZ; i++) {
    // Cosine spacing: denser rings at the tips, where the shell curves most.
    const u = 0.5 - 0.5 * Math.cos((Math.PI * i) / NZ);
    stations.push(lerp(B.nose, B.tail, u));
  }
  for (const z of [GLASS.aPillar, GLASS.roofBar, GLASS.bPillar, GLASS.cPillar]) stations.push(z);
  stations.sort((a, b) => a - b);
  const NS = stations.length;
  const positions = new Float32Array(NS * RING_N * 3);
  const uvs = new Float32Array(NS * RING_N * 2);
  for (let i = 0; i < NS; i++) {
    const z = stations[i];
    const s = section(z);
    const top = s.top - 1e-4;
    const phiSill = phiAtHeight(z, Math.min(sillAt(z), top));
    const phiTop = Math.max(phiSill, phiAtHeight(z, Math.min(GLASS.doorTop, top)));
    // Angles of the ring: belly → sill → window top → over the roof → window top → sill → belly.
    const angles: number[] = [];
    const run = (a: number, b: number, n: number) => {
      for (let k = 0; k < n; k++) angles.push(lerp(a, b, k / n));
    };
    run(-Math.PI / 2, phiSill, RING.belly);
    run(phiSill, phiTop, RING.window);
    run(phiTop, Math.PI - phiTop, RING.roof);
    run(Math.PI - phiTop, Math.PI - phiSill, RING.window);
    run(Math.PI - phiSill, Math.PI * 1.5, RING.belly);
    for (let k = 0; k < RING_N; k++) {
      const [x, y] = shellPoint(s, angles[k]);
      const o = (i * RING_N + k) * 3;
      positions[o] = x;
      positions[o + 1] = y;
      positions[o + 2] = z;
      uvs[(i * RING_N + k) * 2] = k / RING_N;
      uvs[(i * RING_N + k) * 2 + 1] = (z - B.nose) / (B.tail - B.nose);
    }
  }
  // Which segment of the ring a vertex index belongs to: 0 belly, 1 window, 2 roof (either side).
  const segmentOf = (k: number) => {
    if (k < RING.belly) return 0;
    if (k < RING.belly + RING.window) return 1;
    if (k < RING.belly + RING.window + RING.roof) return 2;
    if (k < RING.belly + RING.window * 2 + RING.roof) return 1;
    return 0;
  };
  const bodyIdx: number[] = [];
  const glassIdx: number[] = [];
  for (let i = 0; i < NS - 1; i++) {
    const zc = (stations[i] + stations[i + 1]) / 2;
    const inGlassZ = zc < GLASS.cPillar;
    for (let k = 0; k < RING_N; k++) {
      const k1 = (k + 1) % RING_N;
      const a = i * RING_N + k;
      const b = i * RING_N + k1;
      const c = (i + 1) * RING_N + k1;
      const d = (i + 1) * RING_N + k;
      const seg = segmentOf(k);
      const glass = inGlassZ && (seg === 1 || (seg === 2 && zc < GLASS.roofBar));
      const into = glass ? glassIdx : bodyIdx;
      // Outward winding: stations advance towards +z, φ runs counter-clockwise seen from the nose.
      // The first station is a single point. Share it across the entire fan.
      if (i === 0) into.push(0, c, d);
      else into.push(a, b, d, b, c, d);
    }
  }
  const make = (idx: number[]) => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(positions, 3));
    g.setAttribute('uv', new BufferAttribute(uvs, 2));
    g.setIndex(idx);
    return g;
  };
  // Normals from the whole shell, so the body and the glass shade as one surface across their edge.
  const whole = make([...bodyIdx, ...glassIdx]);
  whole.computeVertexNormals();
  const normal = whole.getAttribute('normal');
  const body = make(bodyIdx);
  const glass = make(glassIdx);
  body.setAttribute('normal', normal);
  glass.setAttribute('normal', normal);
  return { body, glass };
}

/** A hoop of tube following the shell at station z between two angles, standing `lift` proud of it. */
export function hoop(z: number, phi0: number, phi1: number, radius: number, lift = 0.012, steps = 28) {
  const s = section(z);
  const lifted = { ...s, w: s.w + lift, top: s.top + lift, bottom: s.bottom - lift };
  return piping(t => {
    const [x, y] = shellPoint(lifted, lerp(phi0, phi1, t));
    return new Vector3(x, y, z);
  }, steps, radius);
}

/** The angle on the shell where the right side reaches height y (upper half). */
export function phiAtHeight(z: number, y: number) {
  const s = section(z);
  const up = y >= s.yc;
  const h = up ? s.top - s.yc : s.yc - s.bottom;
  const n = exponentAt(s, up ? Math.PI / 2 : -Math.PI / 2);
  const t = Math.min(1, Math.abs(y - s.yc) / Math.max(h, 1e-6));
  const sn = Math.pow(t, n / 2);
  return (up ? 1 : -1) * Math.asin(Math.min(1, sn));
}

const tmpQ = new Quaternion();
const tmpM = new Matrix4();
const UP = new Vector3(0, 1, 0);

/** Merges geometries whether or not they are indexed (rounded boxes and extrusions are not). */
export function mergeAll(geometries: BufferGeometry[]): BufferGeometry {
  const mixed = geometries.some((g) => !g.index) && geometries.some((g) => !!g.index);
  return mergeGeometries(mixed ? geometries.map((g) => (g.index ? g.toNonIndexed() : g)) : geometries, false)!;
}

/** A tube from a to b whose radius goes from ra to rb. */
export function taperedTube(a: Vec3, b: Vec3, ra: number, rb: number, segments = 14) {
  const va = new Vector3(...a);
  const vb = new Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const g = new CylinderGeometry(rb, ra, len, segments, 1, false);
  tmpQ.setFromUnitVectors(UP, dir.normalize());
  tmpM.compose(va.add(vb).multiplyScalar(0.5), tmpQ, new Vector3(1, 1, 1));
  g.applyMatrix4(tmpM);
  return g;
}

type ArmFit = { start: Vec3; radius: number; fairing: BufferGeometry };

function standardArmFit(start: Vec3): ArmFit {
  const [x, , z] = start;
  const fairing = new SphereGeometry(1, 16, 10);
  fairing.scale(0.26, 0.1, 0.32);
  fairing.translate(x, roofAt(x, z) + 0.02, z);
  return { start, radius: 0.12, fairing };
}

/** All four swept arms share one draw. A cabin can fit its front joints to the glazing. */
export function droneArmGeometry(forwardFit: (root: Vec3, end: Vec3) => ArmFit = standardArmFit) {
  const arms: BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cx = sx * D.armX, cz = sz * D.armZ;
      const rx = sx * 0.82, rz = sz < 0 ? -0.95 : 1.1;
      const root: Vec3 = [rx, roofAt(rx, rz) - 0.02, rz];
      const dx = cx - rx, dz = cz - rz;
      const dl = Math.hypot(dx, dz);
      const end: Vec3 = [cx - (dx / dl) * (D.ductRadius + 0.02), D.ductY - 0.02, cz - (dz / dl) * (D.ductRadius + 0.02)];
      const fit = sz < 0 ? forwardFit(root, end) : standardArmFit(root);
      arms.push(taperedTube(fit.start, end, fit.radius, 0.08, 16), fit.fairing);
    }
  }
  return mergeAll(arms);
}

// ================================================================ surface helpers

export type Surface = (u: number, v: number) => Vector3;

/** An indexed, UV-mapped sheet. Its front follows the v × u winding. */
export function surface(cols: number, rows: number, at: Surface) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const v = j / rows;
      const p = at(u, v);
      positions.push(p.x, p.y, p.z);
      uvs.push(u, v);
      if (i < cols && j < rows) {
        const a = j * (cols + 1) + i;
        const b = a + cols + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const g = new BufferGeometry();
  g.setIndex(indices);
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

export function piping(at: (t: number) => Vector3, segments: number, radius: number, closed = false) {
  const count = closed ? segments : segments + 1;
  const points = Array.from({ length: count }, (_, i) => at(i / segments));
  return new TubeGeometry(new CatmullRomCurve3(points, closed, 'centripetal'), segments, radius, radius < 0.001 ? 3 : radius < 0.003 ? 5 : 8, closed);
}

/** Batch fixed fittings by finish. The four chairs share one set of vertex buffers. */
export class Fittings {
  private readonly parts = new Map<Material, BufferGeometry[]>();

  add(material: Material, ...geometries: BufferGeometry[]) {
    const bin = this.parts.get(material) ?? [];
    bin.push(...geometries);
    this.parts.set(material, bin);
  }

  build(name: string, placements?: ReadonlyArray<Matrix4>) {
    const group = new Group();
    group.name = name;
    for (const [material, parts] of this.parts) {
      const geometry = mergeGeometries(parts)!;
      for (const part of parts) part.dispose();
      let mesh: Mesh;
      if (placements) {
        const copies = new InstancedMesh(geometry, material, placements.length);
        placements.forEach((matrix, index) => copies.setMatrixAt(index, matrix));
        copies.instanceMatrix.needsUpdate = true;
        mesh = copies;
      } else {
        mesh = new Mesh(geometry, material);
      }
      mesh.name = material.name;
      mesh.castShadow = material.userData.castShadow !== false;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
}

// ================================================================ cabin finishes

/** A seamless woven swatch. One height field supplies both the alternating yarns and their normals. */
function textile(courses: number, repeatX: number, repeatY: number, pile = false) {
  const size = 256;
  const heights = new Float32Array(size * size);
  let seed = 327643;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x * courses / size;
      const v = y * courses / size;
      const warp = Math.sin(Math.PI * u) ** 2;
      const weft = Math.sin(Math.PI * v) ** 2;
      const under = (Math.floor(u) + Math.floor(v)) % 2;
      const twill = 0.5 + 0.5 * Math.cos((u - v) * Math.PI / 2);
      heights[y * size + x] = (under ? warp : weft) * 0.46 + (under ? weft : warp) * 0.13 + twill * 0.15 + noise() * (pile ? 0.54 : 0.26);
    }
  }
  const pixels = new Uint8Array(size * size * 4);
  const normals = new Uint8Array(pixels.length);
  const height = (x: number, y: number) => heights[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const tone = Math.round(162 + Math.min(1.1, height(x, y)) * 75);
      pixels.set([tone, tone, tone, 255], i);
      const dx = (height(x - 1, y) - height(x + 1, y)) * 1.7;
      const dy = (height(x, y - 1) - height(x, y + 1)) * 1.7;
      const length = Math.hypot(dx, dy, 1);
      normals.set([128 + 125 * dx / length, 128 + 125 * dy / length, 128 + 125 / length, 255], i);
    }
  }
  const tile = (bytes: Uint8Array) => {
    const tex = new DataTexture(bytes, size, size, RGBAFormat);
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  };
  return { map: tile(pixels), normalMap: tile(normals) };
}

export function cabinFinishes() {
  const pearl = new MeshPhysicalNodeMaterial({
    name: 'Pearl ceramic lacquer', color: 0xdfd9ce, roughness: 0.25, metalness: 0.26,
    clearcoat: 0.76, clearcoatRoughness: 0.22, iridescence: 0.10, iridescenceIOR: 1.32,
    side: DoubleSide,
  });
  pearlHighlights(pearl);
  const pewter = new MeshPhysicalNodeMaterial({
    name: 'Satin champagne alloy', color: 0xc3b5a3, metalness: 0.79, roughness: 0.29, side: DoubleSide,
  });
  const liner = new MeshStandardNodeMaterial({
    name: 'Stone microsuede lining', color: 0xb5b0a8, roughness: 0.81, metalness: 0.02, side: DoubleSide,
    ...textile(32, 43, 4, true), normalScale: new Vector2(0.17, 0.17),
  });
  // The recessed strip grazes the lining directly below it. This falloff follows
  // the moulding's UVs as its height changes around the dash and through the doors.
  const cove = liner.clone();
  cove.name = 'Illuminated microsuede cove';
  cove.aoNode = float(1).sub(uv().y.pow(3).mul(0.32));
  cove.emissiveNode = color(0x7bd8e0).mul(uv().y.pow(8).mul(0.35)).div(U.exposure.clamp(0.12, 4));
  const graphite = new MeshStandardNodeMaterial({
    name: 'Graphite window seals', color: 0x273236, roughness: 0.58, side: DoubleSide,
  });
  const cloth = new MeshPhysicalNodeMaterial({
    name: 'Glacier blue bouclé', color: 0x8da3b0, roughness: 0.91, sheen: 0.42, sheenRoughness: 0.84,
    sheenColor: 0xa2b1b7, ...textile(28, 9, 5), normalScale: new Vector2(0.45, 0.45), side: DoubleSide,
  });
  const carpet = new MeshStandardNodeMaterial({
    name: 'Heathered wool carpet', color: 0x84827e, roughness: 1, ...textile(32, 14, 20, true),
    normalScale: new Vector2(0.40, 0.40), side: DoubleSide, vertexColors: true,
  });
  const welt = new MeshStandardNodeMaterial({ name: 'Upholstery welt', color: 0x667f8c, roughness: 0.85, side: DoubleSide });
  const thread = new MeshStandardNodeMaterial({ name: 'Saddle thread', color: 0xb6c7cd, roughness: 0.84 });
  const light = new MeshStandardNodeMaterial({ name: 'Ice-blue light guide', color: 0xaee3e1, roughness: 0.38 });
  light.emissiveNode = color(0x78e1ee).mul(float(0.93).div(U.exposure.clamp(0.07, 4)));
  const edge = new MeshPhysicalNodeMaterial({
    name: 'Opal seat-shell bead', color: 0xb8d8da, roughness: 0.24, metalness: 0.30, clearcoat: 0.5,
  });
  edge.emissiveNode = color(0x79bbc4).mul(0.16);
  // Trim and fibres sit on opaque backing that already casts their shadows.
  for (const finish of [pewter, welt, thread, light, edge, carpet, graphite]) finish.userData.castShadow = false;
  return { pearl, pewter, liner, cove, graphite, cloth, carpet, welt, thread, light, edge };
}
export type CabinFinishes = ReturnType<typeof cabinFinishes>;

// ================================================================ instruments

const MONO = '"JetBrains Mono Variable", ui-monospace, Menlo, monospace';

/** The annunciation shared by the cockpit glass and the flight HUD. */
export function flightMode(pose: DronePose, grounded: boolean, spooling: boolean, autopilot: boolean) {
  if (autopilot) return 'AUTO';
  if (spooling) return 'SPOOL';
  if (grounded) return 'PARKED';
  const cruising = Math.hypot(pose.velocity[0], pose.velocity[2]) > 3;
  const climb = pose.velocity[1];
  if (Math.abs(climb) > (cruising ? 1.2 : 0.8)) return climb > 0 ? 'CLIMB' : 'DESCENT';
  return cruising ? 'CRUISE' : 'HOVER';
}

export type FlightMode = ReturnType<typeof flightMode>;

function attitude(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, pitch: number, roll: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(roll);
  ctx.translate(0, pitch * radius * 1.8);
  const sky = ctx.createLinearGradient(0, -radius, 0, 0);
  sky.addColorStop(0, '#3581a0');
  sky.addColorStop(1, '#81c8dd');
  ctx.fillStyle = sky;
  ctx.fillRect(-3 * radius, -4 * radius, 6 * radius, 4 * radius);
  ctx.fillStyle = '#615347';
  ctx.fillRect(-3 * radius, 0, 6 * radius, 4 * radius);
  ctx.fillStyle = '#e4ece5';
  ctx.fillRect(-2 * radius, -1, 4 * radius, 2);
  for (const tick of [-2, -1, 1, 2]) {
    const width = Math.abs(tick) === 2 ? 26 : 13;
    ctx.fillRect(-width / 2, tick * 15, width, 1.7);
  }
  ctx.restore();
  ctx.strokeStyle = '#d4b461';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - 32, cy);
  ctx.lineTo(cx - 10, cy);
  ctx.lineTo(cx, cy + 6);
  ctx.lineTo(cx + 10, cy);
  ctx.lineTo(cx + 32, cy);
  ctx.stroke();
}

export function flightDisplay(faceAspect: number) {
  const canvas = document.createElement('canvas');
  canvas.height = 208;
  canvas.width = Math.round(canvas.height * faceAspect);
  const ctx = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const material = new MeshPhysicalNodeMaterial({
    name: 'Curved instrument glass', color: 0x081319, roughness: 0.42, metalness: 0.015, specularIntensity: 0.24,
    clearcoat: 0.06, clearcoatRoughness: 0.40, side: DoubleSide,
  });
  material.emissiveNode = texture(map).rgb.mul(float(0.88).div(U.exposure.clamp(0.07, 3)));
  let previous = '';
  let nextSample = 0;
  // A late font load only dirties the panel once. A parked aircraft never uploads it every frame.
  void document.fonts.ready.then(() => { previous = ''; });

  function update(pose: DronePose, ground: number | null, occupied: boolean, mode?: FlightMode) {
    const rotor = Math.round(Math.max(0, pose.rotor) * 100);
    const power = occupied || rotor > 2;
    if (!power) {
      if (previous !== 'off') {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        map.needsUpdate = true;
        previous = 'off';
      }
      return;
    }
    // Sample moving instruments at 15 Hz. Boarding and font changes draw immediately.
    const now = performance.now();
    if (previous && previous !== 'off' && now < nextSample) return;
    nextSample = now + 1000 / 15;
    const altitude = pose.position[1];
    const state = mode ?? (rotor < 3 ? 'PARKED' : ground !== null && altitude - ground < 0.2 ? 'RUN UP' : 'FLIGHT');
    const agl = ground === null ? '—' : Math.max(0, altitude - ground).toFixed(1);
    const heading = (Math.round(-pose.yaw * 180 / Math.PI) % 360 + 360) % 360;
    const values = [String(Math.round(altitude)), agl, String(Math.round(Math.hypot(pose.velocity[0], pose.velocity[2]) * 3.6)),
      (pose.velocity[1] >= 0 ? '+' : '') + pose.velocity[1].toFixed(1), String(heading).padStart(3, '0')];
    const pitch = Math.round(pose.pitch * 100) / 100;
    const roll = Math.round(pose.roll * 100) / 100;
    const key = [state, rotor, pitch, roll, ...values].join('/');
    if (key === previous) return;
    previous = key;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    attitude(ctx, 111, 104, 61, pitch, roll);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#e0ebe8';
    ctx.font = '500 30px ' + MONO;
    ctx.letterSpacing = '4px';
    ctx.fillText(state, 201, 90);
    ctx.letterSpacing = '0px';
    ctx.fillStyle = '#435458';
    ctx.fillRect(202, 122, 91, 7);
    ctx.fillStyle = '#84e5ed';
    ctx.fillRect(202, 122, 8 + 83 * Math.min(1, rotor / 100), 7);
    ctx.fillStyle = '#b4c9cd';
    ctx.font = '500 23px ' + MONO;
    ctx.fillText('RPM', 310, 134);
    const labels = ['ALT', 'AGL', 'SPD', 'V/S', 'HDG'];
    const units = ['m', 'm', 'km/h', 'm/s', '°'];
    // Each column is as wide as its longest reading, and they share what is left over.
    const widest = ['600', '600.0', '108', '+7.0', '360'];
    const valueFont = '400 56px ' + MONO;
    const unitFont = '400 28px ' + MONO;
    const widths = labels.map((_, i) => {
      ctx.font = valueFont;
      const value = ctx.measureText(widest[i]).width;
      ctx.font = unitFont;
      return value + ctx.measureText(units[i]).width;
    });
    const first = 410;
    const spare = (canvas.width - first - 34 - widths.reduce((sum, width) => sum + width, 0)) / labels.length;
    let start = first;
    for (let i = 0; i < labels.length; start += widths[i] + spare, i++) {
      ctx.fillStyle = '#33464c';
      ctx.fillRect(start - 18, 43, 2, 118);
      ctx.fillStyle = '#7de3ed';
      ctx.font = '500 32px ' + MONO;
      ctx.letterSpacing = '4px';
      ctx.fillText(labels[i], start + 18, 76);
      ctx.letterSpacing = '0px';
      ctx.fillStyle = '#f2f3e9';
      ctx.font = valueFont;
      const value = values[i];
      ctx.fillText(value, start + 16, 145);
      const width = ctx.measureText(value).width;
      ctx.fillStyle = '#c5d2d2';
      ctx.font = unitFont;
      ctx.fillText(units[i], start + 24 + width, i === 4 ? 114 : 143);
    }
    map.needsUpdate = true;
  }
  return { material, update };
}

// ================================================================ seats

const gauss = (t: number, center: number, width: number) => Math.exp(-(((t - center) / width) ** 2));
const signedPow = (n: number, power: number) => Math.sign(n) * Math.abs(n) ** power;

// The load-bearing shell flares from a rolled front lip into the shoulders and integrated headrest.
const spine = new CatmullRomCurve3([
  [0.308,-0.112,-0.438], [0.355,-0.130,-0.357], [0.367,-0.143,-0.145],
  [0.361,-0.145,0.035], [0.337,-0.115,0.171], [0.323,-0.044,0.239],
  [0.324,0.076,0.266], [0.346,0.251,0.300], [0.352,0.423,0.344],
  [0.326,0.566,0.379], [0.282,0.666,0.406], [0.232,0.737,0.427], [0.208,0.764,0.438],
].map(([x,y,z]) => new Vector3(x,y,z)));

function seatShellPoint(u: number, t: number, depth: number) {
  const p = spine.getPointAt(t);
  const dir = spine.getTangentAt(t);
  const len = Math.hypot(dir.y, dir.z);
  const edge = Math.abs(u);
  const taperedEnds = 1 - 0.60 * gauss(t, 1, 0.12) - 0.26 * gauss(t, 0, 0.095);
  const wing = edge ** 2.65 * (0.128 + 0.044 * gauss(t, 0.63, 0.23)) * taperedEnds + depth;
  return new Vector3(u * p.x, p.y + dir.z / len * wing - 0.025 * gauss(t, 0, 0.12) - 0.079 * edge ** 3 * gauss(t, 1, 0.12),
    p.z - dir.y / len * wing + 0.056 * edge ** 3 * gauss(t, 0, 0.12));
}

type Cushion = 'squab' | 'backrest';

/** The cross-section is a padded superellipse. Its two end caps return through a
 * quarter-circle so the front edge, corners and headrest carry a continuous highlight. */
function cushionPoint(kind: Cushion, a: number, v: number) {
  const s = (1 - Math.cos(v * Math.PI)) / 2;
  const edgeDistance = Math.min(s, 1 - s);
  const endCap = Math.min(1, edgeDistance / (kind === 'squab' ? 0.13 : 0.115));
  const round = Math.sqrt(Math.max(0, endCap * (2 - endCap)));
  const across = signedPow(Math.sin(a), 0.76);
  const edge = Math.abs(across);
  const normal = signedPow(Math.cos(a), 0.74);
  const crown = 1 - edge * edge;
  const seam = gauss(edge, 0.71, 0.026);
  const roll = gauss(edge, 0.87, 0.13);
  const face = Math.max(0, normal);
  if (kind === 'squab') {
    const w = 0.337 - 0.025 * s ** 3 - 0.057 * (1 - round);
    const y = -0.076 - 0.015 * Math.sin(Math.PI * s) + (0.076 + 0.017 * crown) * round * normal
      + 0.054 * edge ** 2.6 + round * face * (0.036 * roll - 0.012 * seam);
    return new Vector3(w * across, y, -0.414 + 0.616 * s + 0.046 * edge ** 3 * (1 - s) ** 4);
  }
  const w = 0.292 + 0.037 * Math.sin(Math.PI * s) - 0.078 * s ** 3 - 0.041 * (1 - round);
  const z = 0.170 + 0.225 * s - 0.020 * gauss(s, 0.29, 0.18)
    - (0.061 + 0.013 * crown) * round * normal - edge ** 2.7 * (0.074 + 0.040 * Math.sin(s * Math.PI))
    - round * face * (0.029 * roll - 0.010 * seam);
  return new Vector3(w * across, 0.003 + 0.743 * s - 0.062 * edge ** 2.8 * s ** 4, z);
}

function seatLevel(m: CabinFinishes, detailed: boolean, mounts: Matrix4[]) {
  const parts = new Fittings();
  const segments = (count: number) => detailed ? count : Math.max(4, Math.ceil(count * 0.45));
  const face = (x: number, t: number) => seatShellPoint(2 * x - 1, t, 0);
  const back = (x: number, t: number) => seatShellPoint((2 * x - 1) * 0.983, t, -0.042 - 0.030 * Math.sin(Math.PI * t));
  parts.add(m.pearl, surface(segments(22), segments(34), face), surface(segments(24), segments(36), back));
  for (let edge = 0; edge < 4; edge++) {
    const at = (t: number, v: number) => {
      const x = edge === 0 ? t : edge === 1 ? 1 : edge === 2 ? 1 - t : 0;
      const y = edge === 0 ? 0 : edge === 1 ? t : edge === 2 ? 1 : 1 - t;
      const roll = Math.sin(Math.PI * v) * 0.013;
      const p = face(x, y).lerp(back(x, y), v);
      // Carry the fillet around each corner. Adjacent sweeps must meet at
      // exactly the same point from the outer face through to the inner one.
      const outward = new Vector3((2 * x - 1) ** 9, y ** 12, -((1 - y) ** 12)).normalize();
      p.addScaledVector(outward, roll);
      return p;
    };
    parts.add(m.pearl, surface(segments(edge % 2 ? 48 : 26), segments(8), at));
    if (detailed && edge !== 0) parts.add(m.edge, piping(t => at(t, 0.26), edge % 2 ? 56 : 32, 0.0019));
  }
  for (const kind of ['squab', 'backrest'] as const) {
    parts.add(m.cloth, surface(segments(60), segments(44), (u, v) => cushionPoint(kind, (u - 0.5) * Math.PI * 2, v)));
    if (!detailed) continue;
    for (const side of [-1, 1]) {
      const seam = (t: number, offset: number) => cushionPoint(kind, side * Math.asin((0.71 + offset) ** (1 / 0.76)), 0.025 + t * 0.95);
      parts.add(m.welt, piping(t => seam(t, 0), 48, 0.00145));
      for (let i = 0; i < 43; i++) parts.add(m.thread, piping(t => seam((i + 0.58 * t) / 43, 0.020), 2, 0.00072));
      parts.add(m.welt, piping(t => cushionPoint(kind, side * 1.48, 0.013 + t * 0.974), 50, 0.00175));
    }
  }

  const floor = B.floor - D.seats[0][1];
  const foot = (profile: number[][]) => {
    const g = new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), segments(48)).scale(1, 1, 1.22).translate(0, 0, 0.005);
    // All four pedestals share this mesh. Roll the lower flange up at the
    // outboard edges, leaving the central face embedded in the carpet.
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const lift = 0.018 * smooth01((Math.abs(p.getX(i)) - 0.12) / 0.08);
      p.setY(i, p.getY(i) + lift * (1 - smooth01((p.getY(i) - floor) / 0.09)));
    }
    g.computeVertexNormals();
    return g;
  };
  parts.add(m.graphite, foot([[0.01,floor+0.006], [0.207,floor+0.006], [0.212,floor+0.019], [0.203,floor+0.026]]));
  parts.add(m.pewter, foot([[0.205,floor+0.019], [0.207,floor+0.030], [0.200,floor+0.040]]));
  parts.add(m.pearl, foot([[0.202,floor+0.031], [0.182,floor+0.054], [0.155,-0.340], [0.152,-0.308],
    [0.169,-0.274], [0.207,-0.244], [0.249,-0.214], [0.269,-0.183], [0.273,-0.151], [0.253,-0.122], [0.01,-0.114]]));
  return parts.build(detailed ? 'Close upholstery' : 'Distant upholstery', mounts);
}

export function cabinSeats(m: CabinFinishes) {
  const mounts = DIMS.DRONE.seats.map(([x, y, z]) => new Matrix4().makeTranslation(x, y, z));
  const seats = new LOD();
  seats.name = 'Four moulded passenger seats';
  seats.addLevel(seatLevel(m, true, mounts), 0);
  // Past the ducts, the glass still shows the seat forms. Welt, thread and the
  // shell bead are subpixel at that distance. Hysteresis keeps orbiting stable.
  seats.addLevel(seatLevel(m, false, mounts), 8.5, 0.12);
  return seats;
}

// ================================================================ cabin

const floorY = B.floor + 0.009;
const TAU = Math.PI * 2;
const blend = (a: number, b: number, f: number) => a + (b - a) * f;

/** Intersect a horizontal ray with the actual fuselage loft at the fitting's height. */
function hullRadius(a: number, y: number) {
  const dx = Math.sin(a);
  const dz = -Math.cos(a);
  let lo = 0;
  let hi = 3.2;
  for (let i = 0; i < 14; i++) {
    const r = (lo + hi) * 0.5;
    const z = dz * r;
    if (z > B.nose && z < B.tail && Math.abs(dx * r) < droneCabinEnvelope.halfWidthAt(y, z)) lo = r;
    else hi = r;
  }
  return lo;
}

function polar(a: number, y: number, inset: number, toSkin = 0) {
  const x = Math.sin(a);
  const z = -Math.cos(a);
  const power = 4.15;
  const radius = (Math.abs(x / 1.185) ** power + Math.abs(z / (z < 0 ? 1.86 : 1.92)) ** power) ** (-1 / power);
  const hull = hullRadius(a, y) - 0.016;
  const r = blend(Math.min(hull, radius) - inset, hull, toSkin);
  return new Vector3(x * r, y, z * r);
}

const rise = (a: number) => 0.060 * Math.max(0, Math.cos(a)) ** 2;
// The light cove dives from the instrument brow down into each door, then rises
// behind the rear seats. Its upper edge stays registered to the fixed window sill.
function mouldHeight(a: number, y: number) {
  const along = Math.acos(Math.cos(a));
  const t = Math.min(1, Math.max(0, (along - 0.49) / 0.93));
  const drop = 0.327 * t * t * (3 - 2 * t) * (0.35 + 0.65 * Math.sin(along) ** 2);
  const weight = y < 1.269 ? Math.max(0, (y - floorY) / (1.269 - floorY)) : Math.max(0, (1.487 - y) / (1.487 - 1.269));
  return y + rise(a) * Math.min(1, Math.max(0, (y - floorY) / 0.35)) - drop * weight;
}
const rim = (a: number, y: number, inset: number) => polar(a, mouldHeight(a, y), inset);
const band = (a: number, t: number, lift = 0) => rim(a, blend(1.303, 1.487, t), blend(0.135, 0.034, t) + lift);

function linings(parts: Fittings, m: CabinFinishes) {
  // A rolled upper moulding, an undercut light cove and a concave kick panel. The
  // last row of the upper moulding meets the sill on the same loft as the windscreen.
  const contour = (profile: number[][], lower = false) => {
    const curve = new CatmullRomCurve3(profile.map(([y, inset, skin]) => new Vector3(y, inset, skin)));
    return surface(136, (profile.length - 1) * 3, (u, v) => {
      const a = (u - 0.5) * TAU;
      const p = curve.getPoint(v);
      // Where the brow meets the glazing the outer edge descends to the real dipped nose sill.
      const z = -Math.cos(a) * hullRadius(a, p.x);
      const y = blend(mouldHeight(a, p.x), droneCabinEnvelope.sillAt(z) - 0.017, Math.max(0, p.z));
      const toe = lower ? 0.21 * Math.max(0, Math.cos(a)) ** 6 * Math.max(0, (1.23 - p.x) / 0.46) : 0;
      return polar(a, y, p.y + toe, Math.max(0, p.z));
    });
  };
  parts.add(m.cove, contour([[floorY - 0.01, 0.036, 0], [0.83, 0.038, 0], [0.92, 0.022, 0],
    [1.08, -0.001, 0], [1.18, 0.029, 0], [1.237, 0.095, 0], [1.258, 0.113, 0]], true));
  parts.add(m.graphite, contour([[1.254, 0.110, 0], [1.271, 0.119, 0], [1.283, 0.118, 0]]));
  parts.add(m.light, piping(t => rim(t * TAU, 1.269, 0.1232), 192, 0.0045, true));
  parts.add(m.pearl, contour([[1.273, 0.116, 0], [1.282, 0.137, 0], [1.293, 0.139, 0],
    [1.303, 0.135, 0], [1.395, 0.0845, 0], [1.487, 0.034, 0], [1.506, 0.016, 0],
    [1.511, 0.004, 0], [1.503, -0.001, 0.08], [1.491, 0, 0.32], [1.477, 0, 0.70], [1.448, 0, 1]]));
  parts.add(m.graphite, piping(t => {
    const a = t * TAU;
    const z = -Math.cos(a) * hullRadius(a, 1.448);
    return polar(a, droneCabinEnvelope.sillAt(z) - 0.014, 0, 1);
  }, 180, 0.007, true));

  // The soft black demister reveal separates the lacquered brow from the windscreen.
  parts.add(m.graphite, piping(t => rim((t - 0.5) * TAU, 1.510, 0.003), 164, 0.0042, true));

  const floor = surface(128, 34, (u, v) => {
    const a = u * TAU;
    const r = (hullRadius(a, floorY) - 0.010) * v;
    const x = Math.sin(a) * r, z = -Math.cos(a) * r;
    // The mat is backed by moulded covers where the landing struts meet the belly.
    const strut = Math.exp(-(((Math.abs(x) - 0.66) / 0.16) ** 4 + ((Math.abs(z) - 0.966) / 0.17) ** 4));
    return new Vector3(x, floorY + 0.057 * strut, z);
  });
  const pos = floor.getAttribute('position');
  const uv = floor.getAttribute('uv');
  const colors: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let contact = 0;
    for (const seat of DIMS.DRONE.seats) contact += 0.40 * Math.exp(-(((x - seat[0]) / 0.34) ** 2 + ((z - seat[2]) / 0.47) ** 2));
    const ao = (1 - contact) * (1 - 0.22 * uv.getY(i) ** 8);
    colors.push(ao, ao, ao);
    uv.setXY(i, x / 2.4, z / 4.4);
  }
  floor.setAttribute('color', new Float32BufferAttribute(colors, 3));
  parts.add(m.carpet, floor);
}

/** The aft headliner follows the underside of the rear arm-root fairings. */
function headlinerHeight(x: number, z: number) {
  const y = droneCabinEnvelope.roofAt(x, z) - 0.023;
  const dx = Math.abs(x) - 0.82;
  const r = (dx / 0.284) ** 2 + ((z - 1.10) / 0.350) ** 2;
  if (r >= 1.42) return y;
  const cap = droneCabinEnvelope.roofAt(0.82, 1.10) + 0.02 - 0.123 * Math.sqrt(Math.max(0, 1 - r));
  const t = Math.min(1, (1.42 - r) / 0.40);
  return y - Math.max(0, y - cap + 0.014) * t * t * (3 - 2 * t);
}

/** Bond a compact shoe to the outer face of the windscreen frame. The boom
 * picks up on its original centreline and taper just outside the glazing. */
export function forwardMount(root: Vec3, end: Vec3) {
  const from = new Vector3(...root);
  const to = new Vector3(...end);
  const t = 0.74 / from.distanceTo(to);
  const start = from.clone().lerp(to, t);
  const radius = blend(0.12, 0.08, t);
  const axis = to.sub(from).normalize();
  const across = axis.clone().cross(new Vector3(0, 1, 0)).normalize();
  const top = across.clone().cross(axis);
  const inward = new Vector3(-axis.x, 0, -axis.z).normalize();
  const x0 = Math.sign(start.x) * 0.915;
  const collar = start.clone().addScaledVector(axis, 0.032);
  const fairing = surface(48, 24, (u, v) => {
    const c = Math.cos(u * TAU), s = Math.sin(u * TAU);
    // The closed sole runs along the narrow carbon arch under the glass.
    const soleRadius = Math.min(1, v * 12);
    const x = x0 + 0.084 * soleRadius * (across.x * c + inward.x * s);
    const z = droneCabinEnvelope.glass.aPillar + 0.033 * soleRadius * (across.z * c + inward.z * s);
    const sole = new Vector3(x, droneCabinEnvelope.roofAt(x, z) + 0.001, z);
    const rimRadius = (radius + 0.003) * Math.min(1, (1 - v) * 12);
    const rim = collar.clone().addScaledVector(across, rimRadius * c).addScaledVector(top, rimRadius * s);
    const p = sole.lerp(rim, Math.max(0, Math.min(1, (v * 12 - 1) / 10)));
    p.y = Math.max(p.y, droneCabinEnvelope.roofAt(p.x, p.z) + 0.001);
    return p;
  });
  return { start: start.toArray(), radius, fairing };
}

function glazingTrim(parts: Fittings, overhead: Fittings, m: CabinFinishes) {
  // The windscreen uses the airframe's carbon frame. Start the pearl trim
  // behind the front seats' eye line, at the rear edge of the panoramic glass.
  for (const z of [droneCabinEnvelope.glass.roofBar, droneCabinEnvelope.glass.bPillar, droneCabinEnvelope.glass.cPillar]) {
    const arch = (u: number, v: number, inset = 0) => {
      const end = Math.abs(2 * u - 1) ** 5;
      const width = 0.041 + 0.036 * end;
      const a = TAU * v;
      const station = z + width * Math.sin(a);
      const [x, y] = droneCabinEnvelope.archPoint(station, u);
      const n = new Vector3(x / 1.22, (y - 1.44) / 0.82, 0).normalize();
      const foot = Math.max(0, 1 - Math.sin(u * Math.PI) / 0.24) ** 2;
      const p = new Vector3(x, y - foot * 0.19, station).addScaledVector(n, -0.039 + Math.cos(a) * 0.030 - inset);
      // The return descends below the sill, where the shell curves inward.
      if (foot > 0) p.x = Math.sign(x) * Math.min(Math.abs(p.x), halfWidthAt(p.y, station) - 0.012);
      return p;
    };
    // The side door frames stop at the solid roof's headliner.
    overhead.add(m.pearl, surface(68, 12, arch));
    overhead.add(m.pewter, piping(t => arch(t, 0.68, 0.001), 72, 0.0021));
  }

  // A fitted aft bulkhead closes the unglazed tail behind the second row.
  const aft = (u: number, v: number) => {
    const side = 2 * u - 1;
    const z = 1.70 + 0.23 * (1 - side * side);
    const x = side * (droneCabinEnvelope.halfWidthAt(1.5, z) - 0.025);
    const cap = droneCabinEnvelope.roofAt(x, z) - 0.020;
    const y = blend(1.38, cap, v);
    return new Vector3(x, y, z + 0.035 * Math.sin(v * Math.PI));
  };
  overhead.add(m.liner, surface(50, 24, aft));
  overhead.add(m.pewter, piping(t => aft(t, 0.24), 44, 0.003));
  const roof = surface(32, 40, (u, v) => {
    const z = blend(droneCabinEnvelope.glass.roofBar, 1.94, v);
    const x = (u * 2 - 1) * (droneCabinEnvelope.halfWidthAt(droneCabinEnvelope.glass.doorTop, z) - 0.018);
    return new Vector3(x, headlinerHeight(x, z), z);
  });
  overhead.add(m.liner, roof);
  for (const side of [-1, 1]) {
    overhead.add(m.pearl, piping(t => {
      const z = blend(droneCabinEnvelope.glass.roofBar, droneCabinEnvelope.glass.cPillar, t);
      return new Vector3(side * (droneCabinEnvelope.halfWidthAt(droneCabinEnvelope.glass.doorTop, z) - 0.035), droneCabinEnvelope.glass.doorTop + 0.002, z);
    }, 58, 0.025));
    // Door pull recessed into the sculpted shoulder, with a slim bright return edge.
    for (const sideAngle of [1.39, 2.05]) {
      const aperture = (t: number, y: number) => band(side * (sideAngle + (t - 0.5) * 0.16), y, 0.006);
      parts.add(m.graphite, piping(t => aperture(t, 0.57), 20, 0.008));
      parts.add(m.pewter, piping(t => aperture(0.04 + 0.92 * t, 0.59), 20, 0.003));
    }
    for (let n = 0; n < 4; n++) {
      // Flush ventilation slots in the cheek outboard of the display.
      parts.add(m.graphite, piping(t => band(side * (0.81 + 0.16 * t), 0.31 + n * 0.105, 0.003), 20, 0.0025));
    }
  }
}

function cabinInstruments(parts: Fittings, m: CabinFinishes) {
  // The insert starts a pearl shoulder in from the pilot's door and ends where the pilot's
  // view does at the narrowest field of view (55 degrees on a 16:9 screen).
  const from = -0.43, to = 0.25;
  const path = new CatmullRomCurve3(Array.from({ length: 49 }, (_, i) => band(blend(from, to, i / 48), 0.5, 0.0079)));
  const length = path.getLength();
  const heightAt = (lo: number, hi: number) => band(0, lo).distanceTo(band(0, hi));
  const cols = 80, rows = 16;
  const lens = (inset: number, lo: number, hi: number, lift: number) => {
    const width = length - 2 * inset;
    const height = heightAt(lo, hi);
    const radius = height * 0.25;
    const roundedU = (u: number, v: number) => {
      const dy = Math.max(0, radius - height * Math.min(v, 1 - v));
      const edge = (radius - Math.sqrt(Math.max(0, radius * radius - dy * dy))) / width;
      return blend(edge, 1 - edge, u);
    };
    const geometry = surface(cols, rows, (u, v) => {
      const point = path.getPointAt((inset + width * roundedU(u, v)) / length);
      return band(Math.atan2(point.x, -point.z), blend(lo, hi, v), lift);
    });
    // A millimetre of graphics covers the same length everywhere along the curved glass.
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setX(i, roundedU(uv.getX(i), uv.getY(i)));
    return geometry;
  };

  parts.add(m.pewter, lens(0, 0.088, 0.938, 0.004));
  parts.add(m.graphite, lens(0.004, 0.096, 0.929, 0.0057));
  const inset = 0.007;
  const lo = 0.108, hi = 0.918;
  const display = flightDisplay((length - 2 * inset) / heightAt(lo, hi));
  const screen = new Mesh(lens(inset, lo, hi, 0.0079), display.material);
  screen.name = 'Panoramic flight display';
  // Project a few points along both curved edges, including their rounded
  // ends. The display stays fixed in the cabin, so cache these in local space.
  const edge: Vector3[] = [];
  const positions = screen.geometry.getAttribute('position');
  for (let i = 0; i <= cols; i += cols / 8) {
    edge.push(new Vector3().fromBufferAttribute(positions, i), new Vector3().fromBufferAttribute(positions, rows * (cols + 1) + i));
  }
  const middle = (rows / 2) * (cols + 1);
  edge.push(new Vector3().fromBufferAttribute(positions, middle), new Vector3().fromBufferAttribute(positions, middle + cols));
  const projection = new Matrix4();
  const point = new Vector3();
  function fits(camera: PerspectiveCamera) {
    camera.updateMatrixWorld();
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(screen.matrixWorld);
    for (const p of edge) {
      point.copy(p).applyMatrix4(projection);
      if (Math.abs(point.x) > 0.98 || Math.abs(point.y) > 0.98 || point.z > 1 || point.z < -1) return false;
    }
    return true;
  }
  return { screen, update: display.update, fits };
}

export function createPearlCabin() {
  const materials = cabinFinishes();
  const parts = new Fittings();
  linings(parts, materials);
  const overhead = new Fittings();
  glazingTrim(parts, overhead, materials);
  const instruments = cabinInstruments(parts, materials);
  const group = new Group();
  group.name = 'Pearl cabin';
  const canopy = overhead.build('Overhead lining');
  group.add(parts.build('Cabin surround'), canopy, cabinSeats(materials), instruments.screen);
  return { group, canopy, update: instruments.update, displayFits: instruments.fits };
}

// ================================================================ exterior

const DOOR_SILL = 0.92;
const STROBE_AIM = new Vector3(0, -1, 0);
const LANDING_AIM = new Vector3(0, -1, -0.5).normalize();

// ---------------------------------------------------------------- materials

/** The wordmark and registration painted on the tail: a canvas, redrawn once the UI fonts are in. */
function wordmarkTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const tex = new CanvasTexture(canvas);
  tex.anisotropy = 8;
  const draw = () => {
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    const family = '"Instrument Sans Variable", "Instrument Sans", "Helvetica Neue", Arial, sans-serif';
    ctx.font = `700 150px ${family}`;
    (ctx as any).letterSpacing = '14px';
    // Top 60%: the wordmark; bottom 40%: the registration, each sampled by its own decal.
    const text = 'OILRIG';
    const width = ctx.measureText(text).width;
    const scale = Math.min(1, 940 / width);
    ctx.save();
    ctx.translate(40, 136);
    ctx.scale(scale, scale);
    ctx.fillText(text, 0, 0);
    ctx.restore();
    ctx.font = `600 84px ${family}`;
    (ctx as any).letterSpacing = '10px';
    ctx.fillText('OR-04', 40, 246);
    tex.needsUpdate = true;
  };
  draw();
  if (typeof document !== 'undefined' && document.fonts?.ready) document.fonts.ready.then(draw).catch(() => undefined);
  return tex;
}

/** Distance in the (z, y) plane from an axis-aligned segment. */
function segDist(z: any, y: any, seg: { z?: number; y?: number; from: number; to: number }) {
  if (seg.y !== undefined) {
    const over = max(max(float(seg.from).sub(z), z.sub(seg.to)), 0);
    return vec2(y.sub(seg.y), over).length();
  }
  const over = max(max(float(seg.from).sub(y), y.sub(seg.to)), 0);
  return vec2(z.sub(seg.z!), over).length();
}

/** Give the pearl a longer highlight roll-off before bloom. Each channel
 * retains a gradient even in direct sunset light. Leave shadows unchanged. */
function pearlHighlights(m: MeshPhysicalNodeMaterial) {
  const brightness = output.rgb.mul(U.exposure).div(0.38);
  m.outputNode = vec4(output.rgb.mul(brightness.max(1).pow(-0.68)), output.a);
}

/**
 * Pearl-white paint with a clearcoat; on the fuselage it also carries the graphite belly, the
 * rig-yellow stripe, the door seams, the rubber seal round the glass, the wordmark, and a
 * cabin liner on its inside faces.
 */
function paintMaterial(fuselage: boolean) {
  const m = new MeshPhysicalNodeMaterial({ roughness: 0.32, metalness: 0.04, clearcoat: 0.7, clearcoatRoughness: 0.2, side: DoubleSide });
  const pearl = color(0xe0e3df);
  pearlHighlights(m);
  if (!fuselage) {
    m.colorNode = pearl;
    return m;
  }
  const p = positionLocal;
  const y = p.y;
  const z = p.z;
  const ax = p.x.abs();
  const graphite = color(0x24282d);
  const accent = color(0xf2b40c);
  const seal = color(0x121416);
  const seam = color(0x5a5e63);
  const G = GLASS;
  // Graphite below the door sills, the yellow line just above them, fading out at the tips.
  const belly = smoothstep(DOOR_SILL + 0.03, DOOR_SILL - 0.03, y);
  const tipsFade = smoothstep(B.nose + 0.3, B.nose + 0.9, z).mul(smoothstep(B.tail - 0.2, B.tail - 0.8, z));
  const stripe = smoothstep(0.016, 0.006, y.sub(DOOR_SILL + 0.07).abs()).mul(tipsFade);
  // Seal round every edge of the glass.
  const sillHere = mix(float(G.sill), float(G.noseSill), smoothstep(G.aPillar, B.nose, z));
  const edges = [
    { z: G.cPillar, from: G.sill, to: G.doorTop },
    { y: G.doorTop, from: G.roofBar, to: G.cPillar },
    { z: G.roofBar, from: G.doorTop, to: 3 },
  ];
  let dEdge: any = vec2(y.sub(sillHere), max(z.sub(G.cPillar), 0)).length();
  for (const e of edges) dEdge = min(dEdge, segDist(z, y, e));
  const band = smoothstep(0.05, 0.03, dEdge);
  // Door outlines on the sides: two doors a side, from the sill seam up to the glass.
  const doors = [
    { z: G.aPillar, from: DOOR_SILL, to: G.sill },
    { z: G.bPillar, from: DOOR_SILL, to: G.sill },
    { z: G.cPillar, from: DOOR_SILL, to: G.sill },
    { y: DOOR_SILL, from: G.aPillar, to: G.cPillar },
  ];
  let dSeam: any = float(10);
  for (const e of doors) dSeam = min(dSeam, segDist(z, y, e));
  const sides = smoothstep(0.25, 0.5, ax);
  const seams = smoothstep(0.012, 0.005, dSeam).mul(sides);
  // Flush door handles: a dark slot below each window, behind the front edge of the door.
  const handle = (zc: number) => {
    const dz = z.sub(zc).abs().sub(0.07).max(0);
    const dy = y.sub(1.34).abs().sub(0.012).max(0);
    return smoothstep(0.012, 0.004, vec2(dz, dy).length());
  };
  const handles = max(handle(G.bPillar - 0.18), handle(G.cPillar - 0.18)).mul(sides);
  // Wordmark on the rear door panel and the registration on the tail cone, reading
  // nose-forward on both sides.
  const mark = wordmarkTexture();
  const decalAt = (z0: number, len: number, y0: number, h: number, v0: number, v1: number) => {
    const u = select(p.x.greaterThan(0), float(z0 + len).sub(z).div(len), z.sub(z0).div(len));
    const v = y.sub(y0).div(h);
    const inside = smoothstep(0.0, 0.01, u).mul(smoothstep(1.0, 0.99, u)).mul(smoothstep(0.0, 0.02, v)).mul(smoothstep(1.0, 0.98, v)).mul(smoothstep(0.3, 0.6, ax));
    return texture(mark, vec2(u, float(v0).add(v.mul(v1 - v0)))).a.mul(inside);
  };
  const decal = max(decalAt(G.bPillar + 0.14, 1.12, 1.1, 1.12 * 0.15, 0.42, 1.0), decalAt(1.95, 0.5, 1.56, 0.5 * 0.2, 0.0, 0.38));

  let outside: any = mix(pearl, graphite, belly);
  outside = mix(outside, accent, stripe);
  outside = mix(outside, seam, seams.mul(0.85));
  outside = mix(outside, seal, max(band, handles));
  outside = mix(outside, graphite, decal.mul(0.92));
  // Inside: a warm grey headliner above the windows, charcoal panels below them.
  const inside = mix(color(0x2f3236), color(0xb9b4ab), smoothstep(G.doorTop - 0.3, G.doorTop + 0.1, y));
  m.colorNode = select(frontFacing, outside, inside);
  const dull = max(band, max(belly.mul(0.55), seams));
  m.roughnessNode = select(frontFacing, mix(float(0.30), float(0.62), dull), float(0.9));
  m.clearcoatNode = select(frontFacing, float(0.7).mul(band.oneMinus()), float(0));
  m.metalnessNode = select(frontFacing, float(0.04), float(0));
  return m;
}

function canopyMaterial() {
  // Dark tint, like the other clear glass: a pale one lit up in the sun and veiled the pilot's view.
  const m = new MeshPhysicalNodeMaterial({
    color: 0x1a2622,
    roughness: 0.08,
    metalness: 0,
    transparent: true,
    opacity: 0.2,
    side: DoubleSide,
    depthWrite: false,
  });
  return m;
}

function carbonMaterial() {
  const m = new MeshStandardNodeMaterial({ roughness: 0.38, metalness: 0.3 });
  const weave = smoothstep(0.4, 0.6, fract(positionLocal.x.add(positionLocal.z).mul(70))).mul(smoothstep(0.4, 0.6, fract(positionLocal.x.sub(positionLocal.z).mul(70)).oneMinus()));
  m.colorNode = mix(color(0x15171a), color(0x202327), weave);
  return m;
}

/** Translucent disc that stands in for propeller blades too fast to see. */
function discMaterial(opacity: any) {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  const r = positionLocal.xz.length().div(D.ductRadius);
  const bands = sin(r.mul(34)).mul(0.1).add(0.9);
  // Unlit, so it takes the light of the sky around it: dark at night, not a grey glow.
  m.colorNode = color(0x26282b).mul(U.ambient);
  m.opacityNode = opacity.mul(smoothstep(1.0, 0.92, r)).mul(smoothstep(0.14, 0.24, r)).mul(bands).mul(0.4);
  return m;
}

function emissive(hex: number, strength: any, base = 0x111111) {
  const m = new MeshStandardNodeMaterial({ color: base, roughness: 0.35 });
  m.emissiveNode = color(hex).mul(strength);
  return m;
}

/** One rotor blade lying along +x from the hub: a tapered planform with a rounded tip, pitched by `pitch`. */
function bladeGeometry(root: number, tip: number, pitch: number) {
  const s = new Shape();
  const c0 = 0.21;
  const c1 = 0.12;
  s.moveTo(root, -c0 * 0.45);
  s.lineTo(tip - 0.1, -c1 * 0.5);
  s.quadraticCurveTo(tip, -c1 * 0.5, tip, 0);
  s.quadraticCurveTo(tip, c1 * 0.5, tip - 0.1, c1 * 0.5);
  s.lineTo(root, c0 * 0.55);
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: 0.016, bevelEnabled: false });
  g.translate(0, 0, -0.008);
  g.rotateX(-Math.PI / 2); // planform in the x-z plane, thickness along y
  g.rotateX(pitch);
  return g;
}

/** Spray kicked up from a deck: camera-facing quads flowing outward along the surface. */
function deckSpray(count: number) {
  const seeds = new Float32Array(count * 4 * 4);
  const corners = new Float32Array(count * 4 * 2);
  const idx = new Uint32Array(count * 6);
  const cs = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (let i = 0; i < count; i++) {
    const s = [Math.random(), Math.random(), Math.random(), Math.random()];
    for (let k = 0; k < 4; k++) {
      seeds.set(s, (i * 4 + k) * 4);
      corners.set(cs[k], (i * 4 + k) * 2);
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(count * 4 * 3), 3));
  g.setAttribute('aSeed', new BufferAttribute(seeds, 4));
  g.setAttribute('aCorner', new BufferAttribute(corners, 2));
  g.setIndex(new BufferAttribute(idx, 1));
  g.boundingSphere = new Sphere(new Vector3(), 1e5);

  const center = uniform(new Vector3(D.pad[0], D.pad[1], D.pad[2]));
  const strength = uniform(0);
  /** Light on the spray: sky, sun and the lamps around it (unlit, it would glow white at night). */
  const light = uniform(new Color(1, 1, 1));
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.fog = true;
  const life: any = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    return fract(U.time.mul(sd.w.mul(0.6).add(0.55)).add(sd.x));
  })();
  m.positionNode = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    const c = attribute('aCorner', 'vec2') as any;
    const t: any = life;
    const ang: any = sd.y.mul(Math.PI * 2).add(t.mul(0.5));
    const r: any = float(1.6).add(t.mul(t.mul(-6).add(17)));
    const hop: any = sin(t.mul(Math.PI)).mul(sd.z.mul(1.0).add(0.15));
    const base: any = (center as any).add(vec3(ang.cos().mul(r), hop.add(0.08), ang.sin().mul(r)));
    const size = t.mul(2.0).add(0.45);
    const toCam = normalize(cameraPosition.sub(base));
    const right = normalize(cross(vec3(0, 1, 0), toCam));
    const up = cross(toCam, right);
    return base.add(right.mul(c.x.mul(size))).add(up.mul(c.y.mul(size)));
  })();
  const c = attribute('aCorner', 'vec2') as any;
  const soft = smoothstep(1, 0.2, c.length());
  const n = mx_noise_float(vec3(c.mul(1.7), life.mul(3))).mul(0.5).add(0.5);
  // Fine mist: it scatters back only part of the light falling on it.
  m.colorNode = mix(color(0xb9c2c6), color(0xeef2f3), n).mul(light).mul(0.45);
  // Puffs fade out close to the camera, so none sweep through the cockpit as a hard-edged veil.
  const near = smoothstep(2.0, 4.5, positionWorld.sub(cameraPosition).length());
  m.opacityNode = soft.mul(n.mul(0.6).add(0.4)).mul(life.oneMinus()).mul(smoothstep(0, 0.1, life)).mul(strength).mul(near).mul(0.2);
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 15;
  mesh.name = 'rotor-wash';
  return { mesh, center, strength, light };
}

// ---------------------------------------------------------------- sway

/**
 * The small movements of a hovering machine: a slow bob and a slight wander in pitch and roll,
 * calmer at speed and gone once the skids touch. Cosmetic: every browser adds its own from
 * the clock, and the seats (and so the cameras in them) follow it.
 */
export function swayPose<T extends DronePose & { grounded?: boolean }>(pose: T, t: number): T {
  if (!pose.visible || pose.grounded || pose.rotor < 0.5) return pose;
  const speed = Math.hypot(pose.velocity[0], pose.velocity[2]);
  const k = (0.45 + 0.55 * Math.max(0, 1 - speed / 12)) * Math.max(0, Math.min(1, pose.altitude / 4));
  if (k <= 0) return pose;
  const dy = (Math.sin(t * 1.9) * 0.035 + Math.sin(t * 3.1 + 1.3) * 0.02) * k;
  return {
    ...pose,
    position: [pose.position[0], pose.position[1] + dy, pose.position[2]],
    pitch: pose.pitch + Math.sin(t * 1.5 + 2) * 0.007 * k,
    roll: pose.roll + Math.sin(t * 1.15) * 0.01 * k,
  };
}

// ---------------------------------------------------------------- the drone

export class Drone {
  readonly group = new Group();
  readonly cabin = createPearlCabin();
  readonly rotorArms: Mesh<BufferGeometry, MeshStandardNodeMaterial>;
  readonly spray = deckSpray(700);
  private readonly body = new Group();
  get airframe() { return this.body; }
  private readonly props: Group[] = [];
  private readonly discOpacity = uniform(0);
  private readonly strobe = uniform(0);
  private readonly beacon = uniform(0);
  private readonly strobeLight = new PointLight(0xffffff, 0, 30, 2);
  private readonly landingLight = new PointLight(0xfff2dc, 0, 40, 2);
  private readonly cabinLight = new PointLight(0xbfe6ff, 0, 4, 2);
  private readonly landingLens = uniform(0);
  private angle = 0;
  private time = 0;
  /** Lamplight around the spray (lampLightAt), set by the caller each frame. */
  sprayLamplight = 0;
  /** Latest pose, for audio and debugging. */
  pose: DronePose | null = null;

  constructor() {
    this.group.name = 'drone';
    this.rotorArms = this.build();
    this.group.add(this.body, this.cabin.group);
    this.group.visible = false;
  }

  private build() {
    const paint = paintMaterial(true);
    const ductPaint = paintMaterial(false);
    const carbon = carbonMaterial();
    // The blades fade into the disc. Dither their shadow coverage at the
    // same rate so it also fades on renderers with opaque shadow maps.
    const bladeFinish = carbonMaterial();
    bladeFinish.transparent = true;
    bladeFinish.depthWrite = false;
    bladeFinish.opacityNode = this.discOpacity.oneMinus();
    bladeFinish.maskShadowNode = rand(screenCoordinate.xy).greaterThanEqual(this.discOpacity);
    const dark = new MeshStandardNodeMaterial({ color: 0x1b1e22, roughness: 0.5, metalness: 0.45 });
    const rubber = new MeshStandardNodeMaterial({ color: 0x0f1113, roughness: 0.92 });
    const trim = new MeshStandardNodeMaterial({ color: 0x9ea3a7, roughness: 0.28, metalness: 0.85 });

    // Fuselage: painted shell and glass from one loft.
    const shell = loft();
    this.body.add(new Mesh(shell.body, paint));
    const glass = new Mesh(shell.glass, canopyMaterial());
    glass.renderOrder = 12;
    this.body.add(glass);

    // Pillars and the roof bar, in carbon, standing just proud of the glass.
    const G = GLASS;
    const frame: BufferGeometry[] = [];
    const sideTop = (z: number) => phiAtHeight(z, G.doorTop);
    const sill = (z: number) => phiAtHeight(z, G.sill);
    frame.push(hoop(G.aPillar, sill(G.aPillar), Math.PI - sill(G.aPillar), 0.034, 0.012, 40));
    frame.push(hoop(G.roofBar, sideTop(G.roofBar), Math.PI - sideTop(G.roofBar), 0.04, 0.012, 32));
    for (const z of [G.bPillar, G.cPillar]) {
      frame.push(hoop(z, sill(z), sideTop(z) + 0.04, 0.03, 0.01, 10));
      frame.push(hoop(z, Math.PI - sideTop(z) - 0.04, Math.PI - sill(z), 0.03, 0.01, 10));
    }
    this.body.add(new Mesh(mergeAll(frame), carbon));

    const rotorArms = new Mesh(droneArmGeometry(forwardMount), carbon);
    this.body.add(rotorArms);
    const R = D.ductRadius;

    // Ducts: an airfoil ring, painted outside and dark inside, with stators, a motor and a rotor.
    const shrouds: BufferGeometry[] = [];
    const liners: BufferGeometry[] = [];
    const hubs: BufferGeometry[] = [];
    const shroudProfile: Array<[number, number]> = [
      [R + 0.0, -0.22],
      [R + 0.08, -0.15],
      [R + 0.14, -0.03],
      [R + 0.13, 0.1],
      [R + 0.08, 0.18],
      [R + 0.01, 0.21],
    ];
    const linerProfile: Array<[number, number]> = [
      [R + 0.01, 0.21],
      [R - 0.05, 0.17],
      [R - 0.08, 0.08],
      [R - 0.08, -0.12],
      [R - 0.05, -0.2],
      [R + 0.0, -0.22],
    ];
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * D.armX;
        const cy = D.ductY;
        const cz = sz * D.armZ;
        const shroud = new LatheGeometry(shroudProfile.map(([r, y]) => new Vector2(r, y)), 80);
        shroud.translate(cx, cy, cz);
        shrouds.push(shroud);
        const lin = new LatheGeometry(linerProfile.map(([r, y]) => new Vector2(r, y)), 80);
        lin.translate(cx, cy, cz);
        liners.push(lin);
        // Three stator vanes under the rotor, a motor can with a domed cap.
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI * 2 + 0.5;
          const vane = new BoxGeometry(R - 0.26, 0.11, 0.028);
          vane.rotateX(0.35);
          vane.translate((R - 0.26) / 2 + 0.18, 0, 0);
          vane.rotateY(a);
          vane.translate(cx, cy - 0.1, cz);
          hubs.push(vane);
        }
        const motor = new CylinderGeometry(0.19, 0.2, 0.3, 24);
        motor.translate(cx, cy - 0.08, cz);
        hubs.push(motor);
        const cap = new SphereGeometry(0.2, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
        cap.translate(cx, cy - 0.23, cz);
        hubs.push(cap);
        // Rotor: three pitched blades and a spinner, spun as a group. Diagonal pairs counter-rotate.
        const dir = sx * sz;
        const prop = new Group();
        prop.position.set(cx, cy + 0.09, cz);
        const blades: BufferGeometry[] = [];
        for (let k = 0; k < D.blades; k++) {
          const b = bladeGeometry(0.17, R - 0.1, dir * 0.3);
          b.rotateY((k / D.blades) * Math.PI * 2);
          blades.push(b);
        }
        const spinner = new SphereGeometry(0.12, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
        spinner.scale(1, 0.8, 1);
        prop.add(new Mesh(spinner, carbon));
        const bladeMesh = new Mesh(mergeAll(blades), bladeFinish);
        bladeMesh.renderOrder = 15;
        prop.add(bladeMesh);
        const disc = new CircleGeometry(R - 0.09, 64);
        disc.rotateX(-Math.PI / 2);
        const discMesh = new Mesh(disc, discMaterial(this.discOpacity));
        discMesh.renderOrder = 16;
        discMesh.castShadow = false;
        prop.add(discMesh);
        prop.userData.dir = dir;
        prop.userData.blades = bladeMesh;
        prop.userData.disc = discMesh;
        this.props.push(prop);
        this.body.add(prop);
      }
    }
    this.body.add(new Mesh(mergeAll(shrouds), ductPaint));
    this.body.add(new Mesh(mergeAll(liners), dark));
    this.body.add(new Mesh(mergeAll(hubs), dark));

    // Landing gear: two skids with swept tips, on four splayed struts, with a step under each door.
    const gear: BufferGeometry[] = [];
    const steps: BufferGeometry[] = [];
    const SKID_X = 1.05;
    for (const s of [-1, 1]) {
      const x = s * SKID_X;
      gear.push(tubeGeometry([x, 0.055, -1.75], [x, 0.055, 1.95], 0.05, 12));
      gear.push(tubeGeometry([x, 0.055, -1.75], [x * 0.98, 0.3, -2.15], 0.05, 12));
      const tipCap = new SphereGeometry(0.05, 10, 8);
      tipCap.translate(x * 0.98, 0.3, -2.15);
      gear.push(tipCap);
      const endCap = new SphereGeometry(0.05, 10, 8);
      endCap.translate(x, 0.055, 1.95);
      gear.push(endCap);
      for (const z of [-1.05, 1.05]) {
        const top: Vec3 = [s * 0.66, B.belly + 0.04, z * 0.92];
        gear.push(taperedTube([x, 0.07, z], top, 0.045, 0.06, 12));
      }
      const step = new BoxGeometry(0.26, 0.03, 1.1);
      step.translate(x - s * 0.02, 0.12, 0.05);
      steps.push(step);
    }
    this.body.add(new Mesh(mergeAll(gear), trim));
    this.body.add(new Mesh(mergeAll(steps), rubber));

    // Underside: a sensor dome and the landing light under the nose, the strobe under the cabin.
    const domeGlass = new SphereGeometry(0.11, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    domeGlass.translate(0.34, section(-1.8).bottom + 0.02, -1.8);
    this.body.add(new Mesh(domeGlass, new MeshStandardNodeMaterial({ color: 0x0b0d10, roughness: 0.15, metalness: 0.2 })));
    const housings: BufferGeometry[] = [];
    const landingHousing = new CylinderGeometry(0.1, 0.1, 0.06, 18);
    landingHousing.translate(-0.34, section(-1.8).bottom + 0.01, -1.8);
    housings.push(landingHousing);
    this.body.add(new Mesh(mergeAll(housings), dark));
    const landingLens = new CircleGeometry(0.08, 18);
    landingLens.rotateX(Math.PI / 2);
    landingLens.translate(-0.34, section(-1.8).bottom - 0.021, -1.8);
    this.body.add(new Mesh(landingLens, emissive(0xfff2dc, this.landingLens.mul(12), 0x222222)));

    // Lights: red/green on the front ducts, white on the rear, a beacon on the roof, a strobe below.
    const navGlow = U.nightLights.mul(12).add(1.5);
    const nav = (hex: number, x: number, z: number) => {
      const housing = new SphereGeometry(0.075, 12, 8);
      housing.scale(1, 0.7, 1);
      housing.translate(x, D.ductY + 0.02, z);
      this.body.add(new Mesh(housing, emissive(hex, navGlow)));
    };
    const rimX = D.armX + D.ductRadius + 0.13;
    nav(0xff2010, -rimX, -D.armZ);
    nav(0x20ff40, rimX, -D.armZ);
    nav(0xffffff, -rimX, D.armZ);
    nav(0xffffff, rimX, D.armZ);
    const beacon = new SphereGeometry(0.06, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    beacon.translate(0, roofAt(0, 0.95) + 0.02, 0.95);
    this.body.add(new Mesh(beacon, emissive(0xff2a1a, this.beacon.mul(40).add(U.nightLights.mul(2)), 0x3a0a08)));
    const strobe = new SphereGeometry(0.06, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    strobe.translate(0, B.belly + 0.0, 0.3);
    this.body.add(new Mesh(strobe, emissive(0xffffff, this.strobe.mul(60))));
    // The strobe and the landing light are aimed down from the belly, so they light the deck
    // and the sea, not the drone itself or the cabin above them.
    this.strobeLight.position.set(0, B.belly - 0.1, 0.3);
    this.landingLight.position.set(-0.34, B.belly - 0.2, -1.8);
    Object.assign(this.strobeLight.userData, { aim: new Vector3(0, -1, 0), cone: 0.1 } satisfies AimedLight);
    Object.assign(this.landingLight.userData, { aim: new Vector3(0, -1, -0.5).normalize(), cone: 0.72 } satisfies AimedLight);
    this.cabinLight.position.set(0, B.roof - 0.2, 0.2);
    this.body.add(this.strobeLight, this.landingLight, this.cabinLight);

    this.body.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh && mesh !== glass && mesh.renderOrder < 16) {
        // The screens and small light lenses sit on opaque housings that cast their shadows.
        mesh.castShadow = !(mesh.material as MeshStandardNodeMaterial).emissiveNode;
        mesh.receiveShadow = true;
      }
    });
    return rotorArms;
  }

  /**
   * Places the drone. `ground` is the height of whatever solid surface lies under it (null
   * over open water); `occupied` lights the cabin and the instruments.
   */
  update(pose: DronePose, dt: number, ground: number | null, occupied: boolean, mode?: FlightMode) {
    this.pose = pose;
    this.time += dt;
    this.group.visible = pose.visible;
    if (!pose.visible) {
      U.washSea.value = 0;
      U.droneCabin.value.makeTranslation(0, -1e5, 0);
      this.spray.strength.value = 0;
      this.spray.mesh.visible = false;
      this.strobeLight.intensity = 0;
      this.landingLight.intensity = 0;
      this.cabinLight.intensity = 0;
      return;
    }
    const [x, y, z] = pose.position;
    this.group.position.set(x, y, z);
    this.group.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
    this.group.updateMatrixWorld();
    for (const [l, local] of [
      [this.strobeLight, STROBE_AIM],
      [this.landingLight, LANDING_AIM],
    ] as const) {
      (l.userData as AimedLight).aim!.copy(local).transformDirection(this.group.matrixWorld);
    }
    U.droneCabin.value.copy(this.group.matrixWorld).invert();

    // Rotors: blades blur into discs as they speed up.
    const rpm = Math.max(0, pose.rotor);
    this.angle += rpm * D.rotorHz * Math.PI * 2 * dt;
    const blur = smooth01((rpm - 0.12) / 0.3);
    this.discOpacity.value = blur;
    for (const p of this.props) {
      p.rotation.y = this.angle * p.userData.dir;
      (p.userData.blades as Mesh).visible = blur < 1;
      (p.userData.disc as Mesh).visible = blur > 0;
    }
    if (this.cabin.group.visible) this.cabin.update(pose, ground, occupied, mode);
    // Dim: night exposure runs up to 6×, and anything brighter blows the white shell out into a haze.
    this.cabinLight.intensity = occupied ? 0.3 : 0;

    // Beacon (double blink) and strobe flash whenever the motors run; the landing light near the ground at night.
    const running = rpm > 0.05;
    const c = this.time % 1.0;
    const flash = running && c < 0.07 ? 1 : 0;
    const bc = (this.time + 0.4) % 1.3;
    this.beacon.value = running && (bc < 0.07 || (bc > 0.2 && bc < 0.27)) ? 1 : 0;
    this.strobe.value = flash;
    this.strobeLight.intensity = flash * (2 + 25 * U.nightLights.value);
    const height = ground === null ? y : y - ground;
    const low = height < 60 && rpm > 0.5 && height > 0.4;
    const night = U.nightLights.value;
    this.landingLight.intensity = low ? 30 * night : 0;
    this.landingLens.value = low ? 0.1 + 0.9 * night : 0;

    // Rotor wash: spray on a deck below, flattening on the sea.
    // Idling on the pad moves no air worth seeing; the spray builds towards lift-off.
    const thrust = Math.max(0, Math.min(1, (rpm - 0.45) / 0.4));
    const deck = ground !== null && ground > 0.5 ? thrust * thrust * Math.max(0, Math.min(1, 1 - height / 12)) : 0;
    this.spray.center.value.set(x, ground ?? 0, z);
    this.spray.strength.value = deck;
    // At no strength it is 700 blended quads shaded to nothing, most of the time: the drone is parked.
    this.spray.mesh.visible = deck > 0;
    const lamps = this.sprayLamplight / Math.PI;
    this.spray.light.value.copy(U.ambient.value).addScalar(lamps);
    U.washCenter.value.set(x, z);
    U.washSea.value = ground === null || ground < 0.5 ? rpm * rpm * Math.max(0, Math.min(1, (26 - y) / 20)) : 0;
  }
}

// ================================================================ poses from the pilot

interface Sample {
  t: number;
  pose: DronePoseMsg;
}

/** Interpolates the drone poses a pilot streams through the server, like other people's avatars. */
export class DronePoses {
  private readonly samples: Sample[] = [];

  push(t: number, pose: DronePoseMsg) {
    const last = this.samples[this.samples.length - 1];
    if (last && t <= last.t) return;
    this.samples.push({ t, pose });
    if (this.samples.length > 40) this.samples.shift();
  }

  clear() {
    this.samples.length = 0;
  }

  get latest(): DronePoseMsg | null {
    return this.samples[this.samples.length - 1]?.pose ?? null;
  }

  sample(t: number): (DronePose & { grounded: boolean }) | null {
    const s = this.samples;
    if (s.length === 0) return null;
    let a = s[0];
    let b = s[0];
    if (t >= s[s.length - 1].t) a = b = s[s.length - 1];
    else if (t > s[0].t) {
      for (let i = 1; i < s.length; i++) {
        if (s[i].t >= t) {
          a = s[i - 1];
          b = s[i];
          break;
        }
      }
    }
    const u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
    const lerp = (x: number, y: number) => x + (y - x) * u;
    const p: Vec3 = [lerp(a.pose.p[0], b.pose.p[0]), lerp(a.pose.p[1], b.pose.p[1]), lerp(a.pose.p[2], b.pose.p[2])];
    return {
      visible: true,
      position: p,
      velocity: [...b.pose.v] as Vec3,
      yaw: lerpAngle(a.pose.yaw, b.pose.yaw, u),
      pitch: lerp(a.pose.pitch, b.pose.pitch),
      roll: lerp(a.pose.roll, b.pose.roll),
      rotor: lerp(a.pose.rotor, b.pose.rotor),
      altitude: altitudeOf(p),
      grounded: b.pose.grounded,
    };
  }
}

// ================================================================ this player's seat

const PILOT_DT = 1 / 120;
/** As far up or down as the view goes (rad), as in `Controls`. */
const VIEW_PITCH = Math.PI / 2 - 0.01;
const SEAT_NAMES = ['pilot', 'front passenger', 'rear left', 'rear right'];
const DRONE_NEWS: Partial<Record<DroneState['phase'], string>> = {
  approach: 'The drone is on its way back.',
  hold: 'The drone is holding off: please clear the helipad.',
  depart: 'The drone is lifting off.',
  return: 'The drone is flying itself back to the helipad.',
};

/** The drone as this browser shows it. */
export type ShownDrone = DronePose & { grounded: boolean };

/** The drone as far as this browser's player is concerned: boarding, flying, climbing out. */
export class DroneSeat {
  private readonly g: Game;
  /** The flight model, while this player is the pilot. */
  flight: DroneFlight | null = null;
  /** Flying home on its own, with the pilot looking around freely (relative to the drone). */
  autopilot: DroneAutopilot | null = null;
  private pilotAcc = 0;
  /**
   * Looking around from the pilot's seat (right mouse button held): the heading the drone
   * keeps meanwhile, and the pitch the view returns to when the button is let go.
   */
  private held: { yaw: number; pitch: number } | null = null;
  /**
   * How far the view still is from where the pilot steers, after they let the look-around
   * button go: it swings back by itself, and the stick and the mouse steer again meanwhile.
   */
  private readonly back = { yaw: 0, pitch: 0 };
  /** The seat this player sits in. */
  mine: number | null = null;
  /** The drone as the last frame drew it. */
  last: ShownDrone | null = null;
  /** Flight readings for chase view and seats with a restricted view of the panel. */
  readonly overlay = new FlightOverlay();

  constructor(g: Game) {
    this.g = g;
  }

  /** Takes over the drone's state and crew (from the server or the local schedule), with the news for the chat. */
  set(next: DroneState, nextCrew: Array<string | null>, announce: boolean) {
    const g = this.g;
    if (announce && next.phase !== g.droneState.phase) {
      if (next.phase === 'landed' && g.droneState.phase === 'descend') g.ui.addChat({ system: 'The drone has landed on the helipad.' });
      else if (next.phase === 'piloted') g.ui.addChat({ system: `${g.nameOf(nextCrew[0]) === 'you' ? 'You are' : `${g.nameOf(nextCrew[0])} is`} flying the drone.` });
      else if (DRONE_NEWS[next.phase]) g.ui.addChat({ system: DRONE_NEWS[next.phase]! });
    }
    if (next.phase !== 'piloted') g.dronePoses.clear();
    g.droneState = next;
    g.crew = nextCrew;
    this.sync();
  }

  /** The drone as this browser should show it right now. */
  current(now: number, renderT: number): ShownDrone {
    const g = this.g;
    const { dbg } = g.stage;
    if (this.flight) return { ...this.flight.pose, grounded: this.flight.grounded };
    if (g.droneState.phase === 'piloted') {
      const live = g.dronePoses.sample(renderT);
      if (live) return live;
    }
    const t = dbg.drone ? g.droneState.t0 + (dbg.droneT ?? 0) * 1000 + g.simTime * 1000 : now;
    return { ...dronePose(g.droneState, t), grounded: g.droneState.phase === 'landed' || g.droneState.phase === 'piloted' };
  }

  /** Sits the player down or stands them up when the crew list says their seat changed. */
  private sync() {
    const g = this.g;
    const { controls, sw } = g.stage;
    const seat = g.crew.indexOf(g.selfId);
    const next = seat < 0 ? null : seat;
    if (next === this.mine) return;
    const pose = this.last;
    if (next !== null) {
      // Sit down: the pilot looks where the drone points; passengers look relative to it.
      g.player.seated = true;
      if (next === 0) {
        this.flight = new DroneFlight(sw, g.droneState.from, g.droneState.padYaw);
        this.pilotAcc = 0;
        controls.yaw = g.droneState.padYaw;
      } else {
        controls.yaw = 0;
      }
      controls.pitch = DIMS.DRONE.boardingPitch;
      g.ui.addChat({ system: next === 0 ? 'You take the pilot’s seat. Space to lift off.' : `You take the ${SEAT_NAMES[next]} seat.` });
    } else {
      // Stood up (climbed out, or the server let us go): look the way we were looking.
      if (this.mine !== null && (this.mine > 0 || this.autopilot) && pose) controls.yaw += pose.yaw;
      this.autopilot = null;
      this.endLook();
      g.player.seated = false;
      this.flight?.dispose();
      this.flight = null;
    }
    this.mine = next;
  }

  board() {
    const g = this.g;
    if (g.online) {
      g.net.send({ type: 'board' });
      return;
    }
    const seat = g.localCrew.board(LOCAL_ID, { pilot: true });
    if (seat === 0) g.localDrone.takeControl(Date.now());
    this.set(g.localDrone.state, [...g.localCrew.seats], false);
  }

  /** A free spot beside the drone with a floor under it, for climbing out. */
  private exitSpot(pose: DronePose): Vec3 | null {
    const g = this.g;
    const { sw } = g.stage;
    const seat = DIMS.DRONE.seats[this.mine ?? 0];
    const side = seat[0] < 0 ? -1 : 1;
    const cands: Array<[number, number]> = [
      [side * 2.1, seat[2]],
      [-side * 2.1, seat[2]],
      [0, 3.4],
      [0, -3.7],
      [side * 2.1, 1.8],
      [-side * 2.1, -1.8],
    ];
    const c = Math.cos(pose.yaw);
    const s = Math.sin(pose.yaw);
    const capsule = new sw.R.Capsule((PLAYER.height - 2 * PLAYER.radius) / 2, PLAYER.radius);
    for (const [x, z] of cands) {
      const wx = pose.position[0] + x * c + z * s;
      const wz = pose.position[2] - x * s + z * c;
      const ground = g.ground([wx, pose.position[1] + 1.6, wz], 3.5);
      if (ground === null || Math.abs(ground - pose.position[1]) > 1.5) continue;
      const center = { x: wx, y: ground + PLAYER.height / 2 + 0.06, z: wz };
      const blocked = sw.world.intersectionWithShape(center, { x: 0, y: 0, z: 0, w: 1 }, capsule, undefined, undefined, undefined, undefined, (col) => {
        const i = sw.info.get(col.handle);
        return !!i && i.kind !== 'drone';
      });
      if (!blocked) return [wx, ground, wz];
    }
    return null;
  }

  climbOut(pose: ShownDrone) {
    const g = this.g;
    const { controls } = g.stage;
    if (!pose.grounded) return;
    const spot = this.exitSpot(pose);
    if (!spot) {
      g.ui.addChat({ system: 'No room to climb out here.' });
      return;
    }
    const wasPilot = this.mine === 0;
    const yawNow = this.viewYaw(pose);
    if (g.online) g.net.send({ type: 'unboard', p: spot });
    // Leave locally straight away; the server agrees or corrects.
    const seats = g.crew.map((id) => (id === g.selfId ? null : id));
    if (!g.online) {
      g.localCrew.leave(LOCAL_ID);
      if (wasPilot) g.localDrone.release(Date.now(), pose.position, pose.yaw, true);
    }
    const next = g.online ? { ...g.droneState, ...(wasPilot ? { phase: 'landed' as const, from: pose.position, padYaw: pose.yaw, fromYaw: pose.yaw } : {}) } : g.localDrone.state;
    this.set(next, seats, false);
    controls.yaw = yawNow;
    g.player.teleport(spot);
  }

  /** Where the seated player looks: the pilot steers with the view, everyone else looks around the cabin. */
  viewYaw(pose: DronePose) {
    const { controls } = this.g.stage;
    return this.mine === 0 && !this.autopilot ? controls.yaw + this.back.yaw : pose.yaw + controls.yaw;
  }

  /** How far up or down the seated player looks. */
  viewPitch() {
    return Math.max(-VIEW_PITCH, Math.min(VIEW_PITCH, this.g.stage.controls.pitch + this.back.pitch));
  }

  private endLook() {
    this.held = null;
    this.back.yaw = 0;
    this.back.pitch = 0;
  }

  /** H in the pilot's seat: fly home and land on the helipad, or hand the controls back. */
  private toggleAutopilot() {
    const g = this.g;
    const { controls, sw } = g.stage;
    if (!this.flight) return;
    if (this.autopilot) {
      this.stopAutopilot('Autopilot off: you have the controls.');
      return;
    }
    const p = this.flight.pose;
    if (this.flight.grounded && Math.hypot(p.position[0] - DIMS.DRONE.pad[0], p.position[2] - DIMS.DRONE.pad[2]) < 2.5) {
      g.ui.addChat({ system: 'You are already on the helipad.' });
      return;
    }
    this.autopilot = new DroneAutopilot(p.position, (a, b) => droneClearPath(sw, a, b));
    // The view stops steering: keep looking the same way, now relative to the drone.
    controls.yaw += this.back.yaw - this.flight.yaw;
    controls.pitch = this.viewPitch();
    this.endLook();
    g.ui.addChat({ system: 'Autopilot on: flying home to the helipad.' });
  }

  private stopAutopilot(message: string | null) {
    if (!this.autopilot || !this.flight) return;
    this.autopilot = null;
    this.g.stage.controls.yaw += this.flight.yaw;
    if (message) this.g.ui.addChat({ system: message });
  }

  /**
   * The heading the stick flies by: where the pilot looks. While they hold the look-around
   * button the drone keeps the heading it had, and the view is free. Let go, and the view
   * steers again at once, from that heading: what is left of the look aside swings back by
   * itself, so turning meanwhile turns the drone and not only the view.
   */
  private steer(looking: boolean, dt: number) {
    const { controls } = this.g.stage;
    const back = this.back;
    if (looking) {
      // Looking again before the view was back: go on from where it is.
      controls.yaw += back.yaw;
      controls.pitch = this.viewPitch();
      back.yaw = 0;
      back.pitch = 0;
      this.held ??= { yaw: controls.yaw, pitch: controls.pitch };
      return this.held.yaw;
    }
    if (this.held) {
      let dy = (controls.yaw - this.held.yaw) % (Math.PI * 2);
      if (dy > Math.PI) dy -= Math.PI * 2;
      if (dy < -Math.PI) dy += Math.PI * 2;
      back.yaw = dy;
      back.pitch = controls.pitch - this.held.pitch;
      controls.yaw = this.held.yaw;
      controls.pitch = this.held.pitch;
      this.held = null;
    }
    const k = Math.abs(back.yaw) + Math.abs(back.pitch) < 0.004 ? 1 : Math.min(1, dt * 9);
    back.yaw -= back.yaw * k;
    back.pitch -= back.pitch * k;
    return controls.yaw;
  }

  /** One frame in the pilot's seat: the stick or the autopilot flies the drone, in fixed steps. */
  pilot(dt: number, input: ReturnType<Controls['sampleFlight']>) {
    const g = this.g;
    const flight = this.flight;
    if (!flight) return;
    if (input.home) this.toggleAutopilot();
    else if (this.autopilot && Math.abs(input.forward) + Math.abs(input.right) + Math.abs(input.up) > 0.05) this.stopAutopilot('You have the controls.');
    const stick = this.autopilot ? input : { ...input, yaw: this.steer(input.look, dt) };
    // It waits above the pad while anyone (not aboard) stands on the landing circle.
    const padBusy = this.autopilot ? padOccupied(g.stage.avatars.standing((id) => g.crew.includes(id))) : false;
    this.pilotAcc += dt;
    let steps = 0;
    while (this.pilotAcc >= PILOT_DT && steps < 12) {
      flight.step(this.autopilot ? this.autopilot.step(flight, PILOT_DT, padBusy) : stick, PILOT_DT);
      this.pilotAcc -= PILOT_DT;
      steps++;
    }
    if (this.autopilot?.stage === 'landed') this.stopAutopilot('Landed on the helipad. E to climb out.');
    else if (this.autopilot?.stage === 'stuck') this.stopAutopilot('The autopilot cannot find a way home from here: you have the controls.');
    if (!g.online) g.localDrone.track(flight.pose.position, flight.yaw);
  }
}

// ================================================================ sound

/** The rotors as the listener hears them: a loop on the sound engine, placed at the drone. */
export class DroneSound {
  private readonly sound: SoundEngine;
  private voice: LoopVoice | null = null;

  constructor(sound: SoundEngine) {
    this.sound = sound;
  }

  /**
   * Both views aboard the drone travel with its rotors. Only the cabin muffles them.
   */
  set(pose: DronePose | null, aboard: boolean, inCabin: boolean) {
    const sound = this.sound;
    sound.cabin.inside = inCabin;
    const t = sound.now;
    if (t === null) return;
    sound.cabin.slipstream = aboard && pose ? Math.hypot(...pose.velocity) : 0;
    if (!pose || !pose.visible || pose.rotor < 0.01) {
      if (this.voice) setTarget(this.voice.gain.gain, 0, t, 0.4);
      return;
    }
    this.voice ??= sound.loopVoice('drone-loop.flac', 14);
    const v = this.voice;
    if (!v) return;
    const [x, y, z] = pose.position;
    const lx = x - sound.listenerPos[0];
    const ly = y + 1.5 - sound.listenerPos[1];
    const lz = z - sound.listenerPos[2];
    const dist = Math.max(1, Math.hypot(lx, ly, lz));
    // Doppler from the speed along the line of sight (positive = receding).
    const vr = aboard ? 0 : (pose.velocity[0] * lx + pose.velocity[1] * ly + pose.velocity[2] * lz) / dist;
    const doppler = SPEED_OF_SOUND / (SPEED_OF_SOUND + Math.max(-150, Math.min(150, vr)));
    const rpm = Math.max(0, pose.rotor);
    setTarget(v.src.playbackRate, Math.max(0.3, (0.55 + 0.5 * rpm) * doppler), t, 0.08);
    // Heard from a room it is outside the walls: down, and without its highs.
    const walls = sound.indoors && !aboard;
    setTarget(v.gain.gain, Math.min(1.2, rpm * rpm * 1.1) * (inCabin ? 0.55 : walls ? INDOORS.level : 1), t, 0.15);
    // Air absorbs the highs over distance; the cabin muffles them for whoever sits inside.
    const air = Math.max(500, 15000 * Math.exp(-dist / 380));
    setTarget(v.filter.frequency, inCabin ? 1800 : walls ? Math.min(air, 900) : air, t, 0.1);
    sound.place(v.panner, x, y + 1.5, z);
  }
}

// ================================================================ flight overlay

const AUTOPILOT_STAGE: Partial<Record<AutopilotStage, string>> = {
  climb: 'Climbing clear',
  cruise: 'Flying home',
  hold: 'Holding: helipad occupied',
  descend: 'Landing on the helipad',
};

/** What the flight overlay shows. */
export interface FlightReadout {
  pilot: boolean;
  mode: FlightMode;
  altitude: number;
  ground: number | null;
  speed: number;
  climb: number;
  heading: number;
  /** Body attitude (radians) for the horizon. */
  pitch: number;
  roll: number;
  /** Rotor speed as a fraction of hover rpm. */
  rotor: number;
  grounded: boolean;
  /** Rotors coming up to speed for a lift-off. */
  spooling: boolean;
  seats: string;
  /** Flying itself home: what it is doing and how far it has to go (m). */
  autopilot: { stage: string; distance: number } | null;
  /** Standing on the helipad (nowhere to fly home to). */
  atPad: boolean;
}

/** The readout for this player's seat, from the drone as this frame shows it (`under`: the ground below it). */
export function flightReadout(g: Game, pose: ShownDrone, under: number | null, mode: FlightMode): FlightReadout {
  const seat = g.seat;
  return {
    pilot: seat.mine === 0,
    mode,
    altitude: pose.position[1],
    ground: under === null ? null : pose.position[1] - under,
    speed: Math.hypot(pose.velocity[0], pose.velocity[2]),
    climb: pose.velocity[1],
    heading: (-pose.yaw * 180) / Math.PI,
    pitch: pose.pitch,
    roll: pose.roll,
    rotor: pose.rotor,
    grounded: pose.grounded,
    spooling: !!seat.flight?.spooling,
    seats: `Pilot: ${g.nameOf(g.crew[0]) ?? 'nobody'} · ${g.crew.filter(Boolean).length} aboard`,
    autopilot: seat.autopilot ? { stage: AUTOPILOT_STAGE[seat.autopilot.stage] ?? 'Autopilot', distance: seat.autopilot.distanceHome(pose.position) } : null,
    atPad: pose.grounded && Math.hypot(pose.position[0] - D.pad[0], pose.position[2] - D.pad[2]) < 2.5,
  };
}

/** Chase instruments and the compact in-cabin fallback for a clipped or obstructed panel. */
export class FlightOverlay {
  /** The overlay's element, for the HUD to hold. */
  readonly root = el('div', { class: 'oh-flight' });
  private built: {
    values: HTMLElement[];
    hint: HTMLElement;
    mode: string;
    ap: HTMLElement;
    apStage: HTMLElement;
    apDistance: HTMLElement;
    horizon: HTMLElement;
    state: HTMLElement;
    rotorBar: HTMLElement;
    attitude: string;
    rotor: number;
    flightState: string;
  } | null = null;

  constructor() {
    this.root.hidden = true;
    // Wrapped controls and autopilot status change the height independently
    // of the viewport. Reserve just that much space for the chat above them.
    new ResizeObserver(([entry]) => {
      this.root.parentElement?.style.setProperty('--flight-height', `${entry.contentRect.height}px`);
    }).observe(this.root);
  }

  /** The readout to show, or null to hide the overlay. Runs every frame. */
  set(f: FlightReadout | null, summary = false) {
    if (!f) {
      if (!this.root.hidden) this.root.hidden = true;
      return;
    }
    if (!this.built) {
      const gauges = el('div', { class: 'oh-gauges oh-glass' });
      // Attitude indicator: a round window on the horizon, which banks and slides with the cabin.
      const horizon = el('div', { class: 'oh-horizon__disc' }, el('div', { class: 'oh-horizon__sky' }), el('div', { class: 'oh-horizon__line' }), el('div', { class: 'oh-horizon__ticks' }));
      const state = el('span', { class: 'oh-horizon__state' }, '');
      const rotorBar = el('i', {});
      const horizonBox = el(
        'div',
        { class: 'oh-gauge oh-gauge--horizon' },
        el('div', { class: 'oh-horizon' }, horizon, el('div', { class: 'oh-horizon__wings', 'aria-hidden': 'true' })),
        el('div', { class: 'oh-horizon__side' }, state, el('span', { class: 'oh-rotor' }, el('span', { class: 'oh-rotor__track' }, rotorBar), el('span', { class: 'oh-rotor__label' }, 'RPM'))),
      );
      gauges.append(horizonBox);
      const values: HTMLElement[] = [];
      for (const [label, unit] of [
        ['ALT', 'm'],
        ['AGL', 'm'],
        ['SPD', 'km/h'],
        ['V/S', 'm/s'],
        ['HDG', '°'],
      ]) {
        const v = el('span', {});
        values.push(v);
        gauges.append(el('div', { class: 'oh-gauge' }, el('span', { class: 'oh-gauge__label' }, label), el('span', { class: 'oh-gauge__value' }, v, el('span', { class: 'oh-gauge__unit' }, unit))));
      }
      const hint = el('div', { class: 'oh-flight__hint oh-glass' });
      const apStage = el('span', {});
      const apDistance = el('span', { class: 'oh-autopilot__dist' });
      const ap = el('div', { class: 'oh-autopilot oh-glass', role: 'status' }, el('span', { class: 'oh-autopilot__dot', 'aria-hidden': 'true' }), el('b', {}, 'Autopilot'), apStage, apDistance);
      ap.hidden = true;
      this.root.append(ap, gauges, hint);
      this.built = { values, hint, mode: '', ap, apStage, apDistance, horizon, state, rotorBar, attitude: '', rotor: -1, flightState: '' };
    }
    if (this.root.hidden) this.root.hidden = false;
    this.root.classList.toggle('oh-flight--summary', summary);
    const b = this.built;
    const [alt, agl, spd, vs, hdg] = b.values;
    setText(alt, String(Math.round(f.altitude)));
    setText(agl, f.ground === null ? '—' : Math.max(0, f.ground).toFixed(1));
    setText(spd, String(Math.round(f.speed * 3.6)));
    setText(vs, `${f.climb >= 0 ? '+' : ''}${f.climb.toFixed(1)}`);
    setText(hdg, String(((Math.round(f.heading) % 360) + 360) % 360).padStart(3, '0'));
    // Horizon: nose up slides the line down; a right bank (roll < 0) tilts it anticlockwise.
    const rollDeg = (f.roll * 180) / Math.PI;
    const pitchPx = Math.max(-26, Math.min(26, (f.pitch * 180) / Math.PI * 1.6));
    const attitude = `${rollDeg.toFixed(1)}|${pitchPx.toFixed(1)}`;
    if (attitude !== b.attitude) {
      b.attitude = attitude;
      b.horizon.style.transform = `rotate(${rollDeg.toFixed(1)}deg) translateY(${pitchPx.toFixed(1)}px)`;
    }
    const rotor = Math.round(Math.min(1, Math.max(0, f.rotor)) * 100);
    if (rotor !== b.rotor) {
      b.rotor = rotor;
      b.rotorBar.style.width = `${rotor}%`;
    }
    const flightState = f.mode;
    if (flightState !== b.flightState) {
      b.flightState = flightState;
      setText(b.state, flightState);
      b.state.dataset.state = flightState.toLowerCase();
    }
    if (f.autopilot) {
      setText(b.apStage, f.autopilot.stage);
      const d = f.autopilot.distance;
      setText(b.apDistance, d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`);
    }
    reveal(b.ap, !!f.autopilot);
    const mode = `${f.pilot}|${f.grounded}|${f.spooling}|${f.seats}|${!!f.autopilot}|${f.atPad}`;
    if (mode !== b.mode) {
      b.mode = mode;
      const home: Array<[string | null, string]> = f.atPad ? [] : [['H', 'fly home']];
      const view: [string | null, string] = ['V', 'view'];
      const items: Array<[string | null, string]> = f.pilot
        ? f.autopilot
          ? [['H', 'take over'], [null, 'or move the stick'], [null, 'Mouse looks around'], view]
          : f.grounded
            ? [['Space', f.spooling ? 'hold to lift off' : 'lift off'], ...home, ['E', 'climb out'], view]
            : [['W A S D', 'fly'], [null, 'Mouse steers'], ['Right\u00a0mouse', 'look around'], ['Space', 'climb'], ['Shift / C', 'descend'], ...home, view]
        : f.grounded
          ? [['E', 'climb out'], view]
          : [[null, 'Riding along · look around with the mouse'], view];
      b.hint.replaceChildren(el('span', { class: 'oh-flight__seat' }, f.seats), ...items.map(([k, label]) => el('span', {}, k ? keys(k) : null, label)));
    }
  }
}
