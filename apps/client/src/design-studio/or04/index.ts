import {
  BoxGeometry, type BufferGeometry, CanvasTexture, CircleGeometry, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group,
  LatheGeometry, Mesh, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, PointLight, Shape,
  SphereGeometry, Vector2,
} from 'three/webgpu';
import {
  color, float, fract, frontFacing, max, min, mix, positionLocal, rand, screenCoordinate, select, sin, smoothstep,
  texture, uniform, vec2,
} from 'three/tsl';
import type { DronePose, Vec3 } from '@oilrig/shared';
import { U } from '../../state.ts';
import { mergeAll, taperedTube } from '../../world/fittings.ts';
import { tubeGeometry } from '../../world/structure.ts';
import { createPearlCabin, forwardMount } from './cabin.ts';
import { OR04 } from './dims.ts';
import { GLASS, hoop, loft, pearlHighlights, phiAtHeight, roofAt, section, smooth01 } from './shell.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

// The OR-04 as the Design Studio shows it: a lofted pearl-white fuselage with a flat floor and
// a graphite belly, a wrap-around canopy, four swept carbon arms carrying airfoil-section ducts
// with three-blade rotors, skids, the pearl cabin, navigation lights, a beacon and a strobe.
// Built in its body frame (x right, y up from the skids, nose towards -z). It stands where it
// is put and runs its rotors; it flew in the game until the Manta replaced it.

const D = OR04;
const B = D.body;

type ArmFit = { start: Vec3; radius: number; fairing: BufferGeometry };

function standardArmFit(start: Vec3): ArmFit {
  const [x, , z] = start;
  const fairing = new SphereGeometry(1, 16, 10);
  fairing.scale(0.26, 0.1, 0.32);
  fairing.translate(x, roofAt(x, z) + 0.02, z);
  return { start, radius: 0.12, fairing };
}

/** All four swept arms share one draw. A cabin can fit its front joints to the glazing. */
export function droneArmGeometry(forwardFit: (root: Vec3, end: Vec3) => ArmFit = standardArmFit) {
  const arms: BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cx = sx * D.armX, cz = sz * D.armZ;
      const rx = sx * 0.82, rz = sz < 0 ? -0.95 : 1.1;
      const root: Vec3 = [rx, roofAt(rx, rz) - 0.02, rz];
      const dx = cx - rx, dz = cz - rz;
      const dl = Math.hypot(dx, dz);
      const end: Vec3 = [cx - (dx / dl) * (D.ductRadius + 0.02), D.ductY - 0.02, cz - (dz / dl) * (D.ductRadius + 0.02)];
      const fit = sz < 0 ? forwardFit(root, end) : standardArmFit(root);
      arms.push(taperedTube(fit.start, end, fit.radius, 0.08, 16), fit.fairing);
    }
  }
  return mergeAll(arms);
}

const DOOR_SILL = 0.92;

// ---------------------------------------------------------------- materials

/** The wordmark and registration painted on the tail: a canvas, redrawn once the UI fonts are in. */
function wordmarkTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const tex = new CanvasTexture(canvas);
  tex.anisotropy = 8;
  const draw = () => {
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    const family = '"Instrument Sans Variable", "Instrument Sans", "Helvetica Neue", Arial, sans-serif';
    ctx.font = `700 150px ${family}`;
    (ctx as any).letterSpacing = '14px';
    // Top 60%: the wordmark; bottom 40%: the registration, each sampled by its own decal.
    const text = 'OILRIG';
    const width = ctx.measureText(text).width;
    const scale = Math.min(1, 940 / width);
    ctx.save();
    ctx.translate(40, 136);
    ctx.scale(scale, scale);
    ctx.fillText(text, 0, 0);
    ctx.restore();
    ctx.font = `600 84px ${family}`;
    (ctx as any).letterSpacing = '10px';
    ctx.fillText('OR-04', 40, 246);
    tex.needsUpdate = true;
  };
  draw();
  if (typeof document !== 'undefined' && document.fonts?.ready) document.fonts.ready.then(draw).catch(() => undefined);
  return tex;
}

