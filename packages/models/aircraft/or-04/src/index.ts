import { defaults, type Values } from '@oilrig/model-api';
import { Or04, droneArmGeometry } from './airframe.ts';
import { definition, OR04, type DronePose } from './definition.ts';
import { createOriginalCabin } from './originalCabin.ts';

export { definition, OR04 };

export function createModel(options: Values = {}) {
  const values = { ...defaults(definition.parameters), ...options };
  const drone = new Or04();
  const pearl = drone.cabin;
  const original = createOriginalCabin(drone.lighting);
  drone.group.add(original);
  const pearlArms = drone.rotorArms.geometry;
  const stockArms = droneArmGeometry();
  // The inactive geometry isn't reachable by a host traversing the scene on disposal.
  drone.rotorArms.material.addEventListener('dispose', () => {
    (drone.rotorArms.geometry === stockArms ? pearlArms : stockArms).dispose();
  });
  const pose: DronePose = {
    position: [0, 0, 0], velocity: [0, 0, 0], yaw: 0, pitch: 0, roll: 0, rotor: 0,
  };
  function update(dt: number, patch: Values = {}) {
    Object.assign(values, patch);
    original.visible = values.design === 'original';
    pearl.group.visible = !original.visible;
    drone.rotorArms.geometry = original.visible ? stockArms : pearlArms;
    pose.rotor = Number(values.rotorRpm) / (OR04.rotorHz * 60);
    drone.update(pose, dt);
  }
  update(0);
  return { group: drone.group, drone, pearl, original, pose, update };
}

export { section, droneCabinEnvelope } from './shell.ts';
