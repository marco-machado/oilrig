import { Group, MathUtils, Vector3, type PerspectiveCamera } from 'three/webgpu';
import { airframe, fans, rimHeight, rimWidth } from './airframe.ts';
import { cabin, seatX } from './cabin.ts';
import { finishes } from './finishes.ts';

export const references = {
  aircraft: new URL('./wishbone.webp', import.meta.url).href,
  seating: new URL('./02-cabin.webp', import.meta.url).href,
  cabin: new URL('./03-wide.webp', import.meta.url).href,
  pilot: new URL('./04-pilot.webp', import.meta.url).href,
  passenger: new URL('./05-passenger.webp', import.meta.url).href,
  aft: new URL('./06-aft.webp', import.meta.url).href,
};

export function createManta() {
  const group = new Group();
  group.name = 'Manta';
  const m = finishes();
  const { body, canopy, rotor, illuminate } = airframe(m);
  group.add(body, canopy, cabin(m));
  return { group, canopy, rotor, illuminate };
}

export function interiorCamera(view: string, camera: PerspectiveCamera) {
  const wide = view === 'cabin', seats = view === 'seating';
  const offset = view === 'pilot' ? -seatX : seatX;
  const eye = wide ? new Vector3(0, 1.95, -0.359) : seats ? new Vector3(0, 1.912, -2.258)
    : new Vector3(offset, 1.724, -0.689);
  const aim = wide ? new Vector3(0, 1.445, -1.74) : seats ? new Vector3(0, 1.327, -0.487)
    : new Vector3(offset * (view === 'passenger' ? 1.23 : 1.015), 1.459, -1.69);
  const fov = wide ? 66 : seats ? 53 : view === 'passenger' ? 54 : 59;
  const horizontal = wide || seats ? 0.85 : 0.39;
  camera.fov = Math.min(105, Math.max(fov, MathUtils.radToDeg(2 * Math.atan(horizontal / camera.aspect))));
  return { eye, aim };
}

export function exteriorCamera(view: string, camera: PerspectiveCamera) {
  if (view === 'cutaway') return {
    target: new Vector3(0, 1.16, -0.94), direction: new Vector3(-0.25, 1.8, -0.78).normalize(),
    distance: 4.42 / Math.min(1, camera.aspect * 0.94),
  };
  const target = new Vector3(0, 1.115, view === 'aft' ? 0.14 : -0.08);
  const direction = (view === 'aft' ? new Vector3(0.62, 0.445, 1) : new Vector3(-0.43, 0.595, -1)).normalize();
  const right = new Vector3(direction.z, 0, -direction.x).normalize();
  const up = direction.clone().cross(right);
  const tan = Math.tan(MathUtils.degToRad(camera.fov / 2));
  let distance = 0;
  const fit = (p: Vector3) => {
    p.sub(target);
    const margin = Math.max(Math.abs(p.dot(right)) / camera.aspect, Math.abs(p.dot(up)));
    distance = Math.max(distance, p.dot(direction) + 1.105 * margin / tan);
  };
  for (const side of [-1, 1]) {
    for (const f of fans) for (let i = 0; i < 64; i++) {
      const a = i * Math.PI / 32;
      for (const h of [-rimHeight, rimHeight]) fit(new Vector3(side * f.x + (f.radius + rimWidth) * Math.cos(a),
        f.y + h, f.z + (f.radius + rimWidth) * Math.sin(a)));
    }
    for (const z of [-2.59, 2.59]) fit(new Vector3(side * 0.9, 0, z));
  }
  return { target, direction, distance };
}
