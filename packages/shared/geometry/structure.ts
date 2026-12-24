import { tubeGeometry, type Vec3 } from './fittings.ts';
import {
  BoxGeometry,
  type BufferGeometry,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MaterialSet } from './finishes.ts';

type MaterialId = keyof MaterialSet;
export interface Rect { x0: number; x1: number; z0: number; z1: number }

/** Subtracts axis-aligned holes from a rectangle, returning disjoint rectangles. */
export function subtractRects(outer: Rect, holes: Rect[]): Rect[] {
  const clipped = holes
    .map((h) => ({
      x0: Math.max(h.x0, outer.x0),
      x1: Math.min(h.x1, outer.x1),
      z0: Math.max(h.z0, outer.z0),
      z1: Math.min(h.z1, outer.z1),
    }))
    .filter((h) => h.x1 > h.x0 && h.z1 > h.z0);
  const xs = [...new Set([outer.x0, outer.x1, ...clipped.flatMap((h) => [h.x0, h.x1])])].sort(
    (a, b) => a - b,
  );
  const out: Rect[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    const mid = (x0 + x1) / 2;
    const blocks = clipped
      .filter((h) => h.x0 <= mid && h.x1 >= mid)
      .map((h) => [h.z0, h.z1] as const)
      .sort((a, b) => a[0] - b[0]);
    let z = outer.z0;
    for (const [b0, b1] of blocks) {
      if (b0 > z) out.push({ x0, x1, z0: z, z1: b0 });
      z = Math.max(z, b1);
    }
    if (z < outer.z1) out.push({ x0, x1, z0: z, z1: outer.z1 });
  }
  // Merge vertically adjacent strips with identical z spans to keep the count low.
  const merged: Rect[] = [];
  for (const r of out) {
    const prev = merged.find(
      (m) => Math.abs(m.x1 - r.x0) < 1e-9 && Math.abs(m.z0 - r.z0) < 1e-9 && Math.abs(m.z1 - r.z1) < 1e-9,
    );
    if (prev) prev.x1 = r.x1;
    else merged.push({ ...r });
  }
  return merged;
}

export function rectsOverlap(a: Rect, b: Rect, pad = 0): boolean {
  return a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.z0 < b.z1 + pad && a.z1 > b.z0 - pad;
}

const UP = new Vector3(0, 1, 0);
const tmpM = new Matrix4();
const tmpQ = new Quaternion();
const tmpV = new Vector3();
const tmpS = new Vector3(1, 1, 1);

class GeometryBins {
  private readonly bins = new Map<MaterialId, BufferGeometry[]>();
  add(material: MaterialId, g: BufferGeometry) {
    const list = this.bins.get(material) ?? [];
    list.push(g);
    this.bins.set(material, list);
  }
  build(materials: MaterialSet): Group {
    const group = new Group();
    for (const [id, list] of this.bins) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new Mesh(merged, materials[id]);
      mesh.name = `structure-${id}`;
      mesh.castShadow = id !== 'glass' && id !== 'glassThin' && id !== 'net';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
}

/** Box spanning a→b (center line) with the given cross-section; local Y stays vertical. */
function orientedBox(a: Vec3, b: Vec3, height: number, width: number): BufferGeometry {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  const g = new BoxGeometry(len, height, width);
  const yaw = Math.atan2(dz, dx);
  const pitch = Math.atan2(dy, Math.hypot(dx, dz));
  tmpQ.setFromAxisAngle(UP, -yaw);
  const qp = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), pitch);
  tmpQ.multiply(qp);
  tmpM.compose(tmpV.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), tmpQ, tmpS);
  g.applyMatrix4(tmpM);
  return g;
}

function ibeam(bins: GeometryBins, el: { a: Vec3; b: Vec3; depth: number; width: number; material: MaterialId }) {
  const tf = Math.max(0.03, el.depth * 0.07);
  const tw = Math.max(0.02, el.width * 0.08);
  const up = (v: Vec3, dy: number): Vec3 => [v[0], v[1] + dy, v[2]];
  const off = el.depth / 2 - tf / 2;
  bins.add(el.material, orientedBox(up(el.a, off), up(el.b, off), tf, el.width));
  bins.add(el.material, orientedBox(up(el.a, -off), up(el.b, -off), tf, el.width));
  bins.add(el.material, orientedBox(el.a, el.b, el.depth - 2 * tf, tw));
}

