import { ClippingGroup, MathUtils, Plane, Vector3, type PerspectiveCamera } from 'three/webgpu';
import { DIMS, seatPosition, type DronePose } from '@oilrig/shared';
import { Drone, droneArmGeometry } from '../world/drone.ts';
import { createOriginalCabin } from './originalCabin.ts';
import { createManta, exteriorCamera, interiorCamera, references } from './manta/index.ts';
import type { StudioModel } from './catalog.ts';

const D = DIMS.DRONE;
const pad = new Vector3(...D.pad);
const yaw = MathUtils.degToRad(40);
const vertical = new Vector3(0, 1, 0);
const world = (local: Vector3) => local.applyAxisAngle(vertical, yaw).add(pad);

/** Fit the real duct rims and skids at this lens and aspect, including in portrait. */
function aircraftDistance(camera: PerspectiveCamera, center: Vector3, direction: Vector3) {
  const right = new Vector3().crossVectors(vertical, direction).normalize();
  const up = new Vector3().crossVectors(direction, right);
  const tanY = Math.tan(MathUtils.degToRad(camera.fov / 2));
  const tanX = tanY * camera.aspect;
  const p = new Vector3();
  let distance = 0;
  const include = (x: number, y: number, z: number) => {
    p.set(x, y, z).sub(center);
    distance = Math.max(distance, p.dot(direction) + Math.max(Math.abs(p.dot(right)) / tanX, Math.abs(p.dot(up)) / tanY) * 1.13);
  };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    for (let i = 0; i < 48; i++) {
      const t = i * Math.PI / 24;
      const x = sx * D.armX + (D.ductRadius + 0.20) * Math.cos(t);
      const z = sz * D.armZ + (D.ductRadius + 0.20) * Math.sin(t);
      include(x, D.ductY - 0.24, z);
      include(x, D.ductY + 0.23, z);
    }
    include(sx * 1.1, 0, sz * 2.18);
  }
  return distance;
}

function droneCamera(view: string, camera: PerspectiveCamera) {
  const target = view === 'aircraft' ? new Vector3(0, 1.85, 0) : new Vector3(0, 1.26, -0.04);
  const direction = (view === 'aircraft' ? new Vector3(-0.33, 0.30, -1) : new Vector3(-0.32, 1.98, 0.82)).normalize();
  const distance = view === 'aircraft' ? aircraftDistance(camera, target, direction) : 7.45 / Math.min(1, camera.aspect * 0.91);
  return { target, direction, distance };
}

function exterior(camera: PerspectiveCamera, frame: ReturnType<typeof droneCamera>) {
  const { target, direction, distance } = frame;
  camera.position.copy(world(target.clone().addScaledVector(direction, distance)));
  return world(target);
}

export function createDroneModel(): StudioModel {
  const drone = new Drone();
  const pearl = drone.cabin;
  const gameArms = drone.rotorArms.geometry;
  const original = createOriginalCabin();
  const stockArms = droneArmGeometry();
  const clipped = new ClippingGroup();
  clipped.clippingPlanes = [new Plane(new Vector3(0, -1, 0), pad.y + 1.48)];
  clipped.clipShadows = true;
  clipped.add(drone.airframe);
  const stockRoof = new ClippingGroup();
  stockRoof.clippingPlanes = [new Plane(new Vector3(0, -1, 0), pad.y + 2.055)];
  stockRoof.clipShadows = true;
  stockRoof.add(original);
  drone.group.add(clipped, stockRoof);
  const pose: DronePose = {
    visible: true, position: D.pad, velocity: [0, 0, 0], yaw, pitch: 0, roll: 0, rotor: 0, altitude: 0,
  };
  drone.update(pose, 1, pad.y, true);
  return {
    group: drone.group,
    inspect: { drone, pearl, original, clipped, pose },
    reference: () => ({ src: new URL('./reference.png', import.meta.url).href, title: 'Cabin reference' }),
    variant(value) {
      original.visible = value === 'original';
      pearl.group.visible = !original.visible;
      drone.rotorArms.geometry = original.visible ? stockArms : gameArms;
    },
    frame(view, camera) {
      clipped.enabled = stockRoof.enabled = view === 'cutaway';
      pearl.canopy.visible = !clipped.enabled;
      if (view === 'aircraft' || view === 'cutaway') {
        camera.fov = view === 'aircraft' ? 35 : 37;
        return exterior(camera, droneCamera(view, camera));
      }
      const cabin = view === 'cabin';
      const pilot = view === 'pilot';
      camera.fov = pilot ? 72 : cabin ? 61 : 74;
      if (!pilot && camera.aspect < 1) {
        const portraitLens = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(35)) / camera.aspect));
        camera.fov = Math.min(100, Math.max(camera.fov, portraitLens));
      }
      if (pilot) {
        camera.position.fromArray(seatPosition(pose, 0, D.seatedEye));
        camera.rotation.set(D.boardingPitch, pose.yaw, 0, 'YXZ');
      } else {
        const eye = cabin ? new Vector3(-0.34, 2.24, camera.aspect < 0.9 ? 0.17 : -0.14) : new Vector3(0.025, 2.08, -1.67);
        camera.position.copy(world(eye));
        camera.lookAt(world(cabin ? new Vector3(0.085, 1.30, -1.27) : new Vector3(0, 1.49, 0.35)));
      }
      return null;
    },
    animate(dt, speed) {
      pose.rotor = speed;
      drone.update(pose, dt, pad.y, true);
    },
  };
}

export function createMantaModel(): StudioModel {
  const manta = createManta();
  manta.group.position.copy(pad);
  manta.group.rotation.y = yaw;
  return {
    group: manta.group,
    inspect: { manta },
    reference(view) {
      const angle = view === 'cutaway' ? 'seating' : view;
      return { src: references[angle as keyof typeof references], title: 'Manta · ' + angle + ' reference' };
    },
    frame(view, camera) {
      manta.canopy.visible = view !== 'cutaway' && view !== 'seating';
      if (view === 'aircraft' || view === 'cutaway' || view === 'aft') {
        camera.fov = view === 'cutaway' ? 37 : 27;
        return exterior(camera, exteriorCamera(view, camera));
      }
      const { eye, aim } = interiorCamera(view, camera);
      camera.position.copy(world(eye));
      camera.lookAt(world(aim));
      return null;
    },
    animate(dt, speed) { manta.rotor.update(dt, speed); },
    update(exposure, night) { manta.illuminate(exposure, night); },
  };
}