/** Distance in the (z, y) plane from an axis-aligned segment. */
function segDist(z: any, y: any, seg: { z?: number; y?: number; from: number; to: number }) {
  if (seg.y !== undefined) {
    const over = max(max(float(seg.from).sub(z), z.sub(seg.to)), 0);
    return vec2(y.sub(seg.y), over).length();
  }
  const over = max(max(float(seg.from).sub(y), y.sub(seg.to)), 0);
  return vec2(z.sub(seg.z!), over).length();
}

/**
 * Pearl-white paint with a clearcoat; on the fuselage it also carries the graphite belly, the
 * rig-yellow stripe, the door seams, the rubber seal round the glass, the wordmark, and a
 * cabin liner on its inside faces.
 */
function paintMaterial(fuselage: boolean) {
  const m = new MeshPhysicalNodeMaterial({ roughness: 0.32, metalness: 0.04, clearcoat: 0.7, clearcoatRoughness: 0.2, side: DoubleSide });
  const pearl = color(0xe0e3df);
  pearlHighlights(m);
  if (!fuselage) {
    m.colorNode = pearl;
    return m;
  }
  const p = positionLocal;
  const y = p.y;
  const z = p.z;
  const ax = p.x.abs();
  const graphite = color(0x24282d);
  const accent = color(0xf2b40c);
  const seal = color(0x121416);
  const seam = color(0x5a5e63);
  const G = GLASS;
  // Graphite below the door sills, the yellow line just above them, fading out at the tips.
  const belly = smoothstep(DOOR_SILL + 0.03, DOOR_SILL - 0.03, y);
  const tipsFade = smoothstep(B.nose + 0.3, B.nose + 0.9, z).mul(smoothstep(B.tail - 0.2, B.tail - 0.8, z));
  const stripe = smoothstep(0.016, 0.006, y.sub(DOOR_SILL + 0.07).abs()).mul(tipsFade);
  // Seal round every edge of the glass.
  const sillHere = mix(float(G.sill), float(G.noseSill), smoothstep(G.aPillar, B.nose, z));
  const edges = [
    { z: G.cPillar, from: G.sill, to: G.doorTop },
    { y: G.doorTop, from: G.roofBar, to: G.cPillar },
    { z: G.roofBar, from: G.doorTop, to: 3 },
  ];
  let dEdge: any = vec2(y.sub(sillHere), max(z.sub(G.cPillar), 0)).length();
  for (const e of edges) dEdge = min(dEdge, segDist(z, y, e));
  const band = smoothstep(0.05, 0.03, dEdge);
  // Door outlines on the sides: two doors a side, from the sill seam up to the glass.
  const doors = [
    { z: G.aPillar, from: DOOR_SILL, to: G.sill },
    { z: G.bPillar, from: DOOR_SILL, to: G.sill },
    { z: G.cPillar, from: DOOR_SILL, to: G.sill },
    { y: DOOR_SILL, from: G.aPillar, to: G.cPillar },
  ];
  let dSeam: any = float(10);
  for (const e of doors) dSeam = min(dSeam, segDist(z, y, e));
  const sides = smoothstep(0.25, 0.5, ax);
  const seams = smoothstep(0.012, 0.005, dSeam).mul(sides);
  // Flush door handles: a dark slot below each window, behind the front edge of the door.
  const handle = (zc: number) => {
    const dz = z.sub(zc).abs().sub(0.07).max(0);
    const dy = y.sub(1.34).abs().sub(0.012).max(0);
    return smoothstep(0.012, 0.004, vec2(dz, dy).length());
  };
  const handles = max(handle(G.bPillar - 0.18), handle(G.cPillar - 0.18)).mul(sides);
  // Wordmark on the rear door panel and the registration on the tail cone, reading
  // nose-forward on both sides.
  const mark = wordmarkTexture();
  const decalAt = (z0: number, len: number, y0: number, h: number, v0: number, v1: number) => {
    const u = select(p.x.greaterThan(0), float(z0 + len).sub(z).div(len), z.sub(z0).div(len));
    const v = y.sub(y0).div(h);
    const inside = smoothstep(0.0, 0.01, u).mul(smoothstep(1.0, 0.99, u)).mul(smoothstep(0.0, 0.02, v)).mul(smoothstep(1.0, 0.98, v)).mul(smoothstep(0.3, 0.6, ax));
    return texture(mark, vec2(u, float(v0).add(v.mul(v1 - v0)))).a.mul(inside);
  };
  const decal = max(decalAt(G.bPillar + 0.14, 1.12, 1.1, 1.12 * 0.15, 0.42, 1.0), decalAt(1.95, 0.5, 1.56, 0.5 * 0.2, 0.0, 0.38));

  let outside: any = mix(pearl, graphite, belly);
  outside = mix(outside, accent, stripe);
  outside = mix(outside, seam, seams.mul(0.85));
  outside = mix(outside, seal, max(band, handles));
  outside = mix(outside, graphite, decal.mul(0.92));
  // Inside: a warm grey headliner above the windows, charcoal panels below them.
  const inside = mix(color(0x2f3236), color(0xb9b4ab), smoothstep(G.doorTop - 0.3, G.doorTop + 0.1, y));
  m.colorNode = select(frontFacing, outside, inside);
  const dull = max(band, max(belly.mul(0.55), seams));
  m.roughnessNode = select(frontFacing, mix(float(0.30), float(0.62), dull), float(0.9));
  m.clearcoatNode = select(frontFacing, float(0.7).mul(band.oneMinus()), float(0));
  m.metalnessNode = select(frontFacing, float(0.04), float(0));
  return m;
}

