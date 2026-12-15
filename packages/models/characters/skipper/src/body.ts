import {
  type BufferGeometry, CatmullRomCurve3, CylinderGeometry, Group, LatheGeometry, Mesh,
  MeshStandardNodeMaterial, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3,
} from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CharacterModel } from '@oilrig/model-api';

type Point = [number, number, number];

/** A one-atmosphere diving suit. Dimensions in millimetres, face toward +Z. */
export function createSkipper() {
  const body = new Group();
  body.name = 'Skipper';
  body.scale.setScalar(0.001);
  const paint = (color: number, metalness = 0.2, roughness = 0.34) =>
    new MeshStandardNodeMaterial({ color, metalness, roughness });
  const teal = paint(0x108985), deep = paint(0x08545c), ivory = paint(0xffedbf);
  const brass = paint(0xeaa74f, 0.79, 0.29), bronze = paint(0x955124, 0.66);
  const rubber = paint(0x13202b, 0.08, 0.63), seam = paint(0x30404a, 0.3, 0.47);
  const glass = paint(0x041929, 0.45, 0.16), coral = paint(0xf45b31);
  const light = new MeshStandardNodeMaterial({ color: 0xbcfff9, emissive: 0x71ffed, emissiveIntensity: 1.8 });

  // Author the suit in one standing pose, then bake the fittings around each joint.
  type Finish = MeshStandardNodeMaterial;
  const batches = new Map<Group, Map<Finish, BufferGeometry[]>>();
  const origins = new Map<Group, Vector3>([[body, new Vector3()]]);
  function joint(name: string, parent: Group, pivot: Point) {
    const g = new Group();
    g.name = name;
    origins.set(g, new Vector3(...pivot));
    g.position.set(...pivot).sub(origins.get(parent)!);
    parent.add(g);
    batches.set(g, new Map());
    return g;
  }
  const torso = joint('Suit', body, [0, 590, 0]);
  const helmet = joint('Helmet', torso, [0, 1090, 0]);
  const eyes = joint('Eyes', helmet, [0, 1364, 316]);
  let part = torso;
  function put(m: MeshStandardNodeMaterial, g: BufferGeometry, p: Point) {
    const finishes = batches.get(part)!;
    if (!finishes.has(m)) finishes.set(m, []);
    const pivot = origins.get(part)!;
    finishes.get(m)!.push(g.translate(p[0] - pivot.x, p[1] - pivot.y, p[2] - pivot.z));
  }
  function oval(m: Finish, p: Point, x: number, y: number, z: number) {
    put(m, new SphereGeometry(1, 36, 24).scale(x, y, z), p);
  }
  function block(m: Finish, p: Point, x: number, y: number, z: number, r: number, tilt = 0) {
    put(m, new RoundedBoxGeometry(x, y, z, 3, r).rotateZ(tilt), p);
  }
  function disc(m: Finish, p: Point, r: number, h: number, axis: 'x' | 'y' | 'z' = 'y', n = 48) {
    const g = new CylinderGeometry(r, r, h, n);
    if (axis === 'z') g.rotateX(Math.PI / 2);
    if (axis === 'x') g.rotateZ(Math.PI / 2);
    put(m, g, p);
  }
  function ring(m: Finish, p: Point, r: number, tube: number, vertical = false) {
    const g = new TorusGeometry(r, tube, 12, 64);
    if (!vertical) g.rotateX(Math.PI / 2);
    put(m, g, p);
  }
  function hose(m: Finish, r: number, points: Point[]) {
    const path = new CatmullRomCurve3(points.map(p => new Vector3(...p)));
    put(m, new TubeGeometry(path, 36, r, 12), [0, 0, 0]);
  }

  // Bell-shaped enamel cuirass and pressure collar.
  const profile = [[0, 635], [180, 635], [202, 657], [212, 705], [233, 870],
    [237, 932], [232, 970], [216, 1001], [181, 1025], [0, 1025]];
  put(teal, new LatheGeometry(profile.map(([r, h]) => new Vector2(r, h)), 64).scale(1, 1, 0.85), [0, 0, 0]);
  oval(rubber, [0, 623, 0], 208, 115, 164);
  disc(deep, [0, 1022, 0], 221, 74);
  ring(brass, [0, 1002, 0], 222, 12);
  ring(brass, [0, 1054, 0], 221, 15);
  disc(rubber, [0, 1080, 0], 194, 40);
  block(rubber, [0, 682, 0], 442, 72, 374, 35);
  block(brass, [0, 682, 193], 122, 73, 25, 12);
  block(bronze, [0, 682, 207], 86, 44, 10, 6);
  for (const x of [-22, 0, 22]) block(brass, [x, 682, 214], 10, 30, 6, 3);

  // Recessed pressure gauge with a red needle and a calibrated arc.
  disc(bronze, [0, 870, 197], 87, 49, 'z');
  disc(ivory, [0, 870, 223], 73, 8, 'z');
  ring(brass, [0, 870, 225], 76, 10, true);
  for (let i = -6; i <= 6; i++) {
    const a = i * Math.PI / 9;
    block(i > 3 ? coral : rubber, [56 * Math.sin(a), 870 + 56 * Math.cos(a), 228], 5, i % 3 ? 9 : 17, 3, 1, -a);
  }
  block(coral, [12, 886, 231], 9, 68, 5, 2, -0.64);
  disc(rubber, [0, 870, 236], 11, 8, 'z');

  // A convex dark viewport sits proud of the spherical helmet.
  part = helmet;
  oval(teal, [0, 1347, 0], 320, 322, 299);
  disc(bronze, [0, 1347, 181], 251, 77, 'z');
  ring(brass, [0, 1347, 220], 239, 16, true);
  disc(brass, [0, 1347, 225], 233, 35, 'z');
  ring(rubber, [0, 1347, 245], 200, 13, true);
  oval(glass, [0, 1347, 239], 197, 197, 84);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    disc(bronze, [220 * Math.cos(a), 1347 + 220 * Math.sin(a), 247], 10, 10, 'z', 6);
  }
  disc(bronze, [0, 1660, 0], 78, 22);
  disc(brass, [0, 1676, 0], 61, 14);
  disc(coral, [0, 1691, 0], 43, 16, 'y', 8);

  const limbs: { s: number; arm: Group; elbow: Group; thigh: Group; shin: Group; boot: Group }[] = [];
  for (const s of [-1, 1]) {
    part = eyes;
    oval(light, [s * 72, 1364, 316], 23, 49, 12);
    part = helmet;
    for (let i = 0; i < 3; i++) {
      block(coral, [s * (95 + i * 13), 1296, 307 - i * 4], 6, 16, 5, 2, -0.3);
    }
    // Side valves and looped air lines lead to the twin rear tanks.
    disc(bronze, [s * 307, 1350, 0], 106, 50, 'x');
    disc(brass, [s * 337, 1350, 0], 88, 16, 'x');
    disc(deep, [s * 347, 1350, 0], 68, 12, 'x');
    disc(brass, [s * 357, 1350, 0], 40, 21, 'x', 8);
    hose(rubber, 25, [[s * 355, 1350, 0], [s * 403, 1335, -26], [s * 402, 1200, -128],
      [s * 313, 1130, -243], [s * 141, 1130, -260], [s * 103, 1050, -260]]);
    part = torso;
    const tank = s * 103;
    disc(brass, [tank, 1050, -260], 39, 75);
    oval(ivory, [tank, 981, -260], 88, 81, 88);
    disc(ivory, [tank, 820, -260], 88, 324);
    oval(ivory, [tank, 658, -260], 88, 71, 88);
    for (const y of [696, 936]) disc(deep, [tank, y, -260], 93, 46);
    disc(coral, [tank, 876, -260], 89, 22);

    // Shoulder, bellows, elbow, gauntlet and three curled fingers.
    const x = s * 332;
    const arm = joint('Shoulder', torso, [x, 933, 0]);
    const elbow = joint('Elbow', arm, [x, 702, 4]);
    part = arm;
    oval(deep, [s * 280, 918, 0], 127, 128, 132);
    oval(ivory, [s * 297, 933, 0], 123, 119, 130);
    disc(brass, [s * 410, 945, 0], 54, 26, 'x');
    disc(coral, [s * 425, 945, 0], 33, 8, 'x');
    disc(rubber, [x, 795, 0], 80, 151);
    for (let i = 0; i < 5; i++) ring(seam, [x, 744 + 25 * i, 0], 80, 9);
    oval(rubber, [x, 702, 4], 92, 92, 92);
    disc(brass, [s * 416, 702, 4], 50, 22, 'x');
    part = elbow;
    oval(teal, [x, 599, 41], 104, 141, 110);
    disc(brass, [x, 520, 58], 95, 32);
    disc(rubber, [x, 487, 65], 80, 35);
    oval(seam, [x, 440, 74], 75, 72, 85);
    for (let i = -1; i <= 1; i++) oval(rubber, [x + s * 13, 394, 76 + 43 * i], 48, 52, 22);
    oval(rubber, [x - s * 54, 436, 130], 33, 52, 39);

    // Weighted boots with brass toe guards, tread and flexible leg seals.
    const leg = s * 137;
    const thigh = joint('Hip', body, [leg, 590, 0]);
    const shin = joint('Knee', body, [leg, 375, 0]);
    const boot = joint('Ankle', body, [leg, 180, 0]);
    limbs.push({ s, arm, elbow, thigh, shin, boot });
    part = thigh;
    disc(rubber, [leg, 484, 0], 92, 214);
    for (let i = 0; i < 6; i++) ring(seam, [leg, 426 + 24 * i, 0], 92, 10);
    part = shin;
    oval(deep, [leg, 375, 0], 107, 92, 106);
    disc(bronze, [leg, 375, 94], 76, 36, 'z');
    disc(brass, [leg, 375, 115], 59, 12, 'z');
    disc(teal, [leg, 257, 0], 107, 149);
    disc(ivory, [leg, 288, 0], 108, 27);
    disc(brass, [leg, 198, 0], 117, 32);
    part = boot;
    block(deep, [leg, 128, 35], 233, 165, 329, 65);
    block(brass, [leg, 107, 151], 232, 123, 147, 48);
    block(rubber, [leg, 49, 47], 246, 59, 370, 26);
    for (let i = 0; i < 7; i++) block(seam, [leg, 15, -98 + i * 49], 227, 30, 32, 8);
  }
  for (const [joint, finishes] of batches) for (const [finish, shapes] of finishes) {
    for (const indexed of [true, false]) {
      const parts = shapes.filter(g => !!g.index === indexed);
      if (!parts.length) continue;
      const mesh = new Mesh(mergeGeometries(parts)!, finish);
      mesh.castShadow = mesh.receiveShadow = true;
      joint.add(mesh);
    }
  }
  const down = new Vector3(0, -1, 0);
  const axis = new Vector3(), bend = new Vector3();
  const update: CharacterModel['update'] = (_dt, { time, movement }) => {
    const slow = time * Math.PI / 2;
    const cycle = time * 5 / 8;
    const phase = cycle * 2 * Math.PI;
    const idle = 1 - movement;
    const shift = idle * 16 * Math.sin(slow) + movement * 42 * Math.sin(phase);
    const dip = idle * (2 + 1.5 * Math.sin(2 * slow)) + movement * (9 + 27 * Math.cos(phase) ** 2);
    torso.position.set(shift, 590 - dip, 0);
    torso.rotation.set(0.065 * movement, -0.105 * Math.cos(phase) * movement, -shift * 0.00085);
    helmet.rotation.set(0.03 * Math.sin(2 * slow) * idle - 0.045 * movement,
      0.095 * Math.sin(slow) * idle + 0.07 * Math.cos(phase) * movement, shift * 0.0005);
    eyes.scale.y = 1 - 0.94 * Math.max(0, Math.cos(slow + 2)) ** 180;

    for (const { s, arm, elbow, thigh, shin, boot } of limbs) {
      const t = (cycle + (s < 0 ? 0.5 : 0)) % 1;
      // Constant backward speed on the deck, then a shorter recovery arc.
      // Match the velocity at both ends to soften heel strike and toe-off.
      const stance = 0.58;
      const u = Math.max(0, (t - stance) / (1 - stance));
      const travel = 1 - 2 * t / stance + 2 * u * u * (3 - 2 * u) / stance;
      const lift = Math.sin(Math.PI * u) ** 2 * movement;
      boot.position.set(s * 137, 180 + 96 * lift, 130 * travel * movement);
      boot.rotation.x = 0.28 * Math.cos(Math.PI * u) * lift;
      arm.rotation.x = 0.4 * travel * movement + idle * 0.045 * Math.sin(slow + s);
      arm.rotation.z = s * (0.04 + 0.07 * movement + 0.02 * Math.sin(2 * slow));
      elbow.rotation.x = -0.16 * movement - 0.095 * lift - 0.045 * idle * (1 + Math.cos(slow));

      // Solve the knee in the hip-to-ankle plane with a forward bend.
      thigh.position.set(s * 137 + shift, torso.position.y, 0);
      axis.subVectors(boot.position, thigh.position);
      const d = axis.length();
      axis.normalize();
      const along = (215 ** 2 - 195 ** 2 + d ** 2) / (2 * d);
      bend.set(0, 0, 1).addScaledVector(axis, -axis.z).normalize();
      shin.position.copy(thigh.position).addScaledVector(axis, along)
        .addScaledVector(bend, Math.sqrt(Math.max(0, 215 ** 2 - along ** 2)));
      thigh.quaternion.setFromUnitVectors(down, axis.subVectors(shin.position, thigh.position).normalize());
      shin.quaternion.setFromUnitVectors(down, axis.subVectors(boot.position, shin.position).normalize());
    }
  };
  // Keep host placement independent of the animated local transform.
  return { group: new Group().add(body), update };
}
