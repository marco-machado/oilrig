import {
  ExtrudeGeometry, Group, LatheGeometry, Mesh, MeshStandardNodeMaterial, Shape,
  SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three/webgpu';
import type { Vec3 } from '@oilrig/geometry';
import { Fittings, taperedTube } from '@oilrig/geometry';
import type { CharacterModel } from '@oilrig/model-api';

/** A deck crawler with one oversized lifting claw and a smaller precision claw. */
export function createFiddler() {
  const body = new Group();
  body.name = 'Fiddler';
  const chassis = new Group();
  body.add(chassis);
  const poses: ((phase: number, step: number, movement: number) => void)[] = [];
  let parts = new Fittings();
  // Geometry is drawn in body coordinates. Batch each rigid link around its own pivot.
  function link(name: string, pivot: Vec3, parent = chassis) {
    const joint = new Group();
    joint.name = name;
    joint.position.set(...pivot);
    const surfaces = parts.build(name);
    surfaces.position.copy(joint.position).negate();
    joint.add(surfaces);
    parent.add(joint);
    parts = new Fittings();
    return joint;
  }
  const finish = (name: string, color: number, roughness: number, metalness: number) =>
    new MeshStandardNodeMaterial({ name, color, roughness, metalness });
  const red = finish('Vermilion enamel', 0xe53918, 0.26, 0.22);
  const cream = finish('Bone ceramic', 0xffedcc, 0.31, 0.12);
  const rubber = finish('Rubber bellows', 0x171f29, 0.58, 0.06);
  const steel = finish('Titanium', 0x83969c, 0.29, 0.78);
  const glass = finish('Optical glass', 0x071929, 0.15, 0.48);
  const led = finish('Sea glass', 0x56f7ef, 0.2, 0.1);
  led.emissive.setHex(0x26eee7);
  led.emissiveIntensity = 2.2;
  type Paint = typeof red;
  function oval(mat: Paint, p: Vec3, x: number, y = x, z = x) {
    parts.add(mat, new SphereGeometry(1, 32, 20).scale(x, y, z).translate(...p));
  }
  function tube(mat: Paint, a: Vec3, b: Vec3, r: number, end = r) {
    parts.add(mat, taperedTube(a, b, r, end, 32));
  }
  function sleeve(mat: Paint, a: Vec3, b: Vec3, from: number, to: number, r: number, end = r) {
    const at = (t: number): Vec3 => new Vector3(...a).lerp(new Vector3(...b), t).toArray();
    tube(mat, at(from), at(to), r, end);
  }
  function ring(mat: Paint, pos: Vec3, r: number, width: number) {
    parts.add(mat, new TorusGeometry(r, width, 10, 48).translate(...pos));
  }

  // Elliptical turned shell. A thin gasket separates its rolled lip from the lower pan.
  function shell(mat: Paint, profile: Vec3[]) {
    const geo = new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), 72);
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const depth = profile[i % profile.length][2];
      pos.setZ(i, pos.getZ(i) * depth);
    }
    geo.computeVertexNormals();
    parts.add(mat, geo);
  }
  shell(rubber, [[0, .185, .8], [.23, .185, .8], [.34, .25, .8], [.39, .35, .81], [0, .36, .8]]);
  shell(cream, [[.24, .21, .8], [.32, .23, .82], [.375, .267, .85], [.407, .308, .82], [.405, .327, .82], [.38, .33, .8]]);
  shell(red, [[.37, .342, .8], [.43, .343, .8], [.444, .356, .8], [.445, .375, .8],
    [.43, .408, .8], [.38, .458, .82], [.305, .497, .85], [.215, .527, .88], [.12, .542, .9], [0, .547, .9]]);
  // Forward speaker and aft service port.
  oval(rubber, [0, .395, .332], .118, .045, .023);
  for (let i = -3; i <= 3; i++) {
    oval(steel, [i * .025, .394, .354 - i * i * .0009], .005, .022 - .001 * i * i, .004);
  }
  tube(rubber, [0, .393, -.305], [0, .393, -.364], .083);
  ring(steel, [0, .393, -.364], .066, .008);
  for (let i = -2; i <= 2; i++) {
    const x = Math.sqrt(.052 ** 2 - (i * .02) ** 2);
    tube(steel, [-x, .393 + i * .02, -.365], [x, .393 + i * .02, -.365], .005);
  }

  link('Carapace', [0, 0, 0]);

  for (const s of [-1, 1]) {
    // Three pairs share a mechanism but fan out to place the feet on a broad hexagon.
    for (const row of [-1, 0, 1]) {
      const hip: Vec3 = [s * (.312 - Math.abs(row) * .063), .275, row * .178];
      const knee: Vec3 = [s * (.626 - Math.abs(row) * .11), .37, row * .353];
      const ankle: Vec3 = [s * (.782 - Math.abs(row) * .132), .052, row * .505];
      oval(rubber, hip, .077);
      tube(steel, hip, knee, .045);
      sleeve(cream, hip, knee, .18, .8, .068, .056);
      sleeve(red, hip, knee, .65, .75, .061, .059);
      const thigh = link('Hip', hip, body);
      oval(rubber, knee, .072);
      const [x, y, z] = knee;
      tube(red, [x, y, z - .058], [x, y, z + .058], .062);
      tube(steel, [x, y, z - .062], [x, y, z + .062], .037);
      tube(rubber, [x, y, z - .064], [x, y, z + .064], .021);
      tube(steel, knee, ankle, .039, .024);
      sleeve(red, knee, ankle, .15, .68, .064, .042);
      sleeve(cream, knee, ankle, .68, .77, .042, .037);
      const shin = link('Knee', knee, body);
      oval(rubber, ankle, .039, .048, .039);
      tube(rubber, ankle, [ankle[0], 0, ankle[2]], .038, .047);
      const foot = link('Foot', ankle, body);

      // Intersect two spheres around hip and ankle. The original knee defines
      // the bend direction so the links keep their lengths and the soles stay level.
      const upper = new Vector3(...knee).sub(thigh.position);
      const lower = new Vector3(...ankle).sub(shin.position);
      const a = upper.length(), b = lower.length();
      const normal = new Vector3().crossVectors(lower, upper).normalize();
      upper.normalize();
      lower.normalize();
      const axis = new Vector3(), bend = new Vector3(), direction = new Vector3();
      const tripod = row === 0 ? s : -s;
      poses.push((_, step, movement) => {
        thigh.position.set(...hip).add(chassis.position);
        foot.position.set(...ankle);
        foot.position.x -= tripod * .092 * movement * Math.cos(step);
        foot.position.y += .096 * movement * Math.max(0, tripod * Math.sin(step)) ** 2;
        axis.subVectors(foot.position, thigh.position);
        const distance = axis.length();
        axis.normalize();
        const along = (distance ** 2 + a ** 2 - b ** 2) / (2 * distance);
        bend.crossVectors(normal, axis).normalize();
        shin.position.copy(thigh.position).addScaledVector(axis, along)
          .addScaledVector(bend, Math.sqrt(Math.max(0, a ** 2 - along ** 2)));
        thigh.quaternion.setFromUnitVectors(upper, direction.subVectors(shin.position, thigh.position).normalize());
        shin.quaternion.setFromUnitVectors(lower, direction.subVectors(foot.position, shin.position).normalize());
      });
    }

    const post: Vec3 = [s * .125, .48, .137];
    const eye: Vec3 = [s * .165, .731, .202];
    tube(steel, post, eye, .042);
    sleeve(rubber, post, eye, 0, .32, .073, .059);
    sleeve(cream, post, eye, .29, .45, .063, .055);
    const stalk = link('Eyestalk', post);
    const [x, y, z] = eye;
    oval(red, [x, y, z - .025], .147, .147, .13);
    tube(cream, [x, y, z], [x, y, z + .092], .148, .143);
    ring(cream, [x, y, z + .092], .13, .013);
    oval(glass, [x, y, z + .087], .125, .125, .056);
    ring(steel, [x, y, z + .099], .121, .005);
    oval(led, [x - s * .013, y + .003, z + .142], .032, .057, .01);
    oval(cream, [x - .054, y + .063, z + .13], .014);
    const lens = link('Optics', eye, stalk);
    lens.position.sub(stalk.position);
    poses.push((phase, step, movement) => {
      const look = Math.tanh(2.6 * Math.sin(phase * 2 + s * .09));
      stalk.rotation.z = -s * .042 + .054 * look + s * .035 * Math.sin(phase * 3);
      stalk.rotation.x = .095 * Math.sin(phase * 3 + s * .6) + .06 * movement * Math.sin(step);
      lens.rotation.y = (.32 - .2 * movement) * look;
      lens.rotation.x = -.09 + .12 * Math.sin(phase * 4 + s * .1);
    });
    for (let i = 0; i < 3; i++) {
      const px = s * (.19 + i * .039);
      oval(rubber, [px, .444 - i * .012, -.218 + i * .013], .012, .012, .042);
    }

    const shoulder: Vec3 = [s * .22, .29, .176];
    const elbow: Vec3 = [s * .435, .231, .394];
    const wrist: Vec3 = [s * .49, s > 0 ? .428 : .36, .527];
    tube(steel, shoulder, elbow, .046);
    sleeve(rubber, shoulder, elbow, .36, .88, .065);
    oval(red, elbow, .078);
    link('Shoulder and vents', [0, 0, 0]);
    tube(steel, elbow, wrist, .045);
    sleeve(cream, elbow, wrist, .22, .78, .066, .078);
    oval(rubber, wrist, .085);
    const arm = link('Forearm', elbow);

    // Each jaw is a bevelled curved profile. The ivory finger closes against the hooked red palm.
    const hand = new Group();
    hand.position.set(...wrist);
    hand.rotation.z = s * (s > 0 ? .19 : .46);
    hand.rotation.y = -s * .24;
    const size = s > 0 ? 1 : .65;
    hand.scale.set(s * size, size, size);
    hand.position.sub(arm.position);
    arm.add(hand);
    function jaw(shape: Shape, paint: Paint, depth: number, bevel: number) {
      const geo = new ExtrudeGeometry(shape, {
        depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 5, curveSegments: 16,
      });
      const mesh = new Mesh(geo.translate(0, 0, -depth / 2), paint);
      mesh.castShadow = mesh.receiveShadow = true;
      hand.add(mesh);
      return mesh;
    }
    const palm = new Shape();
    palm.moveTo(-.086, .013);
    palm.bezierCurveTo(-.042, -.095, .119, -.06, .159, .046);
    palm.bezierCurveTo(.207, .177, .145, .285, .069, .317);
    palm.bezierCurveTo(.08, .249, .078, .17, .008, .136);
    palm.bezierCurveTo(-.068, .111, -.117, .087, -.086, .013);
    jaw(palm, red, .118, .021);
    const finger = new Shape();
    finger.moveTo(-.093, .057);
    finger.bezierCurveTo(-.17, .105, -.19, .232, -.113, .288);
    finger.bezierCurveTo(-.118, .213, -.07, .158, -.018, .136);
    finger.lineTo(-.035, .073);
    finger.closePath();
    const movingJaw = jaw(finger, cream, .08, .014);
    movingJaw.position.set(-.037, .067, 0);
    movingJaw.geometry.translate(.037, -.067, 0);
    const restAngle = hand.rotation.z;
    poses.push((phase, step, movement) => {
      const lift = Math.sin(phase * (s > 0 ? 2 : 3) + s);
      arm.rotation.x = .22 * lift + s * .25 * movement * Math.sin(step);
      hand.rotation.z = restAngle + s * (.16 * lift + .12 * movement * Math.cos(step));
      hand.rotation.y = -s * (.24 + .18 * Math.cos(phase * 4 + s));
      const pinch = .5 + .5 * Math.sin(phase * (s > 0 ? 4 : 6) + s);
      movingJaw.rotation.z = -.54 * pinch ** 3;
    });
    for (const [radius, length, mat] of [[.058, .086, rubber], [.044, .091, steel], [.025, .095, cream]] as const) {
      const pin = new Mesh(taperedTube([-.037, .067, -length], [-.037, .067, length], radius, radius, 32), mat);
      pin.castShadow = pin.receiveShadow = true;
      hand.add(pin);
    }
  }
  const update: CharacterModel['update'] = (_dt, { time, movement }) => {
    const phase = time * Math.PI / 4;
    const step = phase * 14;
    chassis.position.x = .018 * movement * Math.sin(step);
    chassis.position.y = .009 * Math.sin(phase * 3) - .018 * movement * Math.cos(step * 2);
    for (const pose of poses) pose(phase, step, movement);
  };
  // Keep host placement independent of the animated local transform.
  return { group: new Group().add(body), update };
}
