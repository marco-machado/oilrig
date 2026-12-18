import type * as RAPIER from '@dimforge/rapier3d-compat';
import { PLAYER } from '../config.ts';
import { DRONE } from '../layout/dims.ts';
import type { Vec3 } from '../layout/types.ts';
import type { StaticWorld } from '../physics/colliders.ts';
import { MANTA_COMFORT_CONFIG as comfort, MantaController, type MotorRpm } from './manta.ts';
import { mulberry32 } from './weather.ts';

// The platform's passenger drone. When nobody flies it, the server runs its schedule
// (DroneScheduler) and broadcasts the state only when the phase changes; everyone evaluates
// the same pose function from that state and the shared clock, so a scheduled flight never
// needs streaming. When someone flies it, their browser runs the flight model (DroneFlight)
// against the same colliders and streams the pose through the server.

export type DronePhase = 'away' | 'approach' | 'hold' | 'descend' | 'landed' | 'depart' | 'return' | 'piloted';

export interface DroneState {
  phase: DronePhase;
  /** Server time (ms) when this phase began. */
  t0: number;
  /** Server time (ms) when the phase is planned to end (landed: lift-off; away: next arrival). */
  until: number;
  /** Bearing of the inbound or outbound leg as seen from the pad, degrees clockwise from north. */
  bearing: number;
  /** Where this phase starts (skid level); where it stands while landed or piloted. */
  from: Vec3;
  fromYaw: number;
  /** Heading on the pad (landed: heading where it stands). */
  padYaw: number;
  /**
   * Waypoints of a routed flight (depart, return). It starts where the drone comes to rest:
   * at `from`, or where it has braked to from `vel`.
   */
  route?: Vec3[];
  /**
   * Its velocity when this phase began, if it was moving: it keeps it and brakes (depart,
   * return) or swings round to the hover point (hold) instead of stopping dead.
   */
  vel?: Vec3;
  /** Landed away from the pad and called home: at `until` it flies back on `bearing` instead of leaving. */
  recalled?: true;
}

export interface DronePose {
  visible: boolean;
  /** Skid-level reference point. */
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  pitch: number;
  roll: number;
  /** Mean rotor speed as a fraction of hover rpm. Can exceed one in a climb. */
  rotor: number;
  motorRpm?: MotorRpm;
  skidCompression?: number;
  /** Height of the skids above the pad when over it, else above the sea. */
  altitude: number;
}

export const DRONE_TIMING = {
  approachMs: 100_000,
  descendMs: 22_000,
  holdMaxMs: 150_000,
  holdSettleMs: 6_000,
  spinDownMs: 5_000,
  spinUpMs: 6_000,
} as const;

const PAD: Vec3 = [DRONE.pad[0], DRONE.pad[1], DRONE.pad[2]];
const FAR = 1600;
const CRUISE_ALT = 150;
const HOVER_OUT = 45;
const HOVER_ALT = 18;
/** Clear of every structure on the platform (roof 23.7 m, windsock 24.6 m, elevator head 23.1 m). */
export const DRONE_SAFE_Y = 34;
const CLIMB_SPEED = 4;
const CLIMB_ACCEL = 1.5;
const CRUISE_SPEED = 32;
const CRUISE_ACCEL = 3;
const MOVE_SPEED = 8;
/** How hard it brakes from a velocity it starts a routed flight with (m/s2). */
const COAST_DECEL = 6;
/** A climb runs on into the leg after it: that leg sets off this long before the climb tops out. */
const CORNER_MS = 2600;
/** How long it takes to turn to a leg's heading: before the leg, during a climb; else as it sets off. */
const TURN_MS = { climbing: 4500, level: 3000 } as const;
/** The platform and its waterline deck, with room for the drone's span. */
const FOOTPRINT = { x0: -36, x1: 58, z0: -27, z1: 30 };

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number) => {
  const u = clamp01(v);
  return u * u * (3 - 2 * u);
};
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** Unit vector on the water plane for a compass bearing. */
export function bearingVector(deg: number): [number, number] {
  const r = (deg * Math.PI) / 180;
  return [Math.sin(r), -Math.cos(r)];
}

/** Yaw (layout convention: 0 faces north, counter-clockwise positive) facing along (dx, dz). */
export function yawFacing(dx: number, dz: number) {
  return Math.atan2(-dx, -dz);
}

export function droneFarPoint(bearing: number): Vec3 {
  const [dx, dz] = bearingVector(bearing);
  return [PAD[0] + dx * FAR, PAD[1] + CRUISE_ALT, PAD[2] + dz * FAR];
}

export function droneHoverPoint(bearing: number): Vec3 {
  const [dx, dz] = bearingVector(bearing);
  return [PAD[0] + dx * HOVER_OUT, PAD[1] + HOVER_ALT, PAD[2] + dz * HOVER_OUT];
}

/** Distance covered after t seconds on a leg of length d, starting and ending at rest. */
function trapezoid(d: number, vmax: number, a: number, t: number) {
  if (d <= 0 || t <= 0) return 0;
  const da = (vmax * vmax) / a;
  if (d >= da) {
    const ta = vmax / a;
    const total = d / vmax + ta;
    if (t < ta) return 0.5 * a * t * t;
    if (t < total - ta) return 0.5 * a * ta * ta + vmax * (t - ta);
    if (t < total) {
      const r = total - t;
      return d - 0.5 * a * r * r;
    }
    return d;
  }
  const half = Math.sqrt(d / a);
  if (t < half) return 0.5 * a * t * t;
  if (t < 2 * half) {
    const r = 2 * half - t;
    return d - 0.5 * a * r * r;
  }
  return d;
}

function legProfile(a: Vec3, b: Vec3) {
  const h = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const v = Math.abs(b[1] - a[1]);
  const d = Math.hypot(h, v);
  // Mostly vertical legs climb slowly; long legs cruise; short hops move at a walking-boat pace.
  const [vmax, acc] = v > h ? [CLIMB_SPEED, CLIMB_ACCEL] : d > 200 ? [CRUISE_SPEED, CRUISE_ACCEL] : [MOVE_SPEED, CLIMB_ACCEL];
  const da = (vmax * vmax) / acc;
  const s = d >= da ? d / vmax + vmax / acc : 2 * Math.sqrt(d / acc);
  return { d, vmax, acc, ms: s * 1000 + 600, climb: v > h && b[1] > a[1], level: h > 1 }; // a short pause at each waypoint
}

/**
 * When each leg of a route starts. Legs follow one another, each from rest to rest, except
 * after a climb that ends clear of the platform: the next leg sets off while the drone is
 * still rising, so it rounds the corner instead of stopping at the top.
 */
function routePlan(route: Vec3[]) {
  const legs: Array<ReturnType<typeof legProfile> & { a: Vec3; b: Vec3; start: number; rounded: boolean }> = [];
  let start = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1];
    const b = route[i];
    const leg = legProfile(a, b);
    const prev = legs[legs.length - 1];
    const rounded = !!prev?.climb && !leg.climb && a[1] >= DRONE_SAFE_Y - 0.5;
    if (rounded) start -= Math.min(CORNER_MS, prev.ms / 2);
    legs.push({ ...leg, a, b, start, rounded });
    start += leg.ms;
  }
  return { legs, ms: start };
}

/** Duration of a routed flight in ms. */
export function routeMs(route: Vec3[]) {
  return routePlan(route).ms;
}

