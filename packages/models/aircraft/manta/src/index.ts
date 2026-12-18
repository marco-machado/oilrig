import { Group, type Material, Matrix4, type PerspectiveCamera, Vector3 } from 'three/webgpu';
import { airframe, lampPoint } from './airframe.ts';
import { cabin, displayAspect } from './cabin.ts';
import { finishes, lighting, type Lighting } from './finishes.ts';

import { flightDisplay, type Telemetry } from './display.ts';
import { definition, dimensions } from './definition.ts';

export { displayAspect };

/** Where its lamps are, in the body frame: the two headlamps' lenses, and the middle of the tail lamp. */
export const LAMPS = {
  head: [-1, 1].map((side) => lampPoint(false, side * 0.49, 0.033, 0)),
  tail: lampPoint(true, 0, 0.21, -0.14),
} as const;

function build(display: Material, light: Lighting) {
  const group = new Group();
  group.name = 'Manta';
  const m = finishes(light);
  const { body, canopy, rotor, gear } = airframe(m);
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
  function setLayout(parts: readonly { kind: string; position: readonly [number, number, number] }[]) {
    const seats = parts.filter(part => part.kind === 'seat');
    interior.seats.forEach((seat, i) => {
      const [x, y, z] = seats[i].position;
      const [, baseY, baseZ] = dimensions.seats[i];
      seat.position.set(x, y - baseY, z - baseZ);
    });
  }
  return { group, canopy, cabin: interior.group, rotor, gear, lamps: m.lamps, displayFits, setLayout };
}

export type { Telemetry } from './display.ts';
export { definition, dimensions } from './definition.ts';
export const parameters = definition.parameters;

export interface Inputs extends Telemetry {
  skidCompression?: number;
  exposure?: number;
  night?: number;
  ambient?: readonly [number, number, number];
}

/** Local-space, host-clocked visual. Angles are radians except for compass heading. */
export function createManta() {
  const light = lighting();
  const display = flightDisplay(displayAspect, light);
  const visual = build(display.material, light);
  let time = 0;
  function update(dt: number, input: Readonly<Inputs>) {
    time += dt;
    light.exposure.value = input.exposure ?? 1;
    light.nightLights.value = input.night ?? 0;
    if (input.ambient) light.ambient.value.set(...input.ambient);
    else light.ambient.value.set(1, 1, 1);
    const rpm = input.rotorRpm / (dimensions.rotorHz * 60);
    visual.rotor.update(dt, input.rotorRpm, input.motorRpm);
    // The host lowers the cabin. Shorten the struts around their upper mounts.
    const compression = input.skidCompression ?? 0;
    visual.gear.position.y = compression;
    visual.gear.scale.y = 1 - compression / 0.7;
    if (visual.cabin.visible) display.update(dt, input);
    const running = rpm > 0.05;
    const low = input.agl !== null && input.agl < 60 && input.agl > 0.4 && rpm > 0.5;
    const flash = running && time % 1 < 0.07;
    const bc = (time + 0.4) % 1.3;
    const blink = running && (bc < 0.07 || (bc > 0.2 && bc < 0.27));
    visual.lamps.head.value = 1 + (flash ? 2.5 : 0) + (low ? 0.8 * light.nightLights.value : 0);
    visual.lamps.tail.value = 1 + (blink ? 5 : 0);
  }
  return { ...visual, update };
}

export const settings = Object.fromEntries(Object.entries(parameters).map(([key, p]) => [key, p.initial]));
type Controls = Record<string, string | number | boolean>;
/** Flat control values use the display units declared in the schema. */
export function telemetry(values: Controls): Telemetry {
  return {
    rotorRpm: Number(values.rotorRpm), altitude: Number(values.altitude), agl: Number(values.agl),
    speed: Number(values.speed), climb: Number(values.climb), heading: Number(values.heading),
    pitch: Number(values.pitch) * Math.PI / 180, roll: Number(values.roll) * Math.PI / 180,
    occupied: Boolean(values.occupied),
  };
}
export function createModel(options: Controls = {}) {
  const model = createManta();
  const values = { ...settings, ...options };
  function update(dt: number, patch: Controls = {}) {
    Object.assign(values, patch);
    model.update(dt, telemetry(values));
  }
  update(0);
  return { ...model, update };
}

export { sill, halfWidthAt } from './airframe.ts';
