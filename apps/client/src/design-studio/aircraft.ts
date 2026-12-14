import {
  ClippingGroup, Group, MathUtils, Mesh, MeshStandardNodeMaterial, Plane, PointLight, SpotLight, Vector3,
  type Material, type PerspectiveCamera,
} from 'three/webgpu';
import { builtinGIContext, color, float, mix, normalWorld, uniform } from 'three/tsl';
import { createRescueVTOL } from '@marco.machado/rescue-vtol';
import { DIMS, type DronePose } from '@oilrig/shared';
import { createManta, LAMPS, definition as mantaSpec, telemetry } from '@marco.machado/manta';
import { definition as rescueSpec } from '@marco.machado/rescue-vtol/definition';
import { U } from '../state.ts';
import { exteriorCamera, interiorCamera, references } from './manta/index.ts';
import { OR04 } from './or04/dims.ts';
import { Or04, droneArmGeometry } from './or04/index.ts';
import { createOriginalCabin } from './originalCabin.ts';
import type { StudioModel } from './model.ts';
import type { Parameter } from './parameters.ts';

const rotors = (max: number): Parameter => ({
  type: 'range', label: 'Rotor speed', min: 0, max, step: 1, initial: 0, unit: ' rpm',
});

// All aircraft stand on the same spot on the helipad, turned the same way.
const pad = new Vector3(...DIMS.DRONE.pad);
const yaw = MathUtils.degToRad(40);
const vertical = new Vector3(0, 1, 0);
const world = (local: Vector3) => local.applyAxisAngle(vertical, yaw).add(pad);
const parked = (): DronePose => ({
  visible: true, position: DIMS.DRONE.pad, velocity: [0, 0, 0], yaw, pitch: 0, roll: 0, rotor: 0, altitude: 0,
});

function exterior(camera: PerspectiveCamera, frame: { target: Vector3; direction: Vector3; distance: number }) {
  const { target, direction, distance } = frame;
  camera.position.copy(world(target.clone().addScaledVector(direction, distance)));
  return world(target);
}

/** Match the concept sheet. A small horizontal offset holds the nose to the left in the overhead view. */
const rescueViews: Record<string, Vector3> = {
  aircraft: new Vector3(-0.7, 0.545, -1),
  front: new Vector3(0, 0.105, -1),
  profile: new Vector3(-1, 0.02, 0),
  top: new Vector3(-0.00001, 1, 0),
  rear: new Vector3(0, 0.07, 1),
};

/** Frame the actual silhouette, including the offset between front and rear fans. */
function rescueCamera(group: Group, view: string, camera: PerspectiveCamera) {
  const direction = rescueViews[view].clone().normalize().applyAxisAngle(vertical, yaw);
  const right = new Vector3().crossVectors(vertical, direction).normalize();
  const up = new Vector3().crossVectors(direction, right);
  const target = pad.clone();
  target.y += 1.8;
  // Keep the same lens on the short edge in portrait to stay clear of the studio fog.
  const tan = Math.tan(MathUtils.degToRad(view === 'top' ? 13 : 10)) / Math.min(1, camera.aspect);
  camera.fov = MathUtils.radToDeg(2 * Math.atan(tan));
  const halfHeight = tan / 1.13, halfWidth = halfHeight * camera.aspect;
  let left = Infinity, bottom = Infinity, rightmost = -Infinity, top = -Infinity;
  const p = new Vector3();
  group.updateMatrixWorld();
  group.traverse(node => {
    if (!(node instanceof Mesh) || node.parent?.userData.modelKitHelper) return;
    const positions = node.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      p.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld).sub(target);
      const x = p.dot(right), y = p.dot(up), depth = p.dot(direction);
      // Each point nearer the camera needs extra space on both sides for perspective.
      left = Math.min(left, x - depth * halfWidth);
      rightmost = Math.max(rightmost, x + depth * halfWidth);
      bottom = Math.min(bottom, y - depth * halfHeight);
      top = Math.max(top, y + depth * halfHeight);
    }
  });
  target.addScaledVector(right, (left + rightmost) / 2).addScaledVector(up, (bottom + top) / 2);
  const distance = Math.max((rightmost - left) / halfWidth, (top - bottom) / halfHeight) / 2;
  camera.position.copy(target).addScaledVector(direction, distance);
  return target;
}

