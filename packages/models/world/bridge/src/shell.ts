import type { StructureFinish } from '@oilrig/model-api';

type Vec3 = readonly [number, number, number];
export type BridgeFinish = Extract<StructureFinish, 'concrete' | 'plaster' | 'mullion' | 'glass'>;
export type BridgePart = 'bridge-floor' | 'roof' | 'fascia' | 'roof-column' | 'glass-wall' | 'mullion' | 'glazing-channel';

/** One ordered drawing for the simulation's layout and the visual model. */
export interface BridgeBuilder {
  box(kind: BridgePart, center: Vec3, size: Vec3, finish: BridgeFinish): void;
  tube(kind: BridgePart, a: Vec3, b: Vec3, radius: number, finish: BridgeFinish): void;
}

/** Meters. The origin is the center of the finished floor. */
export const dimensions = {
  width: 32, depth: 14, floorThickness: 0.22, height: 3.2, overhang: 2, roofThickness: 0.4,
  /** The terrace outside is this far below the floor. The roof columns stand on it. */
  step: 0.07,
  doorWidth: 2.4,
} as const;

const GLASS_T = 0.04;
const MULLION = 0.09;
const PANEL = 2.4;

/** A sliding panel, closed. It hangs just outside the glass line. */
export interface Door {
  id: string;
  center: Vec3;
  size: Vec3;
  /** Travel of the panel when fully open. */
  openOffset: Vec3;
  /** Unit vector (x, z) out through the doorway. */
  outward: readonly [number, number];
}
export type DoorId = 'southWest' | 'southEast' | 'north' | 'west' | 'east';

/** The sensor over an automatic door, which sees whoever comes near from either side. */
export const AUTO_DOOR = {
  /** How far out from the doorway, on either side, the sensor sees (m): at a run, 0.4 s away. */
  approach: 2.5,
  /** How far it sees past each jamb (m). */
  beside: 0.5,
  /** Whoever keeps a door open is seen this much further out, so it does not flap at the zone's edge (m). */
  slack: 0.3,
  /** A door closes once nobody has been in its zone for this long (ms). */
  holdMs: 1500,
} as const;

/** Whether someone standing at `p` (feet) is where a door's sensor sees them. */
export function inDoorSensor({ center, size, outward }: Pick<Door, 'center' | 'size' | 'outward'>, p: Vec3, slack = 0): boolean {
  const dx = p[0] - center[0];
  const dz = p[2] - center[2];
  const across = dx * outward[0] + dz * outward[1];
  const along = dx * outward[1] - dz * outward[0];
  const half = Math.max(size[0], size[2]) / 2;
  const foot = center[1] - size[1] / 2;
  return Math.abs(across) <= AUTO_DOOR.approach + slack && Math.abs(along) <= half + AUTO_DOOR.beside + slack
    && p[1] > foot - 0.6 && p[1] < foot + size[1];
}

interface Facade {
  /** Fixed axis value (z for north/south, x for east/west). */
  fixed: number;
  axis: 'x' | 'z';
  from: number;
  to: number;
  openings: Array<[number, number]>;
}

function boxMinMax(b: BridgeBuilder, kind: BridgePart, min: Vec3, max: Vec3, finish: BridgeFinish) {
  b.box(kind, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    [max[0] - min[0], max[1] - min[1], max[2] - min[2]], finish);
}

export function floor(b: BridgeBuilder, width: number, depth: number, thickness: number, [x, y, z]: Vec3 = [0, 0, 0]) {
  b.box('bridge-floor', [x, y - thickness / 2, z], [width, thickness, depth], 'concrete');
}

export function facade(b: BridgeBuilder, f: Facade, height: number, base = 0) {
  const y0 = base;
  const y1 = base + height;
  const yc = (y0 + y1) / 2;
  const h = y1 - y0;
  // Split [from, to] into solid runs around the openings.
  const runs: Array<[number, number]> = [];
  let cursor = f.from;
  for (const [a, c] of [...f.openings].sort((p, q) => p[0] - q[0])) {
    if (a > cursor) runs.push([cursor, a]);
    cursor = c;
  }
  if (cursor < f.to) runs.push([cursor, f.to]);

  const at = (u: number, y: number): Vec3 => (f.axis === 'x' ? [u, y, f.fixed] : [f.fixed, y, u]);
  const sizeAlong = (len: number, thick: number): Vec3 => (f.axis === 'x' ? [len, h, thick] : [thick, h, len]);
  const mullion = (u: number) =>
    b.box('mullion', at(u, yc), f.axis === 'x' ? [MULLION, h, 0.14] : [0.14, h, MULLION], 'mullion');

  for (const [a, c] of runs) {
    const count = Math.max(1, Math.round((c - a) / PANEL));
    const w = (c - a) / count;
    for (let i = 0; i < count; i++) {
      const u0 = a + i * w;
      const u1 = u0 + w;
      const mid = (u0 + u1) / 2;
      b.box('glass-wall', at(mid, yc), sizeAlong(w, GLASS_T), 'glass');
      mullion(u0);
    }
    mullion(c);
  }
  // Floor and head channels along the whole facade.
  const len = f.to - f.from;
  const mid = (f.from + f.to) / 2;
  const chan = (y: number) =>
    b.box('glazing-channel', at(mid, y), f.axis === 'x' ? [len, 0.08, 0.16] : [0.16, 0.08, len], 'mullion');
  chan(y0 + 0.04);
  chan(y1 - 0.04);
}

