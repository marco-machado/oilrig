import type { PerspectiveCamera } from 'three/webgpu';
import { DIMS, type StaticWorld } from '@oilrig/shared';

/** How far short of a wall the camera stops (m): more than the near plane sees past. */
const MARGIN = 0.35;
/** With the boom shorter than this (m) the camera is in or right behind the figure's head. */
const CLOSE = 0.5;
// The circle enclosing all four outer duct rims, at any viewing angle.
const { armX, armZ, ductRadius } = DIMS.DRONE;
const AIRFRAME_RADIUS = Math.hypot(armX, armZ) + ductRadius + 0.2;

/**
 * The view from behind (V): the camera hangs on a boom behind what it follows (the player's
 * own figure on foot, the drone when aboard), swings round it with the view, and comes in
 * along the boom where something solid is in the way.
 */
export class ChaseCamera {
  on = false;
  private readonly sw: StaticWorld;
  private length = 0;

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
