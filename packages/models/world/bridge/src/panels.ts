import { BoxGeometry, type BufferGeometry, Group, type Material, Mesh, MeshStandardNodeMaterial, Vector3 } from 'three/webgpu';
import { color, fract, positionLocal, smoothstep, vec2 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tubeGeometry, type Vec3 } from '@oilrig/geometry';
import type { FinishState, MaterialSet } from '@oilrig/geometry/finishes';

/** Can be passed directly to the corresponding door sound. Position is in world space. */
export interface DoorMove {
  id: string;
  type: 'slide' | 'reverse';
  position: Vec3;
  seconds: number;
}

export interface Door {
  id: string;
  center: Vec3;
  size: Vec3;
  outward: readonly [number, number];
}

/** How long a door takes to slide open or shut (s): open before someone running reaches it. */
const SLIDE = 0.6;

/** Etched dot band on the glass (the safety marking real glass doors carry at eye level). */
function etchMaterial(alongX: boolean) {
  const m = new MeshStandardNodeMaterial({ color: 0xeef2f2, roughness: 0.6, metalness: 0 });
  const u = alongX ? positionLocal.x : positionLocal.z;
  const cell = fract(vec2(u, positionLocal.y).div(0.022)).sub(0.5);
  m.opacityNode = smoothstep(0.36, 0.3, cell.length());
  m.alphaTest = 0.5;
  return m;
}

/** The moving panel and stationary threshold, in the same local frame as the glazing. */
export function slidingDoor(def: Door, materials: MaterialSet, state: FinishState) {
  const group = new Group();
  group.name = def.id;
  const header = new MeshStandardNodeMaterial({ color: 0x1a1b1d, roughness: 0.4 });
  header.emissiveNode = color(0xffe0b0).mul(state.nightLights.mul(7).add(0.8));
  const mat = new MeshStandardNodeMaterial({ color: 0x2f2a25, roughness: 1 });
  const bronzeFrame = new MeshStandardNodeMaterial({ color: 0x8c6a43, metalness: 0.85, roughness: 0.32 });
  const g = new Group();
  const [sx, sy, sz] = def.size;
  const alongX = sx > sz;
  const len = alongX ? sx : sz;
  // Panel-local helpers: u runs along the door, n through it.
  const box = (u0: number, u1: number, y0: number, y1: number, n: number, nOff = 0) => {
    const b = new BoxGeometry(alongX ? u1 - u0 : n, y1 - y0, alongX ? n : u1 - u0);
    b.translate(alongX ? (u0 + u1) / 2 : nOff, (y0 + y1) / 2, alongX ? nOff : (u0 + u1) / 2);
    return b;
  };
  g.add(new Mesh(new BoxGeometry(sx, sy, sz), materials.glass));
  const f = 0.075;
  const h = sy / 2;
  const bronze: BufferGeometry[] = [
    box(-len / 2, len / 2, h - f, h, 0.09),
    box(-len / 2, len / 2, -h, -h + f, 0.09),
    box(-len / 2, -len / 2 + f, -h, h, 0.09),
    box(len / 2 - f, len / 2, -h, h, 0.09),
  ];
  // Two etched bands at the heights the eye and a child's eye fall on.
  const bands = [-h + 1.0, -h + 1.5].map((y) => box(-len / 2 + f, len / 2 - f, y - 0.06, y + 0.06, (alongX ? sz : sx) + 0.004));
  g.add(new Mesh(mergeGeometries(bands, false)!, etchMaterial(alongX)));
  // Long pull handles on both faces, at the edge that leads the opening.
  const hu = len / 2 - 0.16;
  for (const side of [-1, 1]) {
    const n = side * 0.075;
    const at = (y: number, off = 0): [number, number, number] => (alongX ? [hu, y, n * (1 - off)] : [n * (1 - off), y, hu]);
    bronze.push(tubeGeometry(at(-h + 0.55), at(-h + 1.75), 0.017, 10));
    bronze.push(tubeGeometry(at(-h + 0.6, 1), at(-h + 0.6, 0.45), 0.012, 8));
    bronze.push(tubeGeometry(at(-h + 1.7, 1), at(-h + 1.7, 0.45), 0.012, 8));
  }
  const frame = new Mesh(mergeGeometries(bronze, false)!, bronzeFrame);
  frame.castShadow = true;
  g.add(frame);
  g.position.set(...def.center);
  group.add(g);
  // Fixed parts: a lit header strip on both faces, a steel sill, a mat outside.
  const [cx, cy, cz] = def.center;
  const [ox, oz] = def.outward;
  const top = cy + h;
  const floor = cy - h - 0.02;
  const at = (along: number, y: number, out: number, w: number, hh: number, d: number) => {
    const b = alongX ? new BoxGeometry(w, hh, d) : new BoxGeometry(d, hh, w);
    b.translate(cx + (alongX ? along : out * ox), y, cz + (alongX ? out * oz : along));
    return b;
  };
  const fixed = (geometry: BufferGeometry, material: Material) => {
    const mesh = new Mesh(geometry, material);
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  const strips = [-0.17, 0.1].map(out => at(0, top - 0.035, out, len + 0.1, 0.035, 0.05));
  fixed(mergeGeometries(strips, false)!, header);
  fixed(at(0, floor + 0.006, 0, len + 0.2, 0.014, 0.42), materials.steelGray);
  fixed(at(0, floor - 0.062, 0.95, Math.min(len - 0.3, 1.8), 0.016, 0.9), mat);

  g.name = 'panel';
  let progress = 0;
  let hold = 0;
  let manual: number | undefined;
  let direction = 0;
  function advance(seconds: number, target: number, onMove?: (event: DoorMove) => void) {
    if (seconds <= 0) return;
    const next = Math.sign(target - progress);
    const remaining = Math.abs(target - progress) * SLIDE;
    if (next && next !== direction) {
      onMove?.({
        id: def.id, type: direction ? 'reverse' : 'slide', seconds: remaining,
        position: group.localToWorld(new Vector3(...def.center)).toArray(),
      });
    }
    if (remaining <= seconds + 1e-12) {
      progress = target;
      direction = 0;
    } else {
      progress += next * seconds / SLIDE;
      direction = next;
    }
  }
  const update = (dt: number, opening: number, people: readonly Vec3[], onMove?: (event: DoorMove) => void) => {
    // A visitor on either side holds this door open. Hysteresis prevents chatter at the jamb.
    const slack = hold > 0 ? 0.3 : 0;
    const near = people.some(([x, y, z]) => {
      const across = (x - cx) * ox + (z - cz) * oz;
      const along = (x - cx) * oz - (z - cz) * ox;
      return Math.abs(across) <= 2.5 + slack && Math.abs(along) <= len / 2 + 0.5 + slack
        && y > cy - h - 0.6 && y < top;
    });
    if (near) {
      hold = 1.5;
      advance(dt, 1, onMove);
    } else {
      // A single long frame can include the end of opening, the hold and part of closing.
      const held = Math.min(dt, hold);
      advance(held, 1, onMove);
      hold -= held;
      // A rounding residue after 90 frames at 60 Hz must not keep the wider sensor active.
      if (hold < 1e-12) hold = 0;
      if (dt === 0 && hold === 0 && manual !== opening) {
        progress = opening;
        direction = 0;
      } else advance(dt - held, opening, onMove);
    }
    manual = opening;
    const travel = (len - 0.12) * progress * progress * (3 - 2 * progress);
    const out = Math.min(1, progress * 6) * 0.08;
    g.position.set(cx - (alongX ? travel : 0) + ox * out, cy, cz - (alongX ? 0 : travel) + oz * out);
  };
  return { group, update };
}
