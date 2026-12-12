import { Group } from 'three/webgpu';
import { DIMS, type DronePose } from '@oilrig/shared';
import { Drone } from '../../world/drone.ts';
import { Or04, droneArmGeometry } from '../or04/index.ts';
import { OR04 } from '../or04/dims.ts';
import { createOriginalCabin } from '../originalCabin.ts';
import { U } from '../../state.ts';
import type { Values } from '../parameters.ts';

// Keep the host's transform on a parent. The aircraft owns its local pose and live display.
function aircraft(drone: Drone | Or04, rotorHz: number) {
  const group = new Group();
  group.add(drone.group);
  const pose: DronePose = {
    visible: true, position: [0, 0, 0], velocity: [0, 0, 0],
    yaw: 0, pitch: 0, roll: 0, altitude: 0, rotor: 0,
  };
  function update(dt: number, values: Values) {
    U.time.value += dt;
    pose.rotor = Number(values.rotorRpm) / (rotorHz * 60);
    drone.update(pose, dt, 0, true);
  }
  return { group, update };
}

export function manta() {
  return aircraft(new Drone(), DIMS.DRONE.rotorHz);
}

export function or04() {
  const drone = new Or04();
  const pearlArms = drone.rotorArms.geometry;
  const original = createOriginalCabin();
  const stockArms = droneArmGeometry();
  drone.group.add(original);
  const model = aircraft(drone, OR04.rotorHz);
  return {
    group: model.group,
    update(dt: number, values: Values) {
      original.visible = values.design === 'original';
      drone.cabin.group.visible = !original.visible;
      drone.rotorArms.geometry = original.visible ? stockArms : pearlArms;
      model.update(dt, values);
    },
  };
}