function canopyMaterial() {
  // Dark tint, like the other clear glass: a pale one lit up in the sun and veiled the pilot's view.
  const m = new MeshPhysicalNodeMaterial({
    color: 0x1a2622,
    roughness: 0.08,
    metalness: 0,
    transparent: true,
    opacity: 0.2,
    side: DoubleSide,
    depthWrite: false,
  });
  return m;
}

function carbonMaterial() {
  const m = new MeshStandardNodeMaterial({ roughness: 0.38, metalness: 0.3 });
  const weave = smoothstep(0.4, 0.6, fract(positionLocal.x.add(positionLocal.z).mul(70))).mul(smoothstep(0.4, 0.6, fract(positionLocal.x.sub(positionLocal.z).mul(70)).oneMinus()));
  m.colorNode = mix(color(0x15171a), color(0x202327), weave);
  return m;
}

/** Translucent disc that stands in for propeller blades too fast to see. */
function discMaterial(opacity: any) {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  const r = positionLocal.xz.length().div(D.ductRadius);
  const bands = sin(r.mul(34)).mul(0.1).add(0.9);
  // Unlit, so it takes the light of the sky around it: dark at night, not a grey glow.
  m.colorNode = color(0x26282b).mul(U.ambient);
  m.opacityNode = opacity.mul(smoothstep(1.0, 0.92, r)).mul(smoothstep(0.14, 0.24, r)).mul(bands).mul(0.4);
  return m;
}

function emissive(hex: number, strength: any, base = 0x111111) {
  const m = new MeshStandardNodeMaterial({ color: base, roughness: 0.35 });
  m.emissiveNode = color(hex).mul(strength);
  return m;
}

/** One rotor blade lying along +x from the hub: a tapered planform with a rounded tip, pitched by `pitch`. */
function bladeGeometry(root: number, tip: number, pitch: number) {
  const s = new Shape();
  const c0 = 0.21;
  const c1 = 0.12;
  s.moveTo(root, -c0 * 0.45);
  s.lineTo(tip - 0.1, -c1 * 0.5);
  s.quadraticCurveTo(tip, -c1 * 0.5, tip, 0);
  s.quadraticCurveTo(tip, c1 * 0.5, tip - 0.1, c1 * 0.5);
  s.lineTo(root, c0 * 0.55);
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: 0.016, bevelEnabled: false });
  g.translate(0, 0, -0.008);
  g.rotateX(-Math.PI / 2); // planform in the x-z plane, thickness along y
  g.rotateX(pitch);
  return g;
}