function routeAt(route: Vec3[], e: number, startYaw: number): { p: Vec3; yaw: number } {
  const p: [number, number, number] = [route[0][0], route[0][1], route[0][2]];
  let yaw = startYaw;
  for (const leg of routePlan(route).legs) {
    const t = e - leg.start;
    const u = leg.d > 0 ? Math.min(1, trapezoid(leg.d, leg.vmax, leg.acc, t / 1000) / leg.d) : 1;
    for (let k = 0; k < 3; k++) p[k] += (leg.b[k] - leg.a[k]) * u;
    if (!leg.level) continue;
    // It faces the leg by the time it sets off along it where it was climbing; else it turns as it goes.
    const turn = leg.rounded ? TURN_MS.climbing : TURN_MS.level;
    const from = leg.rounded ? Math.max(0, leg.start + 500 - turn) : leg.start;
    yaw = lerpAngle(yaw, yawFacing(leg.b[0] - leg.a[0], leg.b[2] - leg.a[2]), smooth((e - from) / turn));
  }
  return { p, yaw };
}

/** Braking from velocity `v` at COAST_DECEL: how long it takes (ms) and how far it carries. */
function coast(v: Vec3 | undefined) {
  const speed = v ? Math.hypot(v[0], v[1], v[2]) : 0;
  const s = speed / COAST_DECEL;
  const offset: Vec3 = v && speed > 0 ? [(v[0] * s) / 2, (v[1] * s) / 2, (v[2] * s) / 2] : [0, 0, 0];
  return { ms: s * 1000, offset };
}

/**
 * The velocity the drone may carry into a flight of its own from `position`. A pilot's browser
 * reports it, so it is held to what the drone can fly at; and it keeps no descent that braking
 * would take below the floor it keeps over the sea.
 */
function carriedVelocity(position: Vec3, v: Vec3): Vec3 {
  const fastest = Math.max(DRONE.maxSpeed, CRUISE_SPEED);
  const k = Math.min(1, fastest / Math.max(Math.hypot(v[0], v[2]), 1e-9));
  const held: Vec3 = [v[0] * k, Math.max(-DRONE.maxDescent, Math.min(DRONE.maxClimb, v[1])), v[2] * k];
  const sinksTo = position[1] + coast(held).offset[1];
  return held[1] < 0 && sinksTo < DRONE.minSeaAltitude ? [held[0], 0, held[2]] : held;
}

/** A routed flight (depart, return): it brakes from the velocity it began with, then flies the route. */
function routedAt(s: DroneState, e: number): { p: Vec3; yaw: number } {
  const c = coast(s.vel);
  if (!s.vel || e >= c.ms) return routeAt(s.route ?? [s.from], e - c.ms, s.fromYaw);
  const t = e / 1000;
  const k = t - (t * t * 1000) / (2 * c.ms);
  return { p: [s.from[0] + s.vel[0] * k, s.from[1] + s.vel[1] * k, s.from[2] + s.vel[2] * k], yaw: s.fromYaw };
}

/** Skid position and heading at a given time within the phase described by `s`. */
function placeAt(s: DroneState, now: number): { p: Vec3; yaw: number } {
  const e = now - s.t0;
  switch (s.phase) {
    case 'away':
      return { p: droneFarPoint(s.bearing), yaw: s.fromYaw };
    case 'approach': {
      // Quadratic ease-out: cruise speed at the start, zero at the hover point. (Not held at
      // the start: the pose's velocity is measured a little either side of the moment.)
      const u = Math.min(1, e / DRONE_TIMING.approachMs);
      return { p: lerp3(s.from, droneHoverPoint(s.bearing), 1 - (1 - u) * (1 - u)), yaw: s.fromYaw };
    }
    case 'hold': {
      const u = clamp01(e / DRONE_TIMING.holdSettleMs);
      const p = lerp3(s.from, droneHoverPoint(s.bearing), smooth(u));
      // Waved off on the way down, it carries that motion on and swings round out of it.
      const carry = s.vel ? (DRONE_TIMING.holdSettleMs / 1000) * u * (1 - u) * (1 - u) : 0;
      const v = s.vel ?? [0, 0, 0];
      const bob = Math.sin((e / 6000) * Math.PI * 2) * 0.3;
      return { p: [p[0] + v[0] * carry, p[1] + v[1] * carry + bob, p[2] + v[2] * carry], yaw: s.fromYaw };
    }
    case 'descend': {
      const u = clamp01(e / DRONE_TIMING.descendMs);
      const h = smooth(u / 0.8);
      const v = smooth(u);
      const h0 = s.from[1] - PAD[1];
      return {
        p: [s.from[0] + (PAD[0] - s.from[0]) * h, PAD[1] + h0 * (1 - v), s.from[2] + (PAD[2] - s.from[2]) * h],
        yaw: lerpAngle(s.fromYaw, s.padYaw, smooth(e / DRONE_TIMING.descendMs / 0.7)),
      };
    }
    case 'landed':
    case 'piloted':
      return { p: s.from, yaw: s.padYaw };
    case 'depart':
    case 'return':
      return routedAt(s, e);
  }
}

function rotorAt(s: DroneState, now: number): number {
  const e = now - s.t0;
  if (s.phase === 'away') return 0;
  if (s.phase === 'piloted') return DRONE.model === 'manta' ? 0 : ROTOR_IDLE;
  if (s.phase !== 'landed') return 1;
  const down = 1 - smooth(e / DRONE_TIMING.spinDownMs);
  const up = smooth(1 - (s.until - now) / DRONE_TIMING.spinUpMs);
  return Math.max(down, up);
}

/** Evaluates the drone at `now` (server ms). Pure: same state + time, same pose. */
export function dronePose(s: DroneState, now: number): DronePose {
  const { p, yaw } = placeAt(s, now);
  const h = 250;
  const a = placeAt(s, now - h).p;
  const b = placeAt(s, now + h).p;
  const dt = (2 * h) / 1000;
  const vel: Vec3 = [(b[0] - a[0]) / dt, (b[1] - a[1]) / dt, (b[2] - a[2]) / dt];
  const k = (h / 1000) ** 2;
  const acc: Vec3 = [(b[0] - 2 * p[0] + a[0]) / k, (b[1] - 2 * p[1] + a[1]) / k, (b[2] - 2 * p[2] + a[2]) / k];
  const still = s.phase === 'landed' || s.phase === 'piloted';
  const { pitch, roll } = tiltFrom(acc, vel, yaw);
  return {
    visible: s.phase !== 'away',
    position: p,
    velocity: still ? [0, 0, 0] : vel,
    yaw,
    pitch: still ? 0 : pitch,
    roll: still ? 0 : roll,
    rotor: rotorAt(s, now),
    altitude: altitudeOf(p),
  };
}

const GRAVITY = 9.81;
/** What the air holds it back by, as an acceleration per m/s of speed: it leans 7 degrees to hold 30 m/s. */
const DRAG = 0.04;
const MAX_LEAN = 0.75;

/**
 * Body tilt of a multicopter: its fans push along its own up axis only, so to accelerate by
 * `acc` against the air's drag at `vel` it leans by the angle whose tangent is that push over
 * gravity. The lean is what the motion needs, not a decoration on it.
 */
export function tiltFrom(acc: Vec3, vel: Vec3, yaw: number) {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const px = acc[0] + vel[0] * DRAG;
  const pz = acc[2] + vel[2] * DRAG;
  const lean = (push: number) => Math.max(-MAX_LEAN, Math.min(MAX_LEAN, -Math.atan(push / GRAVITY)));
  return { pitch: lean(px * fx + pz * fz), roll: lean(px * rx + pz * rz) };
}

export function altitudeOf(p: Vec3) {
  const overPad = Math.hypot(p[0] - PAD[0], p[2] - PAD[2]) < 12;
  return overPad ? p[1] - PAD[1] : p[1];
}

/** Every fan, both sides (front left, front right, rear left, rear right), in the body frame; `outer` is the radius of its rim. */
export const DRONE_FANS: ReadonlyArray<{ x: number; y: number; z: number; radius: number; outer: number; side: -1 | 1 }> = DRONE.fans.flatMap((f) =>
  ([-1, 1] as const).map((side) => ({ x: side * f.x, y: f.y, z: f.z, radius: f.radius, outer: f.radius + DRONE.fanRim.width, side })),
);