function stair(bins: GeometryBins, el: { bottom: Vec3; top: Vec3; width: number; risers: number; material: MaterialId }) {
  const { bottom, top, width, risers } = el;
  const dx = top[0] - bottom[0];
  const dz = top[2] - bottom[2];
  const run = Math.hypot(dx, dz);
  const ux = dx / run;
  const uz = dz / run;
  const rise = top[1] - bottom[1];
  const going = run / risers;
  const yaw = Math.atan2(dz, dx);
  const rot = new Quaternion().setFromAxisAngle(UP, -yaw);
  for (let i = 0; i < risers; i++) {
    const t = (i + 0.5) / risers;
    const y = bottom[1] + (rise * (i + 1)) / risers - 0.02;
    const g = new BoxGeometry(going + 0.04, 0.04, width - 0.04);
    tmpM.compose(tmpV.set(bottom[0] + ux * run * t, y, bottom[2] + uz * run * t), rot, tmpS);
    g.applyMatrix4(tmpM);
    bins.add(el.material, g);
  }
  // Stringers on both sides.
  const sx = -uz * (width / 2);
  const sz = ux * (width / 2);
  for (const s of [-1, 1]) {
    const a: Vec3 = [bottom[0] + sx * s, bottom[1] - 0.05, bottom[2] + sz * s];
    const b: Vec3 = [top[0] + sx * s, top[1] - 0.05, top[2] + sz * s];
    bins.add('steelYellow', orientedBox(a, b, 0.28, 0.025));
  }
}

function rail(bins: GeometryBins, el: { height: number; points: Vec3[]; material: MaterialId; guardHeight: number }) {
  const h = el.height;
  const pts = el.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    const len = Math.hypot(q[0] - p[0], q[2] - p[2]);
    if (len < 1e-3) continue;
    const level = Math.abs(p[1] - q[1]) < 0.01;
    const guard = level ? el.guardHeight : 0;
    const posts = Math.max(1, Math.ceil(len / 1.8));
    for (let k = 0; k <= posts; k++) {
      if (k === 0 && i > 0) continue; // shared corner post
      const t = k / posts;
      const x = p[0] + (q[0] - p[0]) * t;
      const y = p[1] + (q[1] - p[1]) * t;
      const z = p[2] + (q[2] - p[2]) * t;
      bins.add(el.material, tubeGeometry([x, y, z], [x, y + h + guard, z], 0.024, 8));
    }
    bins.add(el.material, tubeGeometry([p[0], p[1] + h, p[2]], [q[0], q[1] + h, q[2]], 0.026, 10));
    bins.add(el.material, tubeGeometry([p[0], p[1] + h * 0.5, p[2]], [q[0], q[1] + h * 0.5, q[2]], 0.018, 8));
    if (level) {
      bins.add(el.material, orientedBox([p[0], p[1] + 0.06, p[2]], [q[0], q[1] + 0.06, q[2]], 0.1, 0.008));
    }
    if (guard > 0) {
      bins.add('glassThin', orientedBox([p[0], p[1] + h + guard / 2, p[2]], [q[0], q[1] + h + guard / 2, q[2]], guard, 0.012));
      bins.add(el.material, tubeGeometry([p[0], p[1] + h + guard, p[2]], [q[0], q[1] + h + guard, q[2]], 0.014, 8));
    }
  }
}

/** A drawing in local meters, merged by part and finish. No physics or placement data. */
export class Structure {
  private readonly parts = new Map<string, GeometryBins>();

  private readonly batch: boolean;

  constructor({ batch = false } = {}) {
    this.batch = batch;
  }

  private part(name: string) {
    if (this.batch) name = 'structure';
    let bins = this.parts.get(name);
    if (!bins) this.parts.set(name, bins = new GeometryBins());
    return bins;
  }

  box(kind: string, center: Vec3, size: Vec3, material: MaterialId) {
    this.part(kind).add(material, new BoxGeometry(...size).translate(...center));
  }

  boxMinMax(kind: string, min: Vec3, max: Vec3, material: MaterialId) {
    this.box(kind, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
      [max[0] - min[0], max[1] - min[1], max[2] - min[2]], material);
  }

  slab(kind: string, rect: Rect, holes: Rect[], top: number, thickness: number, material: MaterialId) {
    for (const r of subtractRects(rect, holes)) {
      this.boxMinMax(kind, [r.x0, top - thickness, r.z0], [r.x1, top, r.z1], material);
    }
  }

  tube(kind: string, a: Vec3, b: Vec3, radius: number, material: MaterialId = 'steelYellow') {
    this.part(kind).add(material, tubeGeometry(a, b, radius));
  }

  beam(kind: string, a: Vec3, b: Vec3, depth: number, width: number, material: MaterialId = 'steelYellow') {
    ibeam(this.part(kind), { a, b, depth, width, material });
  }

  stair(kind: string, bottom: Vec3, top: Vec3, width: number, risers: number) {
    stair(this.part(kind), { bottom, top, width, risers, material: 'grating' });
  }

  rail(kind: string, points: Vec3[], { height = 1.1, glass = true, guardHeight = 0.3 } = {}) {
    rail(this.part(kind), { points, height, guardHeight: glass ? guardHeight : 0, material: 'steelYellow' });
  }

  build(materials: MaterialSet) {
    if (this.batch) {
      const bins = this.parts.get('structure');
      this.parts.clear();
      return bins?.build(materials) ?? new Group();
    }
    const group = new Group();
    for (const [kind, bins] of this.parts) {
      const part = bins.build(materials);
      part.name = kind;
      group.add(part);
    }
    this.parts.clear();
    return group;
  }
}
