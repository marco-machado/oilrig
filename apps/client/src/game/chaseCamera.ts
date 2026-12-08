import type { PerspectiveCamera } from 'three/webgpu';
import { DRONE_EXTENT, type StaticWorld } from '@oilrig/shared';

/** How far short of a wall the camera stops (m): more than the near plane sees past. */
const MARGIN = 0.35;
/** With the boom shorter than this (m) the camera is in or right behind the figure's head. */
const CLOSE = 0.5;
// The circle enclosing all four fans' outer rims, at any viewing angle.
const AIRFRAME_RADIUS = DRONE_EXTENT.reach + 0.2;
/**
 * How stiffly the camera keeps up with the drone (1/s), and how far it may fall behind (m).
 * Accelerating at a m/s2 the drone pulls a/STIFFNESS^2 metres ahead of it: 1.2 m setting off,
 * 1.7 m back towards it under full braking.
 */
const STIFFNESS = 2.2;
const MAX_LAG = 3;

/**
 * A camera that follows the drone on a damped spring instead of being fixed to it: the drone
 * draws ahead as it speeds up, comes back as it brakes and swings out of the middle of the
 * picture in a turn. Fixed to the drone, the picture showed no motion at all but the lean.
 */
export class CameraLag {
  /** How far the camera is from where it would ride if fixed to the drone, and how that changes. */
  private readonly behind = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  private lastVelocity: readonly [number, number, number] | null = null;

  /** Brings the camera to where it rides when the drone is steady. */
  settle() {
    const b = this.behind;
    b.x = b.y = b.z = b.vx = b.vy = b.vz = 0;
    this.lastVelocity = null;
  }

  /** How far from its place the camera is this frame, following a drone that moves at `velocity`. */
  update(velocity: readonly [number, number, number], dt: number): { readonly x: number; readonly y: number; readonly z: number } {
    const b = this.behind;
    const last = this.lastVelocity;
    this.lastVelocity = velocity;
    if (!last || dt <= 0 || dt > 0.1) return b;
    const w = STIFFNESS;
    b.vx += (-w * w * b.x - 2 * w * b.vx) * dt - (velocity[0] - last[0]);
    b.vy += (-w * w * b.y - 2 * w * b.vy) * dt - (velocity[1] - last[1]);
    b.vz += (-w * w * b.z - 2 * w * b.vz) * dt - (velocity[2] - last[2]);
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    const far = Math.hypot(b.x, b.y, b.z) / MAX_LAG;
    if (far > 1) {
      b.x /= far;
      b.y /= far;
      b.z /= far;
    }
    return b;
  }
}

/**
 * The view from behind (V): the camera hangs on a boom behind what it follows (the player's
 * own figure on foot, the drone when aboard), swings round it with the view, and comes in
 * along the boom where something solid is in the way.
 */
export class ChaseCamera {
  on = false;
  private readonly sw: StaticWorld;
  private length = 0;
  /** How far behind the drone the camera trails. */
  readonly trail = new CameraLag();

  constructor(sw: StaticWorld) {
    this.sw = sw;
  }

  /** Too close behind the player's own figure to show it: the camera would look out of its head. */
  get close() {
    return this.length < CLOSE;
  }

  toggle() {
    this.on = !this.on;
    // Each time it is switched on the camera draws back from where the eyes were.
    this.length = 0;
    this.trail.settle();
  }

  /**
   * Puts the camera `boom` metres behind `target`, looking along the view (yaw, pitch) at it.
   * `aboard`: the drone's own colliders are not in the way of a camera that follows it.
   */
  place(camera: PerspectiveCamera, target: { x: number; y: number; z: number }, yaw: number, pitch: number, boom: number, dt: number, aboard: boolean) {
    const { R, world, info } = this.sw;
    if (aboard) {
      // Fit the tangent to the outer rim inside 90% of the horizontal field.
      // Still shorten the boom for obstacles, just as on foot.
      const tanX = camera.aspect * Math.tan(camera.fov * Math.PI / 360);
      boom = Math.max(boom, AIRFRAME_RADIUS * Math.hypot(1, 1 / (0.9 * tanX)));
    }
    const cp = Math.cos(pitch);
    const back = { x: Math.sin(yaw) * cp, y: -Math.sin(pitch), z: Math.cos(yaw) * cp };
    const hit = world.castRay(new R.Ray({ x: target.x, y: target.y, z: target.z }, back), boom + MARGIN, true, undefined, undefined, undefined, undefined, (c) => {
      const i = info.get(c.handle);
      return !!i && !(aboard && i.kind === 'drone');
    });
    // Right up against a wall there is no room behind at all: the camera comes in to the target.
    const free = hit ? Math.max(0, hit.timeOfImpact - MARGIN) : boom;
    // In at once when something comes between, out again gently.
    this.length = free < this.length ? free : this.length + (free - this.length) * Math.min(1, dt * 5);
    camera.position.set(target.x + back.x * this.length, target.y + back.y * this.length, target.z + back.z * this.length);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  }
}