/** How far the airframe extends in the body frame, hull and fans together. */
export const DRONE_EXTENT = {
  /** Half the span across the fans' rims. */
  halfSpan: Math.max(...DRONE_FANS.map((f) => f.x + f.outer)),
  /** The front edge of the front rims and the back edge of the rear ones, along z. */
  fanFront: Math.min(...DRONE_FANS.map((f) => f.z - f.outer)),
  fanBack: Math.max(...DRONE_FANS.map((f) => f.z + f.outer)),
  /** The fans' plane: from under the hubs to the top of the rims. */
  fanUnder: Math.min(...DRONE_FANS.map((f) => f.y)) - DRONE.fanRim.height - 0.02,
  fanTop: Math.max(...DRONE_FANS.map((f) => f.y)) + DRONE.fanRim.height,
  /** The farthest any part is from the centre, seen from above. */
  reach: Math.max(-DRONE.body.nose, DRONE.body.tail, ...DRONE_FANS.map((f) => Math.hypot(f.x, f.z) + f.outer)),
} as const;

/** A solid part of the parked drone: a box turned by `yaw`, or an upright cylinder. */
export type DroneSolid = { shape: 'box'; center: Vec3; half: Vec3; yaw: number } | { shape: 'cylinder'; center: Vec3; radius: number; halfHeight: number };

/**
 * What is solid of the drone standing at `position` with heading `yaw`: the hull first, as a
 * box; then on each side the wishbone that carries the fans, a box from the hull out to between
 * their hubs; then the four fans, upright cylinders at chest height. Between them a side of the
 * drone is closed from the front rim to the rear one: people walk round it, by the nose or the tail.
 */
export function droneSolids(position: Vec3, yaw: number): DroneSolid[] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // Body frame (x right, z back) to world, rotating counter-clockwise by yaw.
  const at = (x: number, y: number, z: number): Vec3 => [position[0] + x * c + z * s, position[1] + y, position[2] - x * s + z * c];
  const B = DRONE.body;
  const E = DRONE_EXTENT;
  const fanY = (E.fanTop + E.fanUnder) / 2;
  const fanHalf = (E.fanTop - E.fanUnder) / 2;
  const solids: DroneSolid[] = [{ shape: 'box', center: at(0, (B.roof + B.belly) / 2, (B.nose + B.tail) / 2), half: [B.halfWidth, (B.roof - B.belly) / 2, (B.tail - B.nose) / 2], yaw }];
  // The wishbone: from inside the hull's side to the nearer hub, between the two hubs along z.
  const [front, rear] = [DRONE.fans[0], DRONE.fans[DRONE.fans.length - 1]];
  const x0 = B.halfWidth - 0.1;
  const x1 = Math.min(front.x, rear.x);
  for (const side of [-1, 1]) solids.push({ shape: 'box', center: at((side * (x0 + x1)) / 2, fanY, (front.z + rear.z) / 2), half: [(x1 - x0) / 2, fanHalf, (rear.z - front.z) / 2], yaw });
  for (const f of DRONE_FANS) solids.push({ shape: 'cylinder', center: at(f.x, fanY, f.z), radius: f.outer, halfHeight: fanHalf });
  return solids;
}

/** Attitude of the drone: yaw, then pitch, then roll (the renderer's 'YXZ' order). */
export interface Attitude {
  yaw: number;
  pitch?: number;
  roll?: number;
}

/** A body-frame point (x right, y up, z back) placed in the world for an attitude. */
export function bodyToWorld(origin: Vec3, local: Vec3, att: Attitude): Vec3 {
  const p = att.pitch ?? 0;
  const r = att.roll ?? 0;
  // Roll about z, then pitch about x, then yaw about y.
  const cr = Math.cos(r);
  const sr = Math.sin(r);
  const x1 = local[0] * cr - local[1] * sr;
  const y1 = local[0] * sr + local[1] * cr;
  const z1 = local[2];
  const cp = Math.cos(p);
  const sp = Math.sin(p);
  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;
  const cy = Math.cos(att.yaw);
  const sy = Math.sin(att.yaw);
  return [origin[0] + x1 * cy + z2 * sy, origin[1] + y2, origin[2] - x1 * sy + z2 * cy];
}

/**
 * World position of a seat's cushion, or of a point `dy` above it in the body frame (the eye
 * at DRONE.seatedEye, the root of a sitting avatar at -DRONE.seatedHips). Follows the body's
 * pitch and roll when the pose has them, so the seat stays put inside a banking cabin.
 */
export function seatPosition(pose: { position: Vec3 } & Attitude, seat: number, dy = 0): Vec3 {
  const [x, y, z] = DRONE.seats[seat];
  return bodyToWorld(pose.position, [x, y + dy, z], pose);
}

/** Where someone sitting in `seat` has their feet: on the cabin floor under the cushion. */
export function seatedFeet(pose: { position: Vec3 } & Attitude, seat: number): Vec3 {
  return seatPosition(pose, seat, DRONE.body.floor - DRONE.seats[seat][1]);
}

/**
 * Spots beside the drone to climb out of `seat` at, best first: beside the nose on the seat's
 * side, ahead of its front fan; the same across the nose; ahead of the nose; then round the
 * tail, behind the rear fans, and behind the tail. The fans close both sides, so there is no
 * standing beside the seat itself. Each spot has standing room clear of the drone (droneSolids)
 * and open deck beyond it. Feet at the skids' height; whoever climbs out still looks for a
 * floor there.
 */
export function exitSpots(pose: { position: Vec3; yaw: number }, seat: number): Vec3[] {
  const side = DRONE.seats[seat][0] < 0 ? -1 : 1;
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  const [x, y, z] = pose.position;
  const B = DRONE.body;
  const E = DRONE_EXTENT;
  /** Room for a body beside something solid, with a step to spare. */
  const room = PLAYER.radius + 0.25;
  const beside = B.halfWidth + room;
  const fore = DRONE.boarding[2];
  const aft = E.fanBack;
  const body: Array<[number, number]> = [
    [side * Math.abs(DRONE.boarding[0]), fore],
    [-side * Math.abs(DRONE.boarding[0]), fore],
    [0, B.nose - room - 0.25],
    [side * beside, aft],
    [-side * beside, aft],
    [0, B.tail + room + 0.25],
  ];
  return body.map(([bx, bz]): Vec3 => [x + bx * c + bz * s, y, z - bx * s + bz * c]);
}

/** Whether the drone, standing with its skids at `p`, stands on the pad: home, with nowhere to fly back to. */
export function atPad(p: Vec3): boolean {
  return Math.hypot(p[0] - PAD[0], p[2] - PAD[2]) < 2.5 && Math.abs(p[1] - PAD[1]) < 0.5;
}

export function padOccupied(positions: Iterable<Vec3>): boolean {
  for (const p of positions) {
    if (Math.hypot(p[0] - PAD[0], p[2] - PAD[2]) < DRONE.clearRadius && p[1] > PAD[1] - 0.6 && p[1] < PAD[1] + 4) return true;
  }
  return false;
}

/** Who sits where: seat 0 is the pilot's. */
export class DroneCrew {
  readonly seats: Array<string | null> = DRONE.seats.map(() => null);

  seatOf(id: string) {
    const i = this.seats.indexOf(id);
    return i < 0 ? null : i;
  }

  get pilot() {
    return this.seats[0];
  }

  get count() {
    return this.seats.filter(Boolean).length;
  }

  /** A pilot takes the pilot's seat if it is free, else the passenger's; a passenger only
   * ever takes the passenger's. */
  board(id: string, o: { pilot: boolean }): number | null {
    const have = this.seatOf(id);
    if (have !== null) return have;
    const i = this.seats.indexOf(null, o.pilot ? 0 : 1);
    if (i < 0) return null;
    this.seats[i] = id;
    return i;
  }