export function roof(b: BridgeBuilder, height: number, o: number, [x, y, z]: Vec3 = [0, 0, 0]) {
  const { width, depth, roofThickness, step } = dimensions;
  const P = { x0: x - width / 2, x1: x + width / 2, z0: z - depth / 2, z1: z + depth / 2 };
  const ceiling = y + height;
  boxMinMax(b, 'roof', [P.x0 - o, ceiling, P.z0 - o], [P.x1 + o, ceiling + roofThickness, P.z1 + o], 'plaster');
  const fy0 = ceiling - 0.05;
  const fy1 = ceiling + roofThickness + 0.08;
  boxMinMax(b, 'fascia', [P.x0 - o - 0.05, fy0, P.z0 - o - 0.05], [P.x1 + o + 0.05, fy1, P.z0 - o], 'mullion');
  boxMinMax(b, 'fascia', [P.x0 - o - 0.05, fy0, P.z1 + o], [P.x1 + o + 0.05, fy1, P.z1 + o + 0.05], 'mullion');
  boxMinMax(b, 'fascia', [P.x0 - o - 0.05, fy0, P.z0 - o], [P.x0 - o, fy1, P.z1 + o], 'mullion');
  boxMinMax(b, 'fascia', [P.x1 + o, fy0, P.z0 - o], [P.x1 + o + 0.05, fy1, P.z1 + o], 'mullion');
  for (const [cx, cz] of [
    [P.x0 - o + 0.4, P.z0 - o + 0.4],
    [P.x1 + o - 0.4, P.z0 - o + 0.4],
    [P.x0 - o + 0.4, P.z1 + o - 0.4],
    [P.x1 + o - 0.4, P.z1 + o - 0.4],
    [x, P.z1 + o - 0.4],
  ] as const) {
    b.tube('roof-column', [cx, y - step, cz], [cx, ceiling, cz], 0.08, 'mullion');
  }
}

/** The panel for a doorway centered on (x, z). Its foot clears the floor by 2 cm. */
export function doorway(id: string, [x, y, z]: Vec3, outward: [number, number], width: number, height: number): Door {
  const h = height - 0.12;
  const travel = -width + 0.12;
  return {
    id, outward,
    center: [x + outward[0] * 0.07, y + h / 2 + 0.02, z + outward[1] * 0.07],
    size: outward[0] ? [0.05, h, width] : [width, h, 0.05],
    openOffset: outward[0] ? [0, 0, travel] : [travel, 0, 0],
  };
}

/** Four facades. The door centers also cut the openings. */
export function walls(b: BridgeBuilder, height: number, width: number, [x, y, z]: Vec3 = [0, 0, 0]) {
  const doors: Door[] = [];
  function wall(axis: 'x' | 'z', side: 1 | -1, openings: Array<[DoorId, number]>) {
    const span = axis === 'x' ? dimensions.width / 2 : dimensions.depth / 2;
    const along = axis === 'x' ? x : z;
    const fixed = axis === 'x' ? z + side * dimensions.depth / 2 : x + side * dimensions.width / 2;
    const gaps = openings.map(([id, offset]): [number, number] => {
      const u = along + offset;
      doors.push(axis === 'x'
        ? doorway(id, [u, y, fixed], [0, side], width, height)
        : doorway(id, [fixed, y, u], [side, 0], width, height));
      return [u - width / 2, u + width / 2];
    });
    facade(b, { axis, fixed, from: along - span, to: along + span, openings: gaps }, height, y);
  }
  wall('x', 1, [['southWest', 1.2], ['southEast', 11.2]]);
  wall('x', -1, [['north', 2]]);
  wall('z', -1, [['west', 1]]);
  wall('z', 1, [['east', 0.2]]);
  return doors;
}

/** The whole shell with its finished floor centered on `origin`. Returns the doors to hang in it. */
export function buildBridge(b: BridgeBuilder, origin: Vec3 = [0, 0, 0]): Record<DoorId, Door> {
  const { width, depth, floorThickness, height, overhang, doorWidth } = dimensions;
  floor(b, width, depth, floorThickness, origin);
  roof(b, height, overhang, origin);
  const doors = walls(b, height, doorWidth, origin);
  return Object.fromEntries(doors.map(door => [door.id, door])) as Record<DoorId, Door>;
}
