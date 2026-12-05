import type { Layout } from '../layout/types.ts';

/** The collision wedge and visible treads share a centre line, rising from bottom to top. */
export function stairFlights(layout: Layout) {
  return layout.elements.filter(e => e.type === 'stair').map(({ bottom, top, width, risers }) => {
    const dx = top[0] - bottom[0], dz = top[2] - bottom[2];
    const run = Math.hypot(dx, dz);
    return { bottom, risers, halfWidth: width / 2, ux: dx / run, uz: dz / run, going: run / risers, rise: (top[1] - bottom[1]) / risers };
  });
}

export type StairFlight = ReturnType<typeof stairFlights>[number];

/** Continuous distance up the flight in treads. Integer coordinates are risers. */
export function stairCoordinate(s: StairFlight, x: number, z: number) {
  return ((x - s.bottom[0]) * s.ux + (z - s.bottom[2]) * s.uz) / s.going;
}

export function stairAt(flights: StairFlight[], x: number, y: number, z: number) {
  for (const s of flights) {
    if (stairWeight(s, x, y, z) > 0) return s;
  }
}

/** Fade out before the flight's footprint ends, including the sides where
 * neighbouring flights meet on a switchback landing. */
export function stairWeight(s: StairFlight, x: number, y: number, z: number) {
  const across = (z - s.bottom[2]) * s.ux - (x - s.bottom[0]) * s.uz;
  if (Math.abs(across) >= s.halfWidth) return 0;
  const u = stairCoordinate(s, x, z);
  // Allow two treads of approach on each level landing.
  if (u <= -2 || u >= s.risers + 2) return 0;
  const ground = s.bottom[1] + s.rise * Math.max(0, Math.min(u, s.risers));
  const edge = Math.min(
    (u + 2) / 1.6,
    (s.risers + 2 - u) / 1.6,
    (s.halfWidth - Math.abs(across)) / 0.3,
    (0.24 - Math.abs(y - ground)) / 0.1,
  );
  const t = Math.max(0, Math.min(1, edge));
  return t * t * (3 - 2 * t);
}

// Transfer weight slightly earlier on a double step so the trailing leg
// lifts before it reaches full extension.
function transfer(lower: number, upper: number) {
  return upper - (upper - lower === 2 ? 0.92 : 0);
}

/** Three successive support treads. During a pace change, the distances on
 * either side of the planted foot differ for one step. Keeping both endpoints
 * also lets a player reverse direction partway through the swing. */
export class StairStep {
  lower = -1;
  support = 0;
  upper = 1;
  left = false;
  stride: 1 | 2 = 1;
  progress = 0;

  start(u: number, stride: 1 | 2) {
    const index = Math.floor((u - transfer(-stride, 0)) / stride);
    this.support = index * stride;
    this.lower = this.support - stride;
    this.upper = this.support + stride;
    this.left = index % 2 !== 0;
    this.stride = stride;
    this.progress = (u - transfer(this.lower, this.support)) / stride;
  }

  advance(u: number, nextStride: 1 | 2) {
    let contact = false;
    while (u >= transfer(this.support, this.upper) || u < transfer(this.lower, this.support)) {
      if (u >= transfer(this.support, this.upper)) {
        this.lower = this.support;
        this.support = this.upper;
        this.upper += nextStride;
      } else {
        this.upper = this.support;
        this.support = this.lower;
        this.lower -= nextStride;
      }
      this.left = !this.left;
      this.stride = nextStride;
      contact = true;
    }
    const start = transfer(this.lower, this.support);
    this.progress = (u - start) / (transfer(this.support, this.upper) - start);
    return contact;
  }
}