  leave(id: string): number | null {
    const i = this.seatOf(id);
    if (i !== null) this.seats[i] = null;
    return i;
  }
}

export interface DroneScheduleOptions {
  /** Time away between visits. */
  intervalMs: number;
  /** How long it stays after landing before it leaves on its own. */
  stayMs: number;
  /** Delay before the first arrival (when it starts away). */
  firstArrivalMs: number;
  seed: number;
  /** Start parked on the pad (true) or away. */
  startLanded?: boolean;
}

export interface DroneHooks {
  /** Whether anyone is standing in the landing area. */
  padOccupied?: () => boolean;
  /** Direction the wind blows toward (degrees); the drone lands into the wind. */
  windDirection?: () => number;
  /** Whether anyone is aboard (it never leaves with people in it). */
  aboard?: () => boolean;
  /** Whether a straight flight from a to b would hit nothing (the drone's own size included). */
  clearPath?: (a: Vec3, b: Vec3) => boolean;
  onChange?: (next: DroneState, prev: DroneState) => void;
}

/** What calling the drone home did. `eta`: when it should touch down on the pad (server ms), if the landing circle is clear. */
export type DroneRecall =
  | { ok: true; status: 'coming' | 'already-coming'; eta: number }
  | { ok: true; status: 'here'; eta: null }
  | { ok: false; code: 'piloted' | 'occupied' };

/** Waypoints from `from` up to a safe height, moving out from under the platform first if needed. */
export function climbOutRoute(from: Vec3, clear: (a: Vec3, b: Vec3) => boolean): Vec3[] {
  const up = (p: Vec3): Vec3 => [p[0], Math.max(p[1], DRONE_SAFE_Y), p[2]];
  if (from[1] >= DRONE_SAFE_Y - 0.5 || clear(from, up(from))) return from[1] >= DRONE_SAFE_Y - 0.5 ? [from] : [from, up(from)];
  const F = FOOTPRINT;
  const exits: Vec3[] = [
    [F.x0, from[1], from[2]],
    [F.x1, from[1], from[2]],
    [from[0], from[1], F.z0],
    [from[0], from[1], F.z1],
  ];
  exits.sort((a, b) => Math.hypot(a[0] - from[0], a[2] - from[2]) - Math.hypot(b[0] - from[0], b[2] - from[2]));
  for (const e of exits) if (clear(from, e) && clear(e, up(e))) return [from, e, up(e)];
  return [from, up(from)];
}

/** Arrival/departure state machine. Holds off while the pad is occupied; hands over to a pilot while landed. */
export class DroneScheduler {
  state: DroneState;
  private readonly opts: DroneScheduleOptions;
  private readonly hooks: DroneHooks;
  private readonly rand: () => number;

  constructor(opts: DroneScheduleOptions, now: number, hooks: DroneHooks = {}) {
    this.opts = opts;
    this.hooks = hooks;
    this.rand = mulberry32(opts.seed);
    const bearing = 90;
    const yaw = yawFacing(-1, 0);
    this.state = opts.startLanded
      ? { phase: 'landed', t0: now - DRONE_TIMING.spinDownMs, until: now + opts.stayMs, bearing, from: PAD, fromYaw: yaw, padYaw: yaw }
      : { phase: 'away', t0: now, until: now + opts.firstArrivalMs, bearing, from: droneFarPoint(bearing), fromYaw: yaw, padYaw: yaw };
  }

  pose(now: number) {
    return dronePose(this.state, now);
  }

  /** Inbound bearing: from downwind, kept to the open-sea (east) side of the pad. */
  private inboundBearing() {
    const wind = this.hooks.windDirection?.();
    const b = wind === undefined ? 60 + this.rand() * 60 : ((wind % 360) + 360) % 360;
    return Math.max(40, Math.min(140, b > 270 ? 40 : b));
  }

  private set(next: Omit<DroneState, 'bearing' | 'padYaw'> & Partial<Pick<DroneState, 'bearing' | 'padYaw'>>) {
    const prev = this.state;
    this.state = { bearing: prev.bearing, padYaw: prev.padYaw, ...next };
    this.hooks.onChange?.(this.state, prev);
  }

  /**
   * Calls the drone home to the pad, now. Away, it sets out at once; leaving, it turns round
   * where it is; parked somewhere else with nobody aboard, it spins up and flies back. On its
   * way in or already on the pad, nothing changes. It will not move while someone flies it or
   * sits in it away from the pad.
   */
  recall(now: number): DroneRecall {
    const s = this.state;
    switch (s.phase) {
      case 'piloted':
        return { ok: false, code: 'piloted' };
      case 'landed':
        if (atPad(s.from)) return { ok: true, status: 'here', eta: null };
        if (this.hooks.aboard?.()) return { ok: false, code: 'occupied' };
        if (s.recalled) return { ok: true, status: 'already-coming', eta: this.touchdown(now) };
        // Lifts off once the rotors are up to speed, as when it leaves.
        this.set({ ...s, until: Math.min(s.until, now + DRONE_TIMING.spinUpMs), bearing: this.inboundBearing(), recalled: true });
        return { ok: true, status: 'coming', eta: this.touchdown(now) };
      case 'away':
        this.startApproach(now);
        return { ok: true, status: 'coming', eta: this.touchdown(now) };
      case 'depart': {
        const p = this.pose(now);
        this.startReturn(now, p.position, p.yaw, undefined, p.velocity);
        return { ok: true, status: 'coming', eta: this.touchdown(now) };
      }
      case 'approach':
      case 'hold':
      case 'descend':
      case 'return':
        return { ok: true, status: 'already-coming', eta: this.touchdown(now) };
    }
  }

  /** When the drone, on its way in, should touch down on the pad if nobody stands on the landing circle. */
  private touchdown(now: number): number {
    const s = this.state;
    if (s.phase === 'descend') return s.until;
    if (s.phase === 'hold') return Math.max(now, s.t0 + DRONE_TIMING.holdSettleMs) + DRONE_TIMING.descendMs;
    // Recalled and spinning up: lift-off, the flight to the hover point, then down.
    if (s.phase === 'landed') return s.until + routeMs(this.returnRoute(s.from, s.bearing)) + DRONE_TIMING.descendMs;
    // Approach or return: to the hover point, then down.
    return s.until + DRONE_TIMING.descendMs;
  }

  private startApproach(now: number) {
    const bearing = this.inboundBearing();
    const from = droneFarPoint(bearing);
    const [dx, dz] = bearingVector(bearing);
    const yaw = yawFacing(-dx, -dz);
    this.set({ phase: 'approach', t0: now, until: now + DRONE_TIMING.approachMs, bearing, from, fromYaw: yaw, padYaw: yaw });
  }

  private climbOut(from: Vec3): Vec3[] {
    return climbOutRoute(from, this.hooks.clearPath ?? (() => true));
  }

  private returnRoute(position: Vec3, bearing: number): Vec3[] {
    return [...this.climbOut(position), droneHoverPoint(bearing)];
  }

  /**
   * Flies home from `position`: clear of the platform and up, across to the hover point, then
   * down as after an approach. Moving at `velocity`, it first brakes along the way it was
   * going, if that way is clear; else it stops where it is.
   */
  private startReturn(now: number, position: Vec3, yaw: number, bearing = this.inboundBearing(), velocity?: Vec3) {
    const vel = velocity && carriedVelocity(position, velocity);
    const c = coast(vel);
    const stop: Vec3 = [position[0] + c.offset[0], position[1] + c.offset[1], position[2] + c.offset[2]];
    const carried = c.ms > 200 && (this.hooks.clearPath?.(position, stop) ?? true);
    const route = this.returnRoute(carried ? stop : position, bearing);
    const [dx, dz] = bearingVector(bearing);
    const ms = routeMs(route) + (carried ? c.ms : 0);
    this.set({ phase: 'return', t0: now, until: now + ms, bearing, from: position, fromYaw: yaw, padYaw: yawFacing(-dx, -dz), route, vel: carried ? vel : undefined });
  }