// ---------------------------------------------------------------- the aircraft

export class Or04 {
  readonly group = new Group();
  readonly cabin = createPearlCabin();
  readonly rotorArms: Mesh<BufferGeometry, MeshStandardNodeMaterial>;
  private readonly body = new Group();
  get airframe() { return this.body; }
  private readonly props: Group[] = [];
  private readonly discOpacity = uniform(0);
  private readonly strobe = uniform(0);
  private readonly beacon = uniform(0);
  private readonly cabinLight = new PointLight(0xbfe6ff, 0.3, 4, 2);
  private angle = 0;
  private time = 0;

  constructor() {
    this.group.name = 'OR-04';
    this.rotorArms = this.build();
    this.group.add(this.body, this.cabin.group);
  }

  private build() {
    const paint = paintMaterial(true);
    const ductPaint = paintMaterial(false);
    const carbon = carbonMaterial();
    // The blades fade into the disc. Dither their shadow coverage at the
    // same rate so it also fades on renderers with opaque shadow maps.
    const bladeFinish = carbonMaterial();
    bladeFinish.transparent = true;
    bladeFinish.depthWrite = false;
    bladeFinish.opacityNode = this.discOpacity.oneMinus();
    bladeFinish.maskShadowNode = rand(screenCoordinate.xy).greaterThanEqual(this.discOpacity);
    const dark = new MeshStandardNodeMaterial({ color: 0x1b1e22, roughness: 0.5, metalness: 0.45 });
    const rubber = new MeshStandardNodeMaterial({ color: 0x0f1113, roughness: 0.92 });
    const trim = new MeshStandardNodeMaterial({ color: 0x9ea3a7, roughness: 0.28, metalness: 0.85 });

    // Fuselage: painted shell and glass from one loft.
    const shell = loft();
    this.body.add(new Mesh(shell.body, paint));
    const glass = new Mesh(shell.glass, canopyMaterial());
    glass.renderOrder = 12;
    this.body.add(glass);

    // Pillars and the roof bar, in carbon, standing just proud of the glass.
    const G = GLASS;
    const frame: BufferGeometry[] = [];
    const sideTop = (z: number) => phiAtHeight(z, G.doorTop);
    const sill = (z: number) => phiAtHeight(z, G.sill);
    frame.push(hoop(G.aPillar, sill(G.aPillar), Math.PI - sill(G.aPillar), 0.034, 0.012, 40));
    frame.push(hoop(G.roofBar, sideTop(G.roofBar), Math.PI - sideTop(G.roofBar), 0.04, 0.012, 32));
    for (const z of [G.bPillar, G.cPillar]) {
      frame.push(hoop(z, sill(z), sideTop(z) + 0.04, 0.03, 0.01, 10));
      frame.push(hoop(z, Math.PI - sideTop(z) - 0.04, Math.PI - sill(z), 0.03, 0.01, 10));
    }
    this.body.add(new Mesh(mergeAll(frame), carbon));

    const rotorArms = new Mesh(droneArmGeometry(forwardMount), carbon);
    this.body.add(rotorArms);
    const R = D.ductRadius;

    // Ducts: an airfoil ring, painted outside and dark inside, with stators, a motor and a rotor.
    const shrouds: BufferGeometry[] = [];
    const liners: BufferGeometry[] = [];
    const hubs: BufferGeometry[] = [];
    const shroudProfile: Array<[number, number]> = [
      [R + 0.0, -0.22],
      [R + 0.08, -0.15],
      [R + 0.14, -0.03],
      [R + 0.13, 0.1],
      [R + 0.08, 0.18],
      [R + 0.01, 0.21],
    ];
    const linerProfile: Array<[number, number]> = [
      [R + 0.01, 0.21],
      [R - 0.05, 0.17],
      [R - 0.08, 0.08],
      [R - 0.08, -0.12],
      [R - 0.05, -0.2],
      [R + 0.0, -0.22],
    ];
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * D.armX;
        const cy = D.ductY;
        const cz = sz * D.armZ;
        const shroud = new LatheGeometry(shroudProfile.map(([r, y]) => new Vector2(r, y)), 80);
        shroud.translate(cx, cy, cz);
        shrouds.push(shroud);
        const lin = new LatheGeometry(linerProfile.map(([r, y]) => new Vector2(r, y)), 80);
        lin.translate(cx, cy, cz);
        liners.push(lin);
        // Three stator vanes under the rotor, a motor can with a domed cap.
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI * 2 + 0.5;
          const vane = new BoxGeometry(R - 0.26, 0.11, 0.028);
          vane.rotateX(0.35);
          vane.translate((R - 0.26) / 2 + 0.18, 0, 0);
          vane.rotateY(a);
          vane.translate(cx, cy - 0.1, cz);
          hubs.push(vane);
        }
        const motor = new CylinderGeometry(0.19, 0.2, 0.3, 24);
        motor.translate(cx, cy - 0.08, cz);
        hubs.push(motor);
        const cap = new SphereGeometry(0.2, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
        cap.translate(cx, cy - 0.23, cz);
        hubs.push(cap);
        // Rotor: three pitched blades and a spinner, spun as a group. Diagonal pairs counter-rotate.
        const dir = sx * sz;
        const prop = new Group();
        prop.position.set(cx, cy + 0.09, cz);
        const blades: BufferGeometry[] = [];
        for (let k = 0; k < D.blades; k++) {
          const b = bladeGeometry(0.17, R - 0.1, dir * 0.3);
          b.rotateY((k / D.blades) * Math.PI * 2);
          blades.push(b);
        }
        const spinner = new SphereGeometry(0.12, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
        spinner.scale(1, 0.8, 1);
        prop.add(new Mesh(spinner, carbon));
        const bladeMesh = new Mesh(mergeAll(blades), bladeFinish);
        bladeMesh.renderOrder = 15;
        prop.add(bladeMesh);
        const disc = new CircleGeometry(R - 0.09, 64);
        disc.rotateX(-Math.PI / 2);
        const discMesh = new Mesh(disc, discMaterial(this.discOpacity));
        discMesh.renderOrder = 16;
        discMesh.castShadow = false;
        prop.add(discMesh);
        prop.userData.dir = dir;
        prop.userData.blades = bladeMesh;
        prop.userData.disc = discMesh;
        this.props.push(prop);
        this.body.add(prop);
      }
    }
    this.body.add(new Mesh(mergeAll(shrouds), ductPaint));
    this.body.add(new Mesh(mergeAll(liners), dark));
    this.body.add(new Mesh(mergeAll(hubs), dark));

