import type { Vec3 } from '@oilrig/geometry';
import type { Structure } from '@oilrig/geometry/structure';
import type { Door } from './panels.ts';

const GLASS_T = 0.04;
const MULLION = 0.09;
const PANEL = 2.4;

interface Facade {
  /** Fixed axis value (z for north/south, x for east/west). */
  fixed: number;
  axis: 'x' | 'z';
  from: number;
  to: number;
  openings: Array<[number, number]>;
}

export function facade(b: Structure, f: Facade, height: number) {
  const y0 = 0;
  const y1 = height;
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

export function roof(b: Structure, ceiling: number, o: number) {
  const P = { x0: -16, x1: 16, z0: -7, z1: 7, roofThickness: 0.4 };
  b.boxMinMax('roof', [P.x0 - o, ceiling, P.z0 - o], [P.x1 + o, ceiling + P.roofThickness, P.z1 + o], 'plaster');
  const fy0 = ceiling - 0.05;
  const fy1 = ceiling + P.roofThickness + 0.08;
  b.boxMinMax('fascia', [P.x0 - o - 0.05, fy0, P.z0 - o - 0.05], [P.x1 + o + 0.05, fy1, P.z0 - o], 'mullion');
  b.boxMinMax('fascia', [P.x0 - o - 0.05, fy0, P.z1 + o], [P.x1 + o + 0.05, fy1, P.z1 + o + 0.05], 'mullion');
  b.boxMinMax('fascia', [P.x0 - o - 0.05, fy0, P.z0 - o], [P.x0 - o, fy1, P.z1 + o], 'mullion');
  b.boxMinMax('fascia', [P.x1 + o, fy0, P.z0 - o], [P.x1 + o + 0.05, fy1, P.z1 + o], 'mullion');
  for (const [x, z] of [
    [P.x0 - o + 0.4, P.z0 - o + 0.4],
    [P.x1 + o - 0.4, P.z0 - o + 0.4],
    [P.x0 - o + 0.4, P.z1 + o - 0.4],
    [P.x1 + o - 0.4, P.z1 + o - 0.4],
    [0, P.z1 + o - 0.4],
  ] as const) {
    b.tube('roof-column', [x, -0.07, z], [x, ceiling, z], 0.08, 'mullion');
  }
}

export function doorway(id: string, x: number, z: number, outward: [number, number], width: number, height: number): Door {
  const h = height - 0.12;
  return {
    id, outward,
    center: [x + outward[0] * 0.07, h / 2 + 0.02, z + outward[1] * 0.07],
    size: outward[0] ? [0.05, h, width] : [width, h, 0.05],
  };
}

/** The five door centers also cut their openings in the four facades. */
export function walls(b: Structure, height: number, width: number) {
  const doors: Door[] = [];
  function wall(axis: 'x' | 'z', fixed: number, openings: [string, number][]) {
    const span = axis === 'x' ? 16 : 7;
    const gaps = openings.map(([id, u]): [number, number] => {
      const sign = Math.sign(fixed);
      doors.push(axis === 'x'
        ? doorway(id, u, fixed, [0, sign], width, height)
        : doorway(id, fixed, u, [sign, 0], width, height));
      return [u - width / 2, u + width / 2];
    });
    facade(b, { axis, fixed, from: -span, to: span, openings: gaps }, height);
  }
  wall('x', 7, [['southWest', 1.2], ['southEast', 11.2]]);
  wall('x', -7, [['north', 2]]);
  wall('z', -16, [['west', 1]]);
  wall('z', 16, [['east', 0.2]]);
  return doors;
}