  private startDepart(now: number) {
    const p = this.pose(now);
    const bearing = 50 + this.rand() * 80;
    const route = [...this.climbOut(p.position), droneFarPoint(bearing)];
    this.set({ phase: 'depart', t0: now, until: now + routeMs(route), bearing, from: p.position, fromYaw: p.yaw, route });
  }

  /** A pilot takes the controls. Only while it stands still somewhere. */
  takeControl(now: number): boolean {
    if (this.state.phase !== 'landed') return false;
    this.set({ phase: 'piloted', t0: now, until: Infinity, from: this.state.from, fromYaw: this.state.padYaw, padYaw: this.state.padYaw });
    return true;
  }

  /** The pilot's latest pose, kept in the state so the schedule resumes from there. */
  track(position: Vec3, yaw: number) {
    if (this.state.phase !== 'piloted') return;
    this.state = { ...this.state, from: position, padYaw: yaw };
  }

  /** The pilot let go: parked where it stands, or flying itself back to the pad from the `velocity` it had. */
  release(now: number, position: Vec3, yaw: number, grounded: boolean, velocity?: Vec3) {
    if (this.state.phase !== 'piloted') return;
    if (grounded) {
      this.set({ phase: 'landed', t0: now - DRONE_TIMING.spinDownMs * 0.6, until: now + this.opts.stayMs, from: position, fromYaw: yaw, padYaw: yaw });
      return;
    }
    this.startReturn(now, position, yaw, undefined, velocity);
  }

  update(now: number) {
    const s = this.state;
    const occupied = () => this.hooks.padOccupied?.() ?? false;
    switch (s.phase) {
      case 'away':
        if (now >= s.until) this.startApproach(now);
        break;
      case 'approach':
      case 'return':
        if (now >= s.until) {
          const from = droneHoverPoint(s.bearing);
          const yaw = this.pose(now).yaw;
          const phase = occupied() ? 'hold' : 'descend';
          this.set({ phase, t0: now, until: now + (phase === 'hold' ? DRONE_TIMING.holdMaxMs : DRONE_TIMING.descendMs), from, fromYaw: yaw });
        }
        break;
      case 'hold':
        if (now - s.t0 > DRONE_TIMING.holdSettleMs && !occupied()) {
          const p = this.pose(now);
          this.set({ phase: 'descend', t0: now, until: now + DRONE_TIMING.descendMs, from: p.position, fromYaw: p.yaw });
        } else if (now >= s.until) {
          this.startDepart(now); // gave up waiting: go around and leave
        }
        break;
      case 'descend': {
        const p = this.pose(now);
        if (p.altitude > 2.5 && occupied()) {
          // Wave-off: climb back to the hover point and wait.
          this.set({ phase: 'hold', t0: now, until: now + DRONE_TIMING.holdMaxMs, from: p.position, fromYaw: p.yaw, vel: p.velocity });
        } else if (now >= s.until) {
          this.set({ phase: 'landed', t0: now, until: now + this.opts.stayMs, from: PAD, fromYaw: s.padYaw });
        }
        break;
      }
      case 'landed':
        if (now >= s.until) {
          // Never leaves with someone aboard: try again a little later.
          if (this.hooks.aboard?.()) this.set({ ...s, until: now + 30_000 });
          else if (s.recalled) this.startReturn(now, s.from, s.padYaw, s.bearing);
          else this.startDepart(now);
        }
        break;
      case 'depart':
        if (now >= s.until) {
          this.set({ phase: 'away', t0: now, until: now + this.opts.intervalMs, from: droneFarPoint(s.bearing), fromYaw: this.pose(now).yaw });
        }
        break;
      case 'piloted':
        break;
    }
  }
}

/** Whether the drone could fly straight from a to b (skid points) without touching the platform. */
export function droneClearPath(sw: StaticWorld, a: Vec3, b: Vec3): boolean {
  const { R, world, info } = sw;
  const half = Math.max(BODY_HALF.x, BODY_HALF.z) + 0.1;
  const shape = new R.Cuboid(half, BODY_HALF.y + 0.05, half);
  const d = { x: b[0] - a[0], y: b[1] - a[1], z: b[2] - a[2] };
  const hit = world.castShape({ x: a[0], y: a[1] + BODY_HALF.y + 0.05, z: a[2] }, { x: 0, y: 0, z: 0, w: 1 }, d, shape, 0, 1, true, undefined, undefined, undefined, undefined, (c) => {
    const i = info.get(c.handle);
    return !!i && i.kind !== 'drone';
  });
  return !hit;
}

// ---------- flight model ----------

export interface DroneInput {
  /** -1..1 along the view direction. */
  forward: number;
  /** -1..1 to the right of the view direction. */
  right: number;
  /** -1..1, climb or descend. */
  up: number;
  /** View yaw: the drone turns to face it and moves relative to it. */
  yaw: number;
}

/** Skids to roof, out to the fans' rims, nose to tail: the box a route must have clear (droneClearPath). */
const BODY_HALF = { x: DRONE_EXTENT.halfSpan + 0.2, y: Math.max(DRONE.body.roof, DRONE_EXTENT.fanTop) / 2,
  z: Math.max(-DRONE.body.nose, DRONE.body.tail, -DRONE_EXTENT.fanFront, DRONE_EXTENT.fanBack) + 0.2 };
/**
 * What the flown drone collides with, in the body frame (heights above the skids): the hull
 * from the skids to the roof, and the fans' plane from under their hubs to the top of their
 * rims. Two volumes, not one box around both: under the fans there is 1.3 m of air, so the
 * skids come down onto the deck beside planters and bollards that the fans merely pass over,
 * while a rail, which stands higher than that, stops a fan. One box stood the drone on
 * whatever was under a fan, its skids in the air.
 */
const VOLUMES = [
  { half: { x: DRONE.body.halfWidth + 0.08, y: DRONE.body.roof / 2, z: (DRONE.body.tail - DRONE.body.nose) / 2 }, y: DRONE.body.roof / 2, z: (DRONE.body.nose + DRONE.body.tail) / 2 },
  {
    half: { x: BODY_HALF.x, y: (DRONE_EXTENT.fanTop - DRONE_EXTENT.fanUnder) / 2, z: (DRONE_EXTENT.fanBack - DRONE_EXTENT.fanFront) / 2 + 0.2 },
    y: (DRONE_EXTENT.fanTop + DRONE_EXTENT.fanUnder) / 2,
    z: (DRONE_EXTENT.fanFront + DRONE_EXTENT.fanBack) / 2,
  },
] as const;
/** How far under a runner the floor may be for the runner to be standing on it (m). */
const SKID_REACH = 0.25;

/**
 * Whether the drone, with its skids at `p`, stands on them: something solid under both ends of
 * both runners. The hull is longer and wider than its runners, so it can come to rest on a rail
 * or a deck's edge with the skids over the sea; that is held up, not landed.
 */
export function skidsSupported(sw: StaticWorld, p: Vec3, yaw: number): boolean {
  const { R, world, info } = sw;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const [side, , z] of DRONE.landing) {
    const ray = new R.Ray({ x: p[0] + side * c + z * s, y: p[1] + 0.3, z: p[2] - side * s + z * c }, { x: 0, y: -1, z: 0 });
    const hit = world.castRay(ray, 0.3 + SKID_REACH, true, undefined, undefined, undefined, undefined, (col) => {
      const i = info.get(col.handle);
      return !!i && i.kind !== 'drone';
    });
    if (!hit) return false;
  }
  return true;
}

