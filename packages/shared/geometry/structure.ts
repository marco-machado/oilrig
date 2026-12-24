import { type Rect, type StructureFinish, subtractRects } from '@oilrig/model-api';
import { Fittings, tubeGeometry, type Vec3 } from './fittings.ts';
import { BoxGeometry, type BufferGeometry, Group, type Material, Matrix4, Quaternion, Vector3 } from 'three/webgpu';

export type { StructureFinish };
type Quat = readonly [number, number, number, number];

const UP = new Vector3(0, 1, 0);
const tmpM = new Matrix4();
const tmpQ = new Quaternion();
const tmpV = new Vector3();
const tmpS = new Vector3(1, 1, 1);

type Add = (finish: StructureFinish, geometry: BufferGeometry) => void;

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

function ibeam(add: Add, el: { a: Vec3; b: Vec3; depth: number; width: number; material: StructureFinish }) {
  const tf = Math.max(0.03, el.depth * 0.07);
  const tw = Math.max(0.02, el.width * 0.08);
  const up = (v: Vec3, dy: number): Vec3 => [v[0], v[1] + dy, v[2]];
  const off = el.depth / 2 - tf / 2;
  add(el.material, orientedBox(up(el.a, off), up(el.b, off), tf, el.width));
  add(el.material, orientedBox(up(el.a, -off), up(el.b, -off), tf, el.width));
  add(el.material, orientedBox(el.a, el.b, el.depth - 2 * tf, tw));
}

function stair(add: Add, el: { bottom: Vec3; top: Vec3; width: number; risers: number; material: StructureFinish }) {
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
    add(el.material, g);
  }
  // Stringers on both sides.
  const sx = -uz * (width / 2);
  const sz = ux * (width / 2);
  for (const s of [-1, 1]) {
    const a: Vec3 = [bottom[0] + sx * s, bottom[1] - 0.05, bottom[2] + sz * s];
    const b: Vec3 = [top[0] + sx * s, top[1] - 0.05, top[2] + sz * s];
    add('steelYellow', orientedBox(a, b, 0.28, 0.025));
  }
}

function rail(add: Add, el: { height: number; points: Vec3[]; material: StructureFinish; guardHeight: number }) {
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
      add(el.material, tubeGeometry([x, y, z], [x, y + h + guard, z], 0.024, 8));
    }
    add(el.material, tubeGeometry([p[0], p[1] + h, p[2]], [q[0], q[1] + h, q[2]], 0.026, 10));
    add(el.material, tubeGeometry([p[0], p[1] + h * 0.5, p[2]], [q[0], q[1] + h * 0.5, q[2]], 0.018, 8));
    if (level) {
      add(el.material, orientedBox([p[0], p[1] + 0.06, p[2]], [q[0], q[1] + 0.06, q[2]], 0.1, 0.008));
    }
    if (guard > 0) {
      add('glassThin', orientedBox([p[0], p[1] + h + guard / 2, p[2]], [q[0], q[1] + h + guard / 2, q[2]], guard, 0.012));
      add(el.material, tubeGeometry([p[0], p[1] + h + guard, p[2]], [q[0], q[1] + h + guard, q[2]], 0.014, 8));
    }
  }
}

interface RailOptions {
  height?: number;
  /** Tops the rail with a strip of glass, where it is level. */
  glass?: boolean;
  guardHeight?: number;
  material?: StructureFinish;
}

/**
 * A drawing in meters, one mesh per finish. It fills the collector it is given, or `build` returns
 * a group for each kind of part. No physics or placement data.
 */
export class Structure {
  private readonly finishes: Readonly<Record<StructureFinish, Material>>;
  private readonly into?: Fittings;
  private readonly kinds = new Map<string, Fittings>();
  /** The kinds that are railings. */
  readonly rails = new Set<string>();

  constructor(finishes: Readonly<Record<StructureFinish, Material>>, into?: Fittings) {
    this.finishes = finishes;
    this.into = into;
  }

  private part(kind: string): Add {
    let parts = this.into ?? this.kinds.get(kind);
    if (!parts) this.kinds.set(kind, parts = new Fittings());
    return (finish, geometry) => parts.add(this.finishes[finish], geometry);
  }

  box(kind: string, center: Vec3, size: Vec3, material: StructureFinish, rotation?: Quat) {
    const g = new BoxGeometry(...size);
    if (rotation) g.applyQuaternion(tmpQ.set(...rotation));
    this.part(kind)(material, g.translate(...center));
  }

  boxMinMax(kind: string, min: Vec3, max: Vec3, material: StructureFinish) {
    this.box(kind, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
      [max[0] - min[0], max[1] - min[1], max[2] - min[2]], material);
  }

  slab(kind: string, rect: Rect, holes: Rect[], top: number, thickness: number, material: StructureFinish) {
    for (const r of subtractRects(rect, holes)) {
      this.boxMinMax(kind, [r.x0, top - thickness, r.z0], [r.x1, top, r.z1], material);
    }
  }

  tube(kind: string, a: Vec3, b: Vec3, radius: number, material: StructureFinish = 'steelYellow') {
    this.part(kind)(material, tubeGeometry(a, b, radius));
  }

  beam(kind: string, a: Vec3, b: Vec3, depth: number, width: number, material: StructureFinish = 'steelYellow') {
    ibeam(this.part(kind), { a, b, depth, width, material });
  }

  /** `material` is the treads'. The stringers are always yellow steel. */
  stair(kind: string, bottom: Vec3, top: Vec3, width: number, risers: number, material: StructureFinish = 'grating') {
    stair(this.part(kind), { bottom, top, width, risers, material });
  }

  rail(kind: string, points: Vec3[], { height = 1.1, glass = true, guardHeight = 0.3, material = 'steelYellow' }: RailOptions = {}) {
    this.rails.add(kind);
    rail(this.part(kind), { points, height, guardHeight: glass ? guardHeight : 0, material });
  }

  build() {
    const group = new Group();
    for (const [kind, parts] of this.kinds) group.add(parts.build(kind));
    this.kinds.clear();
    return group;
  }
}