    // Landing gear: two skids with swept tips, on four splayed struts, with a step under each door.
    const gear: BufferGeometry[] = [];
    const steps: BufferGeometry[] = [];
    const SKID_X = 1.05;
    for (const s of [-1, 1]) {
      const x = s * SKID_X;
      gear.push(tubeGeometry([x, 0.055, -1.75], [x, 0.055, 1.95], 0.05, 12));
      gear.push(tubeGeometry([x, 0.055, -1.75], [x * 0.98, 0.3, -2.15], 0.05, 12));
      const tipCap = new SphereGeometry(0.05, 10, 8);
      tipCap.translate(x * 0.98, 0.3, -2.15);
      gear.push(tipCap);
      const endCap = new SphereGeometry(0.05, 10, 8);
      endCap.translate(x, 0.055, 1.95);
      gear.push(endCap);
      for (const z of [-1.05, 1.05]) {
        const top: Vec3 = [s * 0.66, B.belly + 0.04, z * 0.92];
        gear.push(taperedTube([x, 0.07, z], top, 0.045, 0.06, 12));
      }
      const step = new BoxGeometry(0.26, 0.03, 1.1);
      step.translate(x - s * 0.02, 0.12, 0.05);
      steps.push(step);
    }
    this.body.add(new Mesh(mergeAll(gear), trim));
    this.body.add(new Mesh(mergeAll(steps), rubber));