/** Idle rpm on the ground, and the rpm the rotors must reach before the skids leave it. */
const ROTOR_IDLE = 0.35;
const ROTOR_LIFT = 0.8;
/**
 * How hard the flown drone accelerates (m/s2): to speed up, to brake, and on the ground. Each
 * is a lean (tiltFrom): 31 degrees to speed up, 39 to brake.
 */
const FLIGHT_ACCEL = { speedUp: 6, brake: 8, grounded: 3, vertical: 4.5 } as const;
/**
 * How fast an acceleration builds and fades (m/s3). The drone has to lean before it moves and
 * level before it stops, and leaning takes time: over half a second to the full lean. Faster,
 * and a tap on the stick threw the nose down and up again by all of it to move a metre.
 */
const FLIGHT_JERK = { horizontal: 10, vertical: 15 } as const;
/** How fast the turn itself picks up (rad/s2): the heading has inertia too. */
const YAW_ACCEL = 7;
/**
 * At speed and with the stick forward, the nose leads the way the drone is actually going by
 * no more than this (rad), so it banks round a turn instead of flying it sideways. Below
 * `from` m/s it points wherever the pilot looks; from `full` m/s the limit applies whole.
 */
const NOSE_LEAD = { max: 0.35, from: 8, full: 20 } as const;

/**
 * The acceleration to ask for when `error` is left to close (a speed, or a heading with `jerk`
 * as its angular acceleration): at most `max`, and little enough near the end that it can fade
 * to nothing at `jerk` by the time the error is gone. The last of the error closes in
 * proportion to it (`gain`, 1/s): the square root alone is so steep at nothing that a step of
 * the simulation overshoots it, and the drone would tremble in the hover.
 */
function easeTo(error: number, max: number, jerk: number, gain: number) {
  const e = Math.abs(error);
  return Math.min(max, gain * e, 0.9 * Math.sqrt(2 * jerk * e));
}
/** That gain for speeds: steady for simulation steps up to a thirtieth of a second. */
const SPEED_GAIN = 30;
/**
 * And for the speed over the water, where the acceleration is a lean: low enough that a small
 * correction takes a small lean, and the last of a stop levels out over a quarter of a second.
 */
const LEAN_GAIN = 5;

/**
 * Piloted flight. The Manta and Rescue VTOL share Rapier contact resolution,
 * with separate guidance and propulsion models.
 */
export class DroneFlight {
  /** The hull, then the fans' plane (VOLUMES). */
  private readonly colliders: RAPIER.Collider[];
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly sw: StaticWorld;
  readonly position = { x: 0, y: 0, z: 0 };
  readonly velocity = { x: 0, y: 0, z: 0 };
  yaw = 0;
  pitch = 0;
  roll = 0;
  private manta?: MantaController;
  rotor = ROTOR_IDLE;
  grounded = true;
  /** The acceleration it is flying with now: what it leans by. */
  private readonly accel = { x: 0, y: 0, z: 0 };
  private yawRate = 0;
  /** Whether the last step asked to climb. */
  private asking = false;

  /** Whether the rotors are still coming up to speed for a lift-off the pilot has asked for. */
  get spooling() {
    return this.grounded && this.asking && (this.manta !== undefined || this.rotor < ROTOR_LIFT);
  }

  constructor(sw: StaticWorld, start: Vec3, yaw: number) {
    this.sw = sw;
    const { R, world } = sw;
    this.colliders = VOLUMES.map((v) => world.createCollider(R.ColliderDesc.cuboid(v.half.x, v.half.y, v.half.z)));
    this.controller = world.createCharacterController(0.04);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setMaxSlopeClimbAngle(0.5);
    this.controller.setMinSlopeSlideAngle(0.6);
    this.controller.disableAutostep();
    this.controller.disableSnapToGround();
    this.controller.setApplyImpulsesToDynamicBodies(false);
    this.teleport(start, yaw);
  }

  teleport(p: Vec3, yaw: number) {
    this.position.x = p[0];
    this.position.y = p[1];
    this.position.z = p[2];
    this.velocity.x = this.velocity.y = this.velocity.z = 0;
    this.accel.x = this.accel.y = this.accel.z = 0;
    this.yawRate = 0;
    this.yaw = yaw;
    if (DRONE.model === 'manta') {
      this.pitch = this.roll = 0;
      this.asking = false;
      this.grounded = skidsSupported(this.sw, p, yaw);
      this.manta = new MantaController(!this.grounded);
      this.rotor = this.manta.rotor;
    }
    this.sync();
  }

  private sync() {
    const rotation = { x: 0, y: Math.sin(this.yaw / 2), z: 0, w: Math.cos(this.yaw / 2) };
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    VOLUMES.forEach((v, i) => {
      this.colliders[i].setTranslation({ x: this.position.x + v.z * s, y: this.position.y + v.y + 0.02, z: this.position.z + v.z * c });
      this.colliders[i].setRotation(rotation);
    });
  }

  /**
   * How far the drone can move of what it wants to, and whether its skids are on something.
   * Each volume takes what the one before it could move; a second round catches one that slid
   * along an obstacle into something the other would hit.
   */
  private move(desired: { x: number; y: number; z: number }) {
    const { info } = this.sw;
    const solid = (c: RAPIER.Collider) => {
      const i = info.get(c.handle);
      return !!i && i.kind !== 'drone';
    };
    let m = desired;
    let onSkids = false;
    for (let round = 0; round < 2; round++) {
      let changed = false;
      for (let i = 0; i < this.colliders.length; i++) {
        this.controller.computeColliderMovement(this.colliders[i], m, undefined, undefined, solid);
        const got = this.controller.computedMovement();
        if (i === 0) onSkids = this.controller.computedGrounded();
        if (Math.abs(got.x - m.x) + Math.abs(got.y - m.y) + Math.abs(got.z - m.z) > 1e-7) changed = true;
        m = { x: got.x, y: got.y, z: got.z };
      }
      if (!changed) break;
    }
    return { moved: m, onSkids };
  }

  step(input: DroneInput, dt: number) {
    if (!this.manta) return this.stepRescue(input, dt);
    const m = this.manta;
    this.asking = input.up > 0.05;
    if (this.grounded) {
      const ready = m.spool(this, this.asking, dt);
      this.rotor = m.rotor;
      if (!ready) return;
      this.grounded = false;
    }
    const below = this.groundBelow(Math.max(8, this.position.y + 2));
    m.fly(this, input, dt, below ?? Infinity, below === null ? DRONE.minSeaAltitude : null, DRONE.maxAltitude);
    this.rotor = m.rotor;
    const sink = this.velocity.y;
    // Rapier can report proximity during the flare before the runners touch.
    const stillDescending = below !== null && below > 0.03 && sink < -0.05;
    this.integrate(dt, this.asking || stillDescending);
    if (this.grounded) {
      m.land(sink);
      this.velocity.x = this.velocity.y = this.velocity.z = 0;
    }
  }

