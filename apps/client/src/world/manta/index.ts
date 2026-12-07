import { Group, type Material, Matrix4, type PerspectiveCamera, Vector3 } from 'three/webgpu';
import { airframe, lampPoint } from './airframe.ts';
import { cabin } from './cabin.ts';
import { finishes } from './finishes.ts';

export { displayAspect } from './cabin.ts';

/** Where its lamps are, in the body frame: the two headlamps' lenses, and the middle of the tail lamp. */
export const LAMPS = {
  head: [-1, 1].map((side) => lampPoint(false, side * 0.49, 0.033, 0)),
  tail: lampPoint(true, 0, 0.21, -0.14),
} as const;

/**
 * The Manta: airframe, canopy and cabin, in its body frame. It carries no lights and flies
 * nowhere by itself: `Drone` (world/drone.ts) places it, turns its rotors, lights it and draws
 * on `display`, the material its pilot's screen shows.
 */
export function createManta(display: Material) {
  const group = new Group();
  group.name = 'Manta';
  const m = finishes();
  const { body, canopy, rotor } = airframe(m);
  const interior = cabin(m, display);
  group.add(body, canopy, interior.group);

  const projection = new Matrix4();
  const point = new Vector3();
  /** Whether the camera sees the whole of the pilot's display. */
  function displayFits(camera: PerspectiveCamera) {
    camera.updateMatrixWorld();
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(interior.screen.matrixWorld);
    for (const p of interior.rim) {
      point.copy(p).applyMatrix4(projection);
      if (Math.abs(point.x) > 0.98 || Math.abs(point.y) > 0.98 || point.z > 1 || point.z < -1) return false;
    }
    return true;
  }
  return { group, canopy, cabin: interior.group, rotor, lamps: m.lamps, displayFits };
}