/** Add the hemisphere fill to the aircraft's finishes only. World up stays independent of pad placement. */
function rescueFill(root: Group) {
  const strength = uniform(1.5);
  const skyWeight = normalWorld.y.mul(0.5).add(0.5);
  const irradiance = mix(color(0xf6e9d4), color(0xd3e4ff), skyWeight).mul(strength);
  const fill = builtinGIContext(float(1), irradiance);
  const finishes = new Map<Material, MeshStandardNodeMaterial>();
  function finish(source: Material) {
    let material = finishes.get(source);
    if (!material) {
      material = new MeshStandardNodeMaterial().copy(source);
      material.contextNode = fill;
      finishes.set(source, material);
    }
    return material;
  }
  root.traverse(part => {
    if (!(part instanceof Mesh)) return;
    // The shroud rings use a different finish for each surface.
    part.material = Array.isArray(part.material) ? part.material.map(finish) : finish(part.material);
  });
  return { strength, hull: [...finishes.values()].find(m => m.name === 'matHullOlive')! };
}

export function createRescueModel(): StudioModel {
  const rescueVTOL = createRescueVTOL();
  const group = new Group();
  group.name = 'Rescue VTOL on the helipad';
  group.position.copy(pad);
  group.rotation.y = yaw;
  const { strength, hull } = rescueFill(rescueVTOL.group);
  group.add(rescueVTOL.group);
  return {
    group,
    parameters: rescueSpec.parameters,
    inspect: { rescueVTOL },
    reference: () => ({ src: new URL('./rescue-vtol.jpg', import.meta.url).href, title: 'Heavy Rescue VTOL reference' }),
    frame: (view, camera) => rescueCamera(group, view, camera),
    update(dt, { rotorRpm, params, night }) {
      rescueVTOL.group.scale.setScalar(Number(params.length) / 12);
      hull.color.set(String(params.color));
      rescueVTOL.update(dt, { rotorRpm, nacelleTiltRad: MathUtils.degToRad(Number(params.tilt)) });
      strength.value = night ? 0.52 : 1.5;
    },
  };
}

export function createMantaModel(): StudioModel {
  const manta = createManta();
  const eyes: Vector3[] = [];
  manta.group.position.copy(pad);
  manta.group.rotation.y = yaw;
  const tail = new PointLight(0xff0501, 0.08, 6, 2);
  tail.name = 'Tail light spill';
  tail.position.copy(LAMPS.tail);
  const cabin = new PointLight(0xbfe6ff, 0.3, 4, 2);
  cabin.position.set(0, 1.87, -0.54);
  manta.group.add(tail, cabin);
  // The Studio's own light on what stands in front of it: a beam from each headlamp, which
  // the game leaves to one aimed lamp that comes on to land by.
  const headlights = LAMPS.head.map((lamp, i) => {
    const light = new SpotLight(0xddefff, 1, 9, 0.7, 0.87);
    light.name = 'Manta headlight';
    light.position.copy(lamp);
    light.target.position.set((2 * i - 1) * 0.72, 0, -4.94);
    manta.group.add(light, light.target);
    return light;
  });
  return {
    group: manta.group,
    parameters: mantaSpec.parameters,
    setLayout(parts) {
      manta.setLayout(parts);
      eyes.splice(0, eyes.length, ...parts.filter(p => p.kind === 'camera').map(p => new Vector3(...p.position)));
    },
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
      if (view === 'pilot' || view === 'passenger') {
        const mount = eyes[view === 'pilot' ? 0 : 1];
        if (mount) {
          aim.sub(eye).add(mount);
          eye.copy(mount);
        }
      }
      camera.position.copy(world(eye));
      camera.lookAt(world(aim));
      return null;
    },
    update(dt, { rotorRpm, exposure, night, params }) {
      const readings = telemetry(params);
      manta.update(dt, { ...readings, rotorRpm, exposure, night: U.nightLights.value, ambient: U.ambient.value.toArray() });
      tail.intensity = (night ? 0.87 : 0.08) / Math.max(0.07, exposure);
      cabin.intensity = readings.occupied ? 0.3 : 0;
      // Keep the beams' pools consistent as the sky adapts or the backdrop changes.
      for (const light of headlights) light.intensity = (night ? 34 : 13) / exposure;
    },
  };
}