  private stepRescue(input: DroneInput, dt: number) {
    const fx = -Math.sin(input.yaw);
    const fz = -Math.cos(input.yaw);
    const rx = -fz;
    const rz = fx;
    let ix = fx * input.forward + rx * input.right;
    let iz = fz * input.forward + rz * input.right;
    const il = Math.hypot(ix, iz);
    if (il > 1) {
      ix /= il;
      iz /= il;
    }
    const up = Math.max(-1, Math.min(1, input.up));
    // On the ground it only lifts off, and only once the rotors have spooled up to lift rpm;
    // sideways input waits until it is airborne.
    const asking = up > 0.05;
    this.asking = asking;
    const lifting = asking && (!this.grounded || this.rotor >= ROTOR_LIFT);
    const flying = !this.grounded || lifting;
    const tx = flying ? ix * DRONE.maxSpeed : 0;
    const tz = flying ? iz * DRONE.maxSpeed : 0;
    let ty = up > 0 ? up * DRONE.maxClimb : up * DRONE.maxDescent;
    // Gentle on the last metres down, like a pilot easing it onto the deck.
    const below = this.groundBelow(Math.max(8, this.position.y + 2));
    if (ty < 0 && below !== null && below < 8) ty = Math.max(ty, -Math.max(0.6, below * 0.9));
    // Over open water (nothing solid under it down to the sea) it keeps a floor: the descent
    // eases out onto it, and from below it (flown off a low deck, or out from under the
    // platform) it climbs back up to it whatever the stick says.
    const overSea = below === null;
    const aboveFloor = this.position.y - DRONE.minSeaAltitude;
    if (overSea) ty = aboveFloor >= 0 ? Math.max(ty, -aboveFloor * 0.8) : Math.max(ty, Math.min(DRONE.maxClimb * 0.6, 0.4 - aboveFloor * 1.2));
    // Accelerates briskly and brakes harder, so it stops near where the pilot lets go. The
    // acceleration builds and fades at a limited rate, and the body leans by exactly that
    // acceleration (below): it leans as it sets off, and is level again as it comes to rest.
    const A = FLIGHT_ACCEL;
    const acc = this.accel;
    const hs = Math.hypot(this.velocity.x, this.velocity.z);
    const dvx = tx - this.velocity.x;
    const dvz = tz - this.velocity.z;
    const dl = Math.hypot(dvx, dvz);
    // How much of the change asked for is against the way it is going: all of it with the
    // stick let go or pulled back, none of it speeding up, part of it in a turn. (By the
    // speeds alone, pulling the stick back braked more gently than letting it go.)
    const against = dl > 1e-6 && hs > 1e-6 ? Math.max(0, -(dvx * this.velocity.x + dvz * this.velocity.z) / (dl * hs)) * Math.min(1, hs) : 0;
    const ah = this.grounded ? A.grounded : A.speedUp + (A.brake - A.speedUp) * against;
    const want = dl > 1e-6 ? easeTo(dl, ah, FLIGHT_JERK.horizontal, LEAN_GAIN) / dl : 0;
    const jx = dvx * want - acc.x;
    const jz = dvz * want - acc.z;
    const jk = Math.min(1, (FLIGHT_JERK.horizontal * dt) / Math.max(Math.hypot(jx, jz), 1e-9));
    acc.x += jx * jk;
    acc.z += jz * jk;
    this.velocity.x += acc.x * dt;
    this.velocity.z += acc.z * dt;
    const over = Math.hypot(this.velocity.x, this.velocity.z) / DRONE.maxSpeed;
    if (over > 1) {
      this.velocity.x /= over;
      this.velocity.z /= over;
    }
    const dvy = ty - this.velocity.y;
    const jy = Math.sign(dvy) * easeTo(dvy, A.vertical, FLIGHT_JERK.vertical, SPEED_GAIN) - acc.y;
    acc.y += Math.sign(jy) * Math.min(Math.abs(jy), FLIGHT_JERK.vertical * dt);
    this.velocity.y += acc.y * dt;
    if (this.grounded && !lifting) {
      this.velocity.y = Math.min(this.velocity.y, 0);
      acc.y = Math.min(acc.y, 0);
    }
    // Sea and ceiling limits.
    if (overSea && aboveFloor <= 0 && this.velocity.y < 0) this.velocity.y = acc.y = 0;
    if (this.position.y > DRONE.maxAltitude && this.velocity.y > 0) this.velocity.y = acc.y = 0;

    // Turn towards the view, or at speed towards as far ahead of its own course as it may.
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    let heading = input.yaw;
    if (input.forward > Math.abs(input.right) && speed > NOSE_LEAD.from) {
      const course = yawFacing(this.velocity.x, this.velocity.z);
      const lead = Math.PI + (NOSE_LEAD.max - Math.PI) * smooth((speed - NOSE_LEAD.from) / (NOSE_LEAD.full - NOSE_LEAD.from));
      heading = course + Math.max(-lead, Math.min(lead, angleDiff(course, input.yaw)));
    }
    const dyaw = angleDiff(this.yaw, heading);
    if (flying) {
      const rate = Math.sign(dyaw) * easeTo(dyaw, DRONE.maxYawRate, YAW_ACCEL, 2.5);
      this.yawRate += Math.max(-YAW_ACCEL * dt, Math.min(YAW_ACCEL * dt, rate - this.yawRate));
      this.yaw += this.yawRate * dt;
    } else {
      this.yawRate = 0;
    }

    this.integrate(dt, lifting);

    // It leans by the acceleration it flies with; on its skids it stands level.
    if (this.grounded) {
      const settle = Math.min(1, 12 * dt);
      this.pitch -= this.pitch * settle;
      this.roll -= this.roll * settle;
    } else {
      const tilt = tiltFrom([acc.x, 0, acc.z], [this.velocity.x, 0, this.velocity.z], this.yaw);
      this.pitch = tilt.pitch;
      this.roll = tilt.roll;
    }
    // On the ground the rotors idle, or spool up for a lift-off the pilot asks for; in the air
    // they work harder for a climb and for speed.
    const effort = this.grounded ? (asking ? 1.0 : ROTOR_IDLE) : 0.85 + 0.1 * Math.max(0, up) + (0.1 * speed) / DRONE.maxSpeed;
    const rate = this.grounded ? (asking ? 2.2 : 1.6) : 2.5;
    this.rotor += (Math.min(1.1, effort) - this.rotor) * Math.min(1, rate * dt);
  }

  private integrate(dt: number, keepFlying: boolean) {
    const acc = this.accel;
    const desired = { x: this.velocity.x * dt, y: this.velocity.y * dt, z: this.velocity.z * dt };
    this.sync();
    const { moved, onSkids } = this.move(desired);
    this.position.x += moved.x;
    this.position.y += moved.y;
    this.position.z += moved.z;
    // Hitting something stops the motion into it.
    // (A move of a fraction of a millimetre says nothing either way: the controller rounds it off.)
    const stopped = (got: number, asked: number) => Math.abs(asked) > 4e-4 && Math.abs(got) < Math.abs(asked) * 0.5;
    if (stopped(moved.x, desired.x)) {
      this.velocity.x *= 0.3;
      acc.x = 0;
    }
    if (stopped(moved.z, desired.z)) {
      this.velocity.z *= 0.3;
      acc.z = 0;
    }
    if (stopped(moved.y, desired.y)) {
      this.velocity.y = acc.y = 0;
      this.manta?.verticalContact();
    }
    // Landed takes a floor under the skids: stopped by a rail or a deck's edge under the hull, it hovers there.
    this.grounded =
      onSkids && !keepFlying && Math.hypot(this.velocity.x, this.velocity.z) < 2.5 && skidsSupported(this.sw, [this.position.x, this.position.y, this.position.z], this.yaw);
    if (this.grounded) {
      this.velocity.x *= Math.max(0, 1 - 6 * dt);
      this.velocity.z *= Math.max(0, 1 - 6 * dt);
    }
    this.sync();
  }

  /** Clearance under the skids, if anything solid is within `max` metres. */
  groundBelow(max: number): number | null {
    const { R, world, info } = this.sw;
    const ray = new R.Ray({ x: this.position.x, y: this.position.y + 0.3, z: this.position.z }, { x: 0, y: -1, z: 0 });
    const hit = world.castRay(ray, max + 0.3, true, undefined, undefined, undefined, undefined, (c) => {
      const i = info.get(c.handle);
      return !!i && i.kind !== 'drone';
    });
    return hit ? Math.max(0, hit.timeOfImpact - 0.3) : null;
  }

