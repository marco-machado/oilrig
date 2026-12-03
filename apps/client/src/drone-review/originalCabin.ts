import {
  BoxGeometry, BufferGeometry, CircleGeometry, ExtrudeGeometry, Group, Matrix4,
  Mesh, MeshStandardNodeMaterial, Shape, Vector2,
} from 'three/webgpu';
import { attribute, color, float, fract, max, mix, sin, smoothstep, vec2 } from 'three/tsl';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { DIMS } from '@oilrig/shared';
import { U } from '../state.ts';
import { droneCabinEnvelope, mergeAll } from '../world/drone.ts';
import { tubeGeometry } from '../world/structure.ts';

const D = DIMS.DRONE;
const FLOOR = D.body.floor;
const { halfWidthAt, roofAt } = droneCabinEnvelope;

function rounded(w: number, h: number, d: number, r: number, segments = 3) {
  return new RoundedBoxGeometry(w, h, d, segments, Math.min(r, w / 2, h / 2, d / 2));
}

/** The dashboard display: a horizon band, a heading tape and a few soft gauges, all in TSL. */
function screenMaterial(on: any) {
  const m = new MeshStandardNodeMaterial({ color: 0x06090c, roughness: 0.2, metalness: 0.1 });
  const uvn = attribute('uv', 'vec2') as any;
  const u = uvn.x;
  const v = uvn.y;
  const sea = color(0x7fd8e3);
  const rig = color(0xf2b40c);
  // Horizon: a bright line a third of the way down that breathes, over a dim sky/sea split.
  const horizon = float(0.62).add(sin(U.time.mul(0.7)).mul(0.015));
  const sky = smoothstep(horizon, horizon.add(0.5), v).mul(0.07);
  const line = smoothstep(0.02, 0.0, v.sub(horizon).abs()).mul(0.9);
  // Heading tape along the bottom: ticks sliding with time.
  const ticks = smoothstep(0.08, 0.0, fract(u.mul(18).add(U.time.mul(0.15))).sub(0.5).abs().sub(0.42).max(0)).mul(smoothstep(0.1, 0.09, v.sub(0.12).abs())).mul(0.55);
  // Two round gauges, left and right.
  const gauge = (cx: number) => {
    const d = vec2(u.sub(cx).mul(6.4), v.sub(0.6)).length();
    return smoothstep(0.02, 0.0, d.sub(0.22).abs()).mul(0.5).add(smoothstep(0.1, 0.0, d).mul(0.3));
  };
  const rings = max(gauge(0.14), gauge(0.86));
  const glow = sea.mul(sky.add(line).add(rings)).add(rig.mul(ticks));
  m.emissiveNode = glow.mul(on);
  return m;
}

