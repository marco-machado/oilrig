import {
  type BufferGeometry, CylinderGeometry, Group, LatheGeometry, Mesh, MeshStandardNodeMaterial,
  SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CharacterModel } from '@oilrig/model-api';

/** A self-balancing dispatch rider. Local dimensions are millimetres, with the axle along X. */
export function createCourier() {
  const root = new Group();
  root.name = 'Courier';
  root.scale.setScalar(0.001);
  const paint = (color: number, metalness = 0.15, roughness = 0.34, emissive = 0) =>
    new MeshStandardNodeMaterial({ color, metalness, roughness, emissive, emissiveIntensity: 2.4 });
  const yellow = paint(0xffb400), orange = paint(0xf04b20), cream = paint(0xfff3d7);
  const steel = paint(0xb3bec2, 0.8), graphite = paint(0x24313b, 0.46), black = paint(0x10161b, 0.1, 0.54);
  const rubber = paint(0x20232a, 0, 0.83), tread = paint(0x30343a, 0, 0.72);
  const glass = paint(0x041420, 0.32, 0.19), mint = paint(0x8bfff6, 0, 0.25, 0x35edeb);
  const red = paint(0xff3920, 0, 0.25, 0xff1900);
  type Point = [number, number, number];
  type Finish = typeof yellow;
  function put(parent: Group, geometry: BufferGeometry, finish: Finish, x: number, y: number, z: number) {
    const part = new Mesh(geometry, finish);
    part.position.set(x, y, z);
    part.castShadow = part.receiveShadow = true;
    parent.add(part);
    return part;
  }
  function box(parent: Group, finish: Finish, at: Point, size: Point, r: number) {
    return put(parent, new RoundedBoxGeometry(...size, 3, r), finish, ...at);
  }
  function rod(parent: Group, finish: Finish, start: Point, end: Point, radius: number, sides = 32) {
    const a = new Vector3(...start), b = new Vector3(...end);
    const mid = a.clone().lerp(b, 0.5);
    const part = put(parent, new CylinderGeometry(radius, radius, a.distanceTo(b), sides), finish, mid.x, mid.y, mid.z);
    part.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), b.sub(a).normalize());
    return part;
  }
  // Keep the wheel and fork on independent bearings, both centred on the axle.
  const axle = new Group(), wheel = new Group(), fork = new Group(), chassis = new Group();
  axle.position.y = 350;
  root.add(axle);
  axle.add(wheel, fork);
  fork.add(chassis);
  chassis.position.y = -350;
  // The rounded shoulders of the tyre roll into two staggered rows of angled tread blocks.
  const tyre = [[202,-103],[263,-133],[306,-130],[325,-119],[337,-87],[340,0],
    [337,87],[325,119],[306,130],[263,133],[202,103],[202,-103]];
  put(wheel, new LatheGeometry(tyre.map(([r,x]) => new Vector2(r,x)), 80), rubber, 0,0,0).rotation.z = -Math.PI/2;
  const lug = new RoundedBoxGeometry(122, 19, 41, 1, 5);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 32; i++) {
      const angle = (i + (side > 0 ? 0.32 : 0)) * Math.PI / 16;
      const block = put(wheel, lug, tread, side*62, 334.5*Math.cos(angle), 334.5*Math.sin(angle));
      block.rotation.set(angle, side*0.34, -side*0.085);
    }
    const hub = (parent: Group, finish: Finish, from: number, to: number, r: number) =>
      rod(parent, finish, [side*from,0,0], [side*to,0,0], r, 64);
    hub(wheel, graphite, 0, 116, 217);
    hub(wheel, steel, 115, 125, 200);
    hub(wheel, black, 124, 128, 178);
    hub(wheel, yellow, 127, 145, 125);
    for (let i = 0; i < 12; i++) {
      const a = i*Math.PI/6, y = 151*Math.cos(a), z = 151*Math.sin(a);
      rod(wheel, steel, [side*128,y,z], [side*136,y,z], 10, 6);
    }
    // The fork straddles the tyre and ties the motor into the chassis.
    const x = side*176;
    box(chassis, graphite, [x,563,-41], [65,470,123], 29).rotation.x = -0.19;
    box(chassis, yellow, [side*198,582,-45], [45,385,97], 22).rotation.x = -0.19;
    box(chassis, cream, [side*221,604,-49], [5,47,95], 2).rotation.x = -0.19;
    hub(fork, graphite, 140, 222, 90);
    hub(fork, steel, 222, 230, 69);
    hub(fork, black, 230, 238, 49);
    hub(fork, orange, 238, 246, 29);
    rod(chassis, steel, [x,418,34], [x,751,154], 14);
    rod(chassis, black, [x,574,90], [x,754,155], 23);
  }
  // A rolled mudguard with bright side piping wraps the crown of the wheel.
  for (const side of [-1,1]) {
    put(fork, new TorusGeometry(375, 11, 10, 56, 2.12), yellow, side*130,0,0)
      .rotation.set(0.52, Math.PI/2, 0);
  }
  const guard = new CylinderGeometry(376,376,263,56,1,true,-1.05,2.12);
  guard.rotateZ(Math.PI/2);
  guard.rotateX(-Math.PI/2);
  put(fork, guard, graphite, 0,0,0);
  box(chassis, black, [0,798,-14], [530,143,392], 65);
  box(chassis, yellow, [0,821,8], [546,111,391], 51);
  box(chassis, graphite, [0,813,205], [264,71,32], 16);
  for (let i = -3; i <= 3; i++) box(chassis, i === 3 ? mint : steel, [i*31,813,222], [15,43,6], 3).rotation.z = -0.28;
  rod(chassis, steel, [0,865,5], [0,961,5], 121);
  for (let i = 0; i < 4; i++) rod(chassis, black, [0,868+i*21,5], [0,881+i*21,5], 141);

  // Offset hard case, with a wraparound retaining strap, clasps and a raised mail emblem.
  const pack = new Group();
  chassis.add(pack);
  pack.position.set(82,965,-352);
  pack.rotation.x = -0.14;
  box(pack, graphite, [0,0,86], [472,345,126], 39);
  box(pack, orange, [0,0,0], [594,444,273], 50);
  box(pack, black, [0,118,0], [598,22,277], 10);
  box(pack, orange, [0,172,0], [602,93,288], 32);
  for (const s of [-1,1]) {
    box(pack, graphite, [s*200,0,0], [45,451,299], 16);
    box(pack, steel, [s*200,105,-152], [63,73,22], 9);
    box(pack, black, [s*200,109,-164], [40,28,6], 3);
    box(pack, red, [s*222,-154,-144], [85,23,11], 5);
  }
  box(pack, cream, [0,-26,-140], [212,130,13], 6);
  for (const s of [-1,1]) box(pack, orange, [s*49,-10,-148], [124,11,5], 2).rotation.z = s*0.59;

  // Canted helmet and inset glass. The eyes and curved smile are geometry, including at close range.
  const head = new Group(), eyes: Mesh[] = [];
  chassis.add(head);
  head.position.set(0,1121,46);
  head.rotation.set(-0.055,0.08,-0.06);
  box(head, yellow, [0,0,0], [738,419,488], 143);
  box(head, graphite, [0,0,157], [690,366,208], 103);
  box(head, black, [0,0,176], [661,338,181], 90);
  box(head, glass, [0,0,192], [625,303,165], 82);
  for (const s of [-1,1]) {
    eyes.push(box(head, mint, [s*117,15,259], [52,112,52], 26));
    for (let i = 0; i < 3; i++) {
      box(head, orange, [s*(159+i*19),-54,275], [11,27,6], 3).rotation.z = -0.35;
    }
    const ear = (m: Finish, from: number, to: number, r: number) =>
      rod(head,m,[s*from,0,0],[s*to,0,0],r,48);
    ear(black,345,387,125);
    ear(steel,387,400,102);
    ear(yellow,400,416,91);
    ear(graphite,416,423,64);
    ear(cream,423,429,39);
    for (let i = -1; i <= 1; i++) {
      box(head, black, [s*430,i*14,0], [4,7,42], 2);
      box(head, graphite, [s*165,i*30,-244], [99,13,8], 4);
    }
  }
  const smile = put(head,new TorusGeometry(52,8,10,32,1.72),mint,0,-10,276);
  smile.rotation.z = -Math.PI/2-0.86;
  box(head, black, [0,170,169], [538,29,210], 14);
  box(head, yellow, [0,188,169], [549,32,223], 16);
  for (const s of [-1,1]) box(head, graphite, [s*47,209,3], [34,6,222], 3);
  rod(head, graphite, [-224,181,-56], [-239,247,-66], 32);
  const aerial = new Group();
  aerial.position.set(-239,247,-66);
  head.add(aerial);
  rod(aerial, steel, [0,0,0], [-60,213,-30], 8);
  rod(aerial, black, [0,0,0], [-16,56,-8], 15);
  put(aerial, new SphereGeometry(32,24,16), orange, -60,213,-30);

  const update: CharacterModel['update'] = (_dt, { time, movement, travelTime }) => {
    const phase = time * Math.PI / 4;
    const idle = 1 - movement;
    const balance = Math.sin(phase * 3);
    const turn = Math.sin(phase * 2);
    const bump = Math.sin(phase * 13) + 0.38 * Math.sin(phase * 21);
    // A small corrective roll under the shifting weight, or a steady forward drive.
    const roll = idle * 0.098 * balance;
    axle.position.z = 350 * roll;
    wheel.rotation.x = roll + 3 * Math.PI / 4 * travelTime + movement * 0.14 * turn;
    axle.rotation.y = movement * 0.125 * turn;
    axle.rotation.z = idle * 0.027 * Math.sin(phase) + movement * 0.094 * turn;
    axle.position.y = 350 + 60 * Math.abs(axle.rotation.z) - 400 * axle.rotation.z ** 2;
    fork.rotation.x = idle * -0.042 * balance + movement * (0.16 + 0.024 * Math.sin(phase * 4));
    chassis.position.y = -350 + idle * 6 * turn + movement * (6 + 10 * bump);
    pack.rotation.x = -0.14 - 0.026 * movement * Math.sin(phase * 13 - 0.65);
    pack.position.y = 965 + 5 * movement * Math.sin(phase * 13 - 0.9);

    // Look around while waiting, and countersteer the head to stabilise the display on a turn.
    const glance = Math.tanh(2.8 * Math.sin(phase));
    head.rotation.x = -0.055 - fork.rotation.x * 0.72 + idle * 0.05 * Math.sin(phase * 4);
    head.rotation.y = 0.08 + idle * 0.24 * glance + movement * 0.1 * Math.sin(phase * 2 + 0.6);
    head.rotation.z = -0.06 + idle * 0.08 * turn - 0.55 * axle.rotation.z;
    aerial.rotation.x = idle * 0.12 * Math.sin(phase * 5) - movement * (0.31 + 0.14 * Math.sin(phase * 13 - 1));
    aerial.rotation.z = 0.09 * Math.sin(phase * 7) + 0.19 * movement * Math.sin(phase * 2 - 0.6);
    const blink = Math.pow(Math.max(0, Math.cos(phase * 3 - 2.3)), 52);
    for (const [i, eye] of eyes.entries()) {
      eye.position.x = (2*i - 1) * 117 + 26 * idle * glance;
      eye.scale.y = (1 - 0.88 * blink) * (1 - 0.14 * movement);
    }
    smile.scale.setScalar(1 + 0.16 * idle * turn);
  };
  // Keep host placement independent of the animated local transform.
  return { group: new Group().add(root), update };
}