/** Fit the OR-04's duct rims and skids at this lens and aspect, including in portrait. */
function or04Distance(camera: PerspectiveCamera, center: Vector3, direction: Vector3) {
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
      const x = sx * OR04.armX + (OR04.ductRadius + 0.20) * Math.cos(t);
      const z = sz * OR04.armZ + (OR04.ductRadius + 0.20) * Math.sin(t);
      include(x, OR04.ductY - 0.24, z);
      include(x, OR04.ductY + 0.23, z);
    }
    include(sx * 1.1, 0, sz * 2.18);
  }
  return distance;
}

function or04Camera(view: string, camera: PerspectiveCamera) {
  const target = view === 'aircraft' ? new Vector3(0, 1.85, 0) : new Vector3(0, 1.26, -0.04);
  const direction = (view === 'aircraft' ? new Vector3(-0.33, 0.30, -1) : new Vector3(-0.32, 1.98, 0.82)).normalize();
  const distance = view === 'aircraft' ? or04Distance(camera, target, direction) : 7.45 / Math.min(1, camera.aspect * 0.91);
  return { target, direction, distance };
}

/** The OR-04, the four-seater the Manta replaced: kept as it was, with both of its cabins. */
export function createOr04Model(): StudioModel {
  const drone = new Or04();
  const pearl = drone.cabin;
  const pearlArms = drone.rotorArms.geometry;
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
  const pose = parked();
  drone.update(pose, 1);
  return {
    group: drone.group,
    parameters: {
      design: { type: 'select', label: 'Cabin', initial: 'pearl', options: [
        { value: 'original', label: 'Original' }, { value: 'pearl', label: 'Pearl' },
      ] },
      rotorRpm: rotors(OR04.rotorHz * 60),
    },
    inspect: { drone, pearl, original, clipped, pose },
    reference: () => ({ src: new URL('./reference.png', import.meta.url).href, title: 'Cabin reference' }),
    frame(view, camera) {
      clipped.enabled = stockRoof.enabled = view === 'cutaway';
      pearl.canopy.visible = !clipped.enabled;
      if (view === 'aircraft' || view === 'cutaway') {
        camera.fov = view === 'aircraft' ? 35 : 37;
        return exterior(camera, or04Camera(view, camera));
      }
      const cabin = view === 'cabin';
      const pilot = view === 'pilot';
      camera.fov = pilot ? 72 : cabin ? 61 : 74;
      if (!pilot && camera.aspect < 1) {
        const portraitLens = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(35)) / camera.aspect));
        camera.fov = Math.min(100, Math.max(camera.fov, portraitLens));
      }
      if (pilot) {
        const [x, y, z] = OR04.seats[0];
        camera.position.copy(world(new Vector3(x, y + OR04.seatedEye, z)));
        camera.rotation.set(OR04.boardingPitch, yaw, 0, 'YXZ');
      } else {
        const eye = cabin ? new Vector3(-0.34, 2.24, camera.aspect < 0.9 ? 0.17 : -0.14) : new Vector3(0.025, 2.08, -1.67);
        camera.position.copy(world(eye));
        camera.lookAt(world(cabin ? new Vector3(0.085, 1.30, -1.27) : new Vector3(0, 1.49, 0.35)));
      }
      return null;
    },
    update(dt, { params, rotorRpm }) {
      original.visible = params.design === 'original';
      pearl.group.visible = !original.visible;
      drone.rotorArms.geometry = original.visible ? stockArms : pearlArms;
      pose.rotor = rotorRpm / (OR04.rotorHz * 60);
      drone.update(pose, dt);
    },
  };
}
