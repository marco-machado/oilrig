import { type Box3, MathUtils, Matrix4, Vector3, type PerspectiveCamera } from 'three/webgpu';

const vertical = new Vector3(0, 1, 0);
const north = new Vector3(0, 0, -1);

/**
 * The picture's right and up for a camera that looks back along `direction`, a unit vector. `toward`
 * is what the picture's up leans to: the sky, or north in a view from straight above or below.
 */
export function axes(direction: Vector3, toward = Math.abs(direction.y) > 0.999 ? north : vertical) {
  const right = new Vector3().crossVectors(toward, direction).normalize();
  return { right, up: new Vector3().crossVectors(direction, right) };
}

/** Puts the camera `distance` along `direction` from `target`, turned back to it. */
export function place(camera: PerspectiveCamera, target: Vector3, direction: Vector3, distance: number, toward?: Vector3) {
  const { right, up } = axes(direction, toward);
  camera.position.copy(target).addScaledVector(direction, distance);
  camera.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(right, up, direction));
}

/** The compass turn of an orbiting camera, read from the way it is turned: straight above its target its place does not tell. */
export function azimuth(camera: PerspectiveCamera) {
  const { x, z } = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  return Math.atan2(-z, x);
}

/** Keep the same lens on the short edge, so portrait stays clear of the studio fog. Returns the tangent of half its height. */
export function shortEdgeLens(camera: PerspectiveCamera, halfAngle: number) {
  const tan = Math.tan(MathUtils.degToRad(halfAngle)) / Math.min(1, camera.aspect);
  camera.fov = MathUtils.radToDeg(2 * Math.atan(tan));
  return tan;
}

/**
 * How far along `direction` from `target` this lens holds every point, with `margin` times the room
 * around them. Give it the `toward` the camera is placed with.
 */
export function fitDistance(
  points: Iterable<Vector3>, target: Vector3, direction: Vector3, camera: PerspectiveCamera, margin: number, toward?: Vector3,
) {
  const { right, up } = axes(direction, toward);
  const tanY = Math.tan(MathUtils.degToRad(camera.fov / 2));
  const tanX = tanY * camera.aspect;
  const p = new Vector3();
  let distance = 0;
  for (const point of points) {
    p.copy(point).sub(target);
    distance = Math.max(distance, p.dot(direction) + Math.max(Math.abs(p.dot(right)) / tanX, Math.abs(p.dot(up)) / tanY) * margin);
  }
  return distance;
}

/** Fits a box seen along `direction`, with this half angle of lens on the short edge. Returns its middle. */
export function fitBox(box: Box3, direction: Vector3, camera: PerspectiveCamera, halfAngle: number) {
  shortEdgeLens(camera, halfAngle);
  const target = box.getCenter(new Vector3());
  const corners = [box.min.x, box.max.x].flatMap(x =>
    [box.min.y, box.max.y].flatMap(y => [box.min.z, box.max.z].map(z => new Vector3(x, y, z))));
  place(camera, target, direction, fitDistance(corners, target, direction, camera, 1.1));
  return target;
}