  get pose(): DronePose {
    const p: Vec3 = [this.position.x, this.position.y, this.position.z];
    return {
      visible: true,
      position: p,
      velocity: [this.velocity.x, this.velocity.y, this.velocity.z],
      yaw: this.yaw,
      pitch: this.pitch,
      roll: this.roll,
      rotor: this.rotor,
      motorRpm: this.manta && [...this.manta.rpm],
      skidCompression: this.manta?.skidCompression,
      altitude: altitudeOf(p),
    };
  }

  dispose() {
    this.sw.world.removeCharacterController(this.controller);
    for (const c of this.colliders) this.sw.world.removeCollider(c, false);
  }
}

// ---------- autopilot ----------

export type AutopilotStage = 'climb' | 'cruise' | 'hold' | 'descend' | 'landed' | 'stuck';

/** Heading the drone parks with on the pad: nose towards the platform. */
export const PAD_YAW = yawFacing(-1, 0);
/** Comfortable accelerations the autopilot plans with, well inside the flight model's limits. */
const AP_ACCEL = DRONE.model === 'manta' ? 0.8 : 3.5;
const AP_VACCEL = DRONE.model === 'manta' ? 0.45 : 2.5;
/** Within this of an intermediate waypoint, it carries on to the next one without stopping. */
const AP_PASS = 3;
/** Over the pad: how close (m) and slow (m/s) before it starts down. */
const AP_OVER_PAD = 1.2;

/**
 * Flies the drone home and puts it down on the pad, by working the same stick a pilot uses
 * (so the flight model, its limits and the platform's colliders all still apply): out from
 * under the deck if it is there, up to a safe height, across to above the pad, then straight
 * down, turning to the parking heading on the way. It holds above the pad while anyone stands
 * on the landing circle, and gives up if something stops it making progress.
 */
export class DroneAutopilot {
  stage: AutopilotStage = 'climb';
  private readonly route: Vec3[];
  private leg = 1;
  private best = Infinity;
  private sinceProgress = 0;

  /** `clear`: whether a straight flight from a to b would hit nothing (droneClearPath). */
  constructor(from: Vec3, clear: (a: Vec3, b: Vec3) => boolean) {
    const above: Vec3 = [PAD[0], DRONE_SAFE_Y, PAD[2]];
    const overPad = Math.hypot(from[0] - PAD[0], from[2] - PAD[2]) < AP_OVER_PAD * 2 && from[1] >= PAD[1] - 0.5;
    if (overPad) {
      // Already over the pad: straight down.
      this.route = [from, [PAD[0], from[1], PAD[2]]];
      this.stage = 'descend';
    } else {
      const out = climbOutRoute(from, clear);
      this.route = [...out, above];
      this.stage = out.length > 1 ? 'climb' : 'cruise';
    }
  }

  /** Straight-line distance left to the pad (m), for the instruments. */
  distanceHome(p: Vec3) {
    return Math.hypot(p[0] - PAD[0], p[1] - PAD[1], p[2] - PAD[2]);
  }

  /** The stick for this step. `padOccupied`: someone stands on the landing circle. */
  step(flight: DroneFlight, dt: number, padOccupied = false): DroneInput {
    const p: Vec3 = [flight.position.x, flight.position.y, flight.position.z];
    const hold: DroneInput = { forward: 0, right: 0, up: 0, yaw: flight.yaw };
    if (this.stage === 'landed' || this.stage === 'stuck') return hold;
    let want: Vec3 = [0, 0, 0];
    let yaw = flight.yaw;
    if (this.stage === 'descend' || this.stage === 'hold') {
      // Over the pad: hold position over its centre, turn to the parking heading, and go down
      // once it is lined up and nobody is on the circle.
      const dx = PAD[0] - p[0];
      const dz = PAD[2] - p[2];
      const k = Math.min(1, 2.5 / Math.max(1e-6, Math.hypot(dx, dz)));
      yaw = PAD_YAW;
      const lined = Math.abs(angleDiff(flight.yaw, PAD_YAW)) < 0.25 && Math.hypot(dx, dz) < AP_OVER_PAD;
      this.stage = padOccupied && p[1] - PAD[1] > 2.5 ? 'hold' : 'descend';
      const gain = DRONE.model === 'manta' ? 0.36 : 1.2;
      want = [dx * gain * k, this.stage === 'descend' && lined ? -DRONE.maxDescent : 0, dz * gain * k];
      if (flight.grounded) {
        this.stage = 'landed';
        return hold;
      }
      this.watchProgress(p[1] - PAD[1] + Math.hypot(dx, dz), dt);
    } else {
      const target = this.route[this.leg];
      const last = this.leg === this.route.length - 1;
      const d: Vec3 = [target[0] - p[0], target[1] - p[1], target[2] - p[2]];
      const dist = Math.hypot(d[0], d[1], d[2]);
      if ((!last && dist < AP_PASS) || (last && Math.hypot(d[0], d[2]) < AP_OVER_PAD && Math.abs(d[1]) < 1.5 && Math.hypot(flight.velocity.x, flight.velocity.z) < 1)) {
        this.leg++;
        this.best = Infinity;
        if (this.leg >= this.route.length) this.stage = 'descend';
        else this.stage = this.leg === this.route.length - 1 ? 'cruise' : 'climb';
        return this.step(flight, dt, padOccupied);
      }
      // Speed along the leg: as fast as the envelope allows, braking in time to stop at the
      // end of the last leg (intermediate waypoints are flown through).
      const dh = Math.hypot(d[0], d[2]);
      // The passenger preset must also slow before a corner. Otherwise the
      // long stopping distance carries it well past the start of a climb.
      const slow = last || DRONE.model === 'manta';
      const brakeH = slow ? Math.sqrt(2 * AP_ACCEL * dh) : DRONE.maxSpeed;
      const brakeV = Math.sqrt(2 * AP_VACCEL * Math.abs(d[1]));
      let vh = Math.min(DRONE.maxSpeed, brakeH);
      if (DRONE.model === 'manta') vh = Math.min(vh, dh * 0.34);
      let vy = Math.sign(d[1]) * Math.min(d[1] > 0 ? DRONE.maxClimb : DRONE.maxDescent, brakeV);
      // Keep to the straight line between waypoints: scale both so neither runs ahead.
      if (dh > 1e-3 && Math.abs(d[1]) > 1e-3) {
        const s = Math.min(vh / dh, Math.abs(vy / d[1]));
        vh = dh * s;
        vy = d[1] * s;
      }
      want = dh > 1e-3 ? [(d[0] / dh) * vh, vy, (d[2] / dh) * vh] : [0, vy, 0];
      // Face where it is going once it moves along; otherwise keep the heading.
      if (dh > 8) yaw = yawFacing(d[0], d[2]);
      this.watchProgress(dist, dt);
    }
    return toStick(want, yaw);
  }

  /** Gives up when the distance to go has not shrunk by half a metre in 8 seconds. */
  private watchProgress(dist: number, dt: number) {
    if (this.stage === 'hold' || dist < this.best - 0.5) {
      this.best = this.stage === 'hold' ? Infinity : dist;
      this.sinceProgress = 0;
    } else if ((this.sinceProgress += dt) > 8) {
      this.stage = 'stuck';
    }
  }
}

function angleDiff(a: number, b: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** The stick deflections that ask the flight model for world velocity `v` while facing `yaw`. */
function toStick(v: Vec3, yaw: number): DroneInput {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = -fz;
  const rz = fx;
  const forward = v[0] * fx + v[2] * fz;
  const manta = DRONE.model === 'manta';
  return {
    forward: forward / (manta && forward < 0 ? comfort.maxSpeedBack : DRONE.maxSpeed),
    right: (v[0] * rx + v[2] * rz) / (manta ? comfort.maxSpeedLat : DRONE.maxSpeed),
    up: v[1] > 0 ? v[1] / DRONE.maxClimb : v[1] / DRONE.maxDescent,
    yaw,
  };
}