/** The previous production interior, preserved for side-by-side inspection of the aircraft. */
export function createOriginalCabin() {
  const group = new Group();
  group.name = 'Original cabin';
  const dark = new MeshStandardNodeMaterial({ color: 0x1b1e22, roughness: 0.5, metalness: 0.45 });
  const seatMat = new MeshStandardNodeMaterial({ color: 0x2c3036, roughness: 0.82 });
  const seatTrim = new MeshStandardNodeMaterial({ color: 0x8e8a82, roughness: 0.7 });
  const floorMat = new MeshStandardNodeMaterial({ color: 0x25282c, roughness: 0.9 });
  const liner = new MeshStandardNodeMaterial({ color: 0xd8d4cc, roughness: 0.85 });

  // Cabin floor, cut to the shell a little below its top so it clears the belly all round.
  const edge: Vector2[] = [];
  for (let z = -1.7; z <= 1.9; z += 0.05) {
    const w = halfWidthAt(FLOOR - 0.025, z) - 0.012;
    if (w > 0.12) edge.push(new Vector2(w, z));
  }
  const floor = new ExtrudeGeometry(new Shape([...edge, ...edge.map((p) => new Vector2(-p.x, p.y)).reverse()]), { depth: 0.025, bevelEnabled: false });
  floor.rotateX(Math.PI / 2).translate(0, FLOOR, 0);
  group.add(new Mesh(floor, floorMat));

  // Bucket seats: base, cushion with bolsters, reclined backrest with a headrest.
  const seats: BufferGeometry[] = [];
  const trims: BufferGeometry[] = [];
  for (const [x, y, z] of D.seats) {
    const base = rounded(0.44, y - 0.07 - FLOOR, 0.42, 0.03);
    base.translate(x, (y - 0.07 + FLOOR) / 2, z + 0.02);
    trims.push(base);
    const cushion = rounded(0.54, 0.13, 0.52, 0.05);
    cushion.translate(x, y - 0.065, z);
    seats.push(cushion);
    for (const sx of [-1, 1]) {
      const bolster = rounded(0.09, 0.1, 0.46, 0.035);
      bolster.translate(x + sx * 0.24, y - 0.01, z + 0.02);
      seats.push(bolster);
    }
    const back = rounded(0.54, 0.64, 0.12, 0.05);
    back.rotateX(0.2);
    back.translate(x, y + 0.3, z + 0.3);
    seats.push(back);
    const wings = rounded(0.1, 0.5, 0.16, 0.04);
    for (const sx of [-1, 1]) {
      const wing = wings.clone();
      wing.rotateX(0.2);
      wing.translate(x + sx * 0.24, y + 0.25, z + 0.24);
      seats.push(wing);
    }
    const headrest = rounded(0.28, 0.16, 0.1, 0.04);
    headrest.rotateX(0.2);
    headrest.translate(x, y + 0.74, z + 0.4);
    seats.push(headrest);
  }
  group.add(new Mesh(mergeAll(seats), seatMat));
  group.add(new Mesh(mergeAll(trims), seatTrim));

  // Dashboard: a wide cowl with a glass display, on a pedestal, and a centre console.
  const dashParts: BufferGeometry[] = [];
  const cowl = rounded(1.9, 0.16, 0.42, 0.06);
  cowl.rotateX(-0.12);
  cowl.translate(0, 1.4, -1.5);
  dashParts.push(cowl);
  const pedestal = rounded(0.46, 1.34 - FLOOR, 0.3, 0.04);
  pedestal.translate(0, (1.34 + FLOOR) / 2, -1.48);
  dashParts.push(pedestal);
  const console = rounded(0.32, 0.3, 0.9, 0.05);
  console.translate(0, FLOOR + 0.15, -0.5);
  dashParts.push(console);
  // The pilot's side stick on a short console by the door.
  const stickBase = rounded(0.16, 0.08, 0.34, 0.03);
  stickBase.translate(-0.94, 1.28, -0.66);
  dashParts.push(stickBase);
  dashParts.push(tubeGeometry([-0.94, 1.3, -0.7], [-0.94, 1.5, -0.74], 0.018, 10));
  const grip = rounded(0.05, 0.1, 0.06, 0.02);
  grip.translate(-0.94, 1.54, -0.75);
  dashParts.push(grip);
  group.add(new Mesh(mergeAll(dashParts), dark));
  // Glare shield: a matte deck from the cowl forward over the nose cavity, sloping down with the glass.
  const shieldZ0 = -1.3;
  const shieldZ1 = -2.0;
  const shieldY = (z: number) => 1.45 + (1.3 - 1.45) * (z - shieldZ0) / (shieldZ1 - shieldZ0);
  const shieldEdge: Vector2[] = [];
  for (let z = shieldZ1; z <= shieldZ0 + 1e-6; z += 0.05) shieldEdge.push(new Vector2(halfWidthAt(shieldY(z), z) - 0.012, z));
  const shield = new ExtrudeGeometry(new Shape([...shieldEdge, ...shieldEdge.map((p) => new Vector2(-p.x, p.y)).reverse()]), { depth: 0.03, bevelEnabled: false });
  shield.rotateX(Math.PI / 2);
  const slope = (shieldY(shieldZ1) - shieldY(shieldZ0)) / (shieldZ1 - shieldZ0);
  shield.applyMatrix4(new Matrix4().set(1, 0, 0, 0, 0, 1, slope, shieldY(shieldZ0) - slope * shieldZ0, 0, 0, 1, 0, 0, 0, 0, 1));
  group.add(new Mesh(shield, new MeshStandardNodeMaterial({ color: 0x1f2225, roughness: 0.95 })));
  const screenOn = mix(float(1.6), float(0.25), U.nightLights);
  const screen = new BoxGeometry(1.6, 0.11, 0.01);
  screen.rotateX(-0.55);
  screen.translate(0, 1.5, -1.36);
  group.add(new Mesh(screen, screenMaterial(screenOn)));
  const consoleScreen = new BoxGeometry(0.22, 0.01, 0.3);
  consoleScreen.translate(0, FLOOR + 0.306, -0.7);
  group.add(new Mesh(consoleScreen, screenMaterial(screenOn.mul(0.6))));

  // Headliner panel with two dome lights.
  const domes: BufferGeometry[] = [];
  for (const z of [-0.2, 0.95]) {
    const dome = new CircleGeometry(0.07, 16);
    dome.rotateX(Math.PI / 2);
    dome.translate(0, roofAt(0, z) - 0.03, z);
    domes.push(dome);
  }
  const domeMaterial = new MeshStandardNodeMaterial({ color: 0xd8d4cc, roughness: 0.35 });
  domeMaterial.emissiveNode = color(0xdff2ff).mul(mix(float(2.5), float(0.5), U.nightLights));
  group.add(new Mesh(mergeAll(domes), domeMaterial));
  const sills: BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const sillBar = new BoxGeometry(0.08, 0.04, 2.5);
    sillBar.translate(s * (halfWidthAt(FLOOR + 0.02, 0.5) - 0.06), FLOOR + 0.04, 0.5);
    sills.push(sillBar);
  }
  group.add(new Mesh(mergeAll(sills), liner));

  for (const child of group.children) {
    const mesh = child as Mesh<BufferGeometry, MeshStandardNodeMaterial>;
    mesh.castShadow = !mesh.material.emissiveNode;
    mesh.receiveShadow = true;
  }
  return group;
}
