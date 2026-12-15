import { BufferAttribute, BufferGeometry, type MeshPhysicalNodeMaterial, Vector3 } from 'three/webgpu';
import { output, vec4 } from 'three/tsl';
import { type Lighting } from './lighting.ts';
import { piping } from '@oilrig/geometry';
import { OR04 } from './dims.ts';

// The OR-04's fuselage as a loft: its cross-sections, the shell and glass cut from them, and
// the measurements the cabin fittings are trimmed to.

const B = OR04.body;

/** Where the glass is, in the body frame (heights above the skids, stations along z). */
export const GLASS = {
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
export function sillAt(z: number) {
  if (z >= GLASS.aPillar) return GLASS.sill;
  return lerp(GLASS.sill, GLASS.noseSill, smooth01((GLASS.aPillar - z) / (GLASS.aPillar - B.nose)));
}
/** Vertical position of the widest line of the fuselage, as a fraction of its height. */
const SHOULDER = 0.45;
const N_TOP = 2.4;
const N_BOT = 3.3;

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth01 = (v: number) => {
  const u = clamp01(v);
  return u * u * (3 - 2 * u);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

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
export function halfWidthAt(y: number, z: number) {
  const s = section(z);
  const up = y >= s.yc;
  const h = up ? s.top - s.yc : s.yc - s.bottom;
  const t = Math.abs(y - s.yc) / Math.max(h, 1e-6);
  if (t >= 1) return 0;
  const n = exponentAt(s, up ? Math.PI / 2 : -Math.PI / 2);
  return s.w * Math.pow(1 - Math.pow(t, n), 1 / n);
}

/** Height of the roof at (x, z). */
export function roofAt(x: number, z: number) {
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

/** Give the pearl a longer highlight roll-off before bloom. Each channel
 * retains a gradient even in direct sunset light. Leave shadows unchanged. */
export function pearlHighlights(m: MeshPhysicalNodeMaterial, U: Lighting) {
  const brightness = output.rgb.mul(U.exposure).div(0.38);
  m.outputNode = vec4(output.rgb.mul(brightness.max(1).pow(-0.68)), output.a);
}