    // Underside: a sensor dome under the nose, the strobe under the cabin.
    const domeGlass = new SphereGeometry(0.11, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    domeGlass.translate(0.34, section(-1.8).bottom + 0.02, -1.8);
    this.body.add(new Mesh(domeGlass, new MeshStandardNodeMaterial({ color: 0x0b0d10, roughness: 0.15, metalness: 0.2 })));
    // Lights: red/green on the front ducts, white on the rear, a beacon on the roof, a strobe below;
    // and a dim lamp in the cabin (anything brighter blows the white shell out at night).
    const navGlow = U.nightLights.mul(12).add(1.5);
    const nav = (hex: number, x: number, z: number) => {
      const housing = new SphereGeometry(0.075, 12, 8);
      housing.scale(1, 0.7, 1);
      housing.translate(x, D.ductY + 0.02, z);
      this.body.add(new Mesh(housing, emissive(hex, navGlow)));
    };
    const rimX = D.armX + D.ductRadius + 0.13;
    nav(0xff2010, -rimX, -D.armZ);
    nav(0x20ff40, rimX, -D.armZ);
    nav(0xffffff, -rimX, D.armZ);
    nav(0xffffff, rimX, D.armZ);
    const beacon = new SphereGeometry(0.06, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    beacon.translate(0, roofAt(0, 0.95) + 0.02, 0.95);
    this.body.add(new Mesh(beacon, emissive(0xff2a1a, this.beacon.mul(40).add(U.nightLights.mul(2)), 0x3a0a08)));
    const strobe = new SphereGeometry(0.06, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    strobe.translate(0, B.belly + 0.0, 0.3);
    this.body.add(new Mesh(strobe, emissive(0xffffff, this.strobe.mul(60))));
    this.cabinLight.position.set(0, B.roof - 0.2, 0.2);
    this.body.add(this.cabinLight);

    this.body.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh && mesh !== glass && mesh.renderOrder < 16) {
        // The screens and small light lenses sit on opaque housings that cast their shadows.
        mesh.castShadow = !(mesh.material as MeshStandardNodeMaterial).emissiveNode;
        mesh.receiveShadow = true;
      }
    });
    return rotorArms;
  }
  /** Stands it at a pose, turns its rotors by the pose's `rotor`, and draws its instruments. */
  update(pose: DronePose, dt: number) {
    this.time += dt;
    this.group.position.fromArray(pose.position);
    this.group.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
    this.group.updateMatrixWorld();

    // Rotors: blades blur into discs as they speed up.
    const rpm = Math.max(0, pose.rotor);
    this.angle += rpm * D.rotorHz * Math.PI * 2 * dt;
    const blur = smooth01((rpm - 0.12) / 0.3);
    this.discOpacity.value = blur;
    for (const p of this.props) {
      p.rotation.y = this.angle * p.userData.dir;
      (p.userData.blades as Mesh).visible = blur < 1;
      (p.userData.disc as Mesh).visible = blur > 0;
    }
    if (this.cabin.group.visible) this.cabin.update(pose, pose.position[1], true);

    // Beacon (double blink) and strobe flash whenever the motors run.
    const running = rpm > 0.05;
    const bc = (this.time + 0.4) % 1.3;
    this.beacon.value = running && (bc < 0.07 || (bc > 0.2 && bc < 0.27)) ? 1 : 0;
    this.strobe.value = running && this.time % 1.0 < 0.07 ? 1 : 0;
  }
}
