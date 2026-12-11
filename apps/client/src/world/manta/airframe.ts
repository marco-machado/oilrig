import {
  type BufferGeometry, CircleGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicNodeMaterial,
  SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three/webgpu';
import { color, positionLocal, rand, screenCoordinate, smoothstep, uniform } from 'three/tsl';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { DIMS } from '@oilrig/shared';
import { U } from '../../state.ts';
import { Fittings, piping, surface } from '../fittings.ts';
import { canopyGlass, type Finishes } from './finishes.ts';

// The Manta's airframe in its body frame (x right, y up from the skids, nose towards -z): the
// lofted pod with its canopy, lamps and skids, the wishbone that carries the four fan rings,
// and the rotors. What others must agree with (the hull's length, the fans, the blades) is
// read from DIMS.DRONE; the rest of the shape is here.

const { PI, sin, cos, abs, sqrt } = Math;
const TAU = 2 * PI;
const D = DIMS.DRONE;
export const nose = D.body.nose;
const tail = D.body.tail, arch = 0.08;

// Longitudinal sections in metres: station, half-beam, shoulder, keel, crown.
// The canopy, lining, seals and lower shell all meet on the same shoulder curve.
const stations = [
  [nose, 0, 0.81, 0.81, 0.81], [-3.16, 0.407, 0.836, 0.633, 1.035],
  [-2.88, 0.64, 0.896, 0.535, 1.268], [-2.55, 0.81, 0.979, 0.48, 1.501],
  [-2.1, 0.96, 1.09, 0.44, 1.74], [-1.55, 1.095, 1.20, 0.41, 1.99],
  [-0.95, 1.17, 1.27, 0.40, 2.16], [-0.45, 1.18, 1.34, 0.41, 2.22],
  [arch, 1.13, 1.47, 0.45, 2.22], [0.6, 1.015, 1.62, 0.54, 2.13],
  [1.35, 0.82, 1.64, 0.73, 2.00], [2.14, 0.74, 1.56, 0.89, 1.86],
  [2.83, 0.59, 1.43, 1.04, 1.67], [3.2, 0.349, 1.36, 1.156, 1.501],
  [tail, 0, 1.34, 1.34, 1.34],
];

// Interpolate squared radii, so every section closes with a round tangent at each pole.
const radii = stations.map(([z, width, shoulder, keel, roof]) =>
  [z, width ** 2, shoulder, (shoulder - keel) ** 2, (roof - shoulder) ** 2]);

function section(z: number, column: number) {
  let i = 0;
  while (i < radii.length - 2 && z > radii[i + 1][0]) i++;
  const a = radii[i], b = radii[i + 1], len = b[0] - a[0];
  const t = (z - a[0]) / len;
  const slope = (j: number) => {
    const p = radii[Math.max(0, j - 1)], q = radii[Math.min(radii.length - 1, j + 1)];
    return (q[column] - p[column]) / (q[0] - p[0]);
  };
  const s = t * t * (3 - 2 * t);
  const value = a[column] * (1 - s) + b[column] * s + t * (1 - t) * len * ((1 - t) * slope(i) - t * slope(i + 1));
  return column === 2 ? value : sqrt(Math.max(0, value));
}
export const beam = (z: number) => section(z, 1);
export const sill = (z: number) => section(z, 2);
export const crown = (z: number) => sill(z) + section(z, 4);
/** The inverse of the elliptical section, used to trim interior panels to the hull. */
export function halfWidthAt(y: number, z: number) {
  const mid = sill(z);
  const height = section(z, y >= mid ? 4 : 3);
  if (height <= 0) return 0;
  return beam(z) * sqrt(Math.max(0, 1 - ((y - mid) / height) ** 2));
}

export function shell(z: number, angle: number) {
  const c = cos(angle);
  const height = section(z, c > 0 ? 4 : 3);
  return new Vector3(beam(z) * sin(angle), sill(z) + height * c, z);
}

/** Signed distance along a rounded end. A single sweep passes through the
 * centre of the tail, with a local outward normal even at the very tip. */
export function lampPoint(aft: boolean, t: number, offset: number, height: number) {
  const rim = (q: number) => {
    const z = aft ? tail - q * q : nose + q * q;
    return new Vector3(Math.sign(q) * beam(z), sill(z), z);
  };
  const tangent = rim(t + 0.0001).sub(rim(t - 0.0001));
  const normal = new Vector3(tangent.z, 0, -tangent.x).normalize();
  const p = rim(t).addScaledVector(normal, aft ? -offset : offset);
  p.y += height - 0.041;
  return p;
}

function lamps(parts: Fittings, m: Finishes) {
  for (const side of [-1, 0, 1]) {
    const aft = side === 0;
    const path = (t: number) => aft ? (2 * t - 1) * 0.66 : side * (0.265 + t * 0.715);
    const lens = (r: number, depth: number, reach: number) => surface(112, 24, (u, v) => {
      const end = Math.min(1, Math.min(u, 1 - u) * 17);
      const scale = sqrt(end * (2 - end)) * (aft ? 1 - 0.4 * (2 * u - 1) ** 6 : 1 - 0.58 * u ** 3);
      return lampPoint(aft, path(u + reach * (2 * u - 1)), depth + 0.012 * scale * cos(TAU * v),
        r * scale * sin(TAU * v));
    });
    parts.add(m.seal, lens(0.038, 0, 0.014));
    parts.add(aft ? m.taillamp : m.headlamp, lens(0.023, 0.009, 0));
    parts.add(aft ? m.redGlow : m.whiteGlow, surface(96, 8, (u, v) =>
      lampPoint(aft, path(u), 0.025, (v - 0.5) * 0.28)));
  }
}

function landingGear(parts: Fittings, m: Finishes, side: number) {
  const round = (n: number) => Math.sign(n) * abs(n) ** 0.65;
  // Each runner has one flat contact patch, a rubber sole and a rolled leading edge.
  const rail = (u: number, v: number, sole: boolean) => {
    const t = (2 * v - 1) * (sole ? 0.932 : 1);
    const taper = sqrt(1 - (2 * v - 1) ** 10);
    const toe = Math.max(0, -t - 0.76) / 0.24;
    const y = 0.096 * toe ** 2 + 0.036 * t ** 10;
    const base = sole ? 0.049 - 0.025 * taper : 0.075;
    return new Vector3(side * (D.skids.x + (sole ? 0.083 : 0.091) * taper * round(cos(u * TAU))),
      y + base + (sole ? 0.024 : 0.051) * taper * round(sin(u * TAU)),
      t * 2.12 - 0.104);
  };
  parts.add(m.seal, surface(32, 92, (u, v) => rail(u, v, true)));
  parts.add(m.titanium, surface(32, 92, (u, v) => rail(u, v, false)));
  for (const sign of [-1, 1]) {
    const strut = (u: number, v: number) => {
      const flare = 0.048 * v ** 5 + 0.031 * (1 - v) ** 6;
      const x = D.skids.x - 0.336 * v ** 1.45;
      const z = sign * (1.455 - 0.579 * v + 0.094 * sin(PI * v)) - 0.124;
      return new Vector3(side * (x + (0.05 + flare) * cos(TAU * u)),
        0.08 + (sign < 0 ? 0.49 : 0.801) * v, z + (0.165 + 2.6 * flare) * sin(TAU * u));
    };
    parts.add(m.titanium, surface(36, 36, strut));
    parts.add(m.alloy, piping(u => strut(u, 0.112), 48, 0.005, true));
  }
}

function pod(m: Finishes, parts: Fittings) {
  const skin = (start: number, end: number, lower = false) => surface(80, 104,
    (u, v) => shell(start + (end - start) * (1 - cos(PI * v)) / 2, PI * (u - 0.5 + Number(lower))));
  parts.add(m.hull, skin(nose, arch, true), skin(arch, tail, true));
  parts.add(m.silver, skin(arch, tail));
  const canopy = new Mesh(skin(nose, arch), canopyGlass());
  canopy.name = 'Panoramic canopy';
  canopy.renderOrder = 12;
  const seam = (t: number) => shell(arch, PI * (t - 0.5));
  parts.add(m.seal, piping(seam, 80, 0.034));
  parts.add(m.alloy, piping(t => seam(t).add(new Vector3(0, 0, -0.032)), 80, 0.005));
  const edge = (t: number) => {
    const z = nose + (tail - nose) * (1 - cos(TAU * t)) / 2;
    return new Vector3(Math.sign(sin(TAU * t)) * beam(z), sill(z), z);
  };
  parts.add(m.seal, piping(edge, 336, 0.019, true));
  parts.add(m.alloy, piping(t => edge(t).add(new Vector3(0, 0.016, 0)), 336, 0.005, true));
  lamps(parts, m);
  for (const side of [-1, 1]) {
    parts.add(m.wordmark, surface(36, 8, (u, v) => {
      const z = -0.18 + side * (0.5 - u) * 0.54;
      const y = sill(z) - 0.234 + 0.114 * v;
      return new Vector3(side * (halfWidthAt(y, z) + 0.003), y, z);
    }));
    landingGear(parts, m, side);
  }
  // A flush inlet follows the curvature of the spine.
  const vent = (u: number, v: number) => {
    const p = shell(0.38 + 1.59 * v, (u - 0.5) * 0.28);
    p.y += 0.005;
    return p;
  };
  parts.add(m.seal, surface(12, 48, vent));
  for (let i = 0; i <= 18; i++) parts.add(m.silver, piping(t => vent(t, i / 18), 12, 0.009));
  return canopy;
}

const fans = D.fans;
const fanY = fans[0].y, bladeAngle = 0.135;
type Fan = typeof fans[number];
const rimWidth = D.fanRim.width, rimHeight = D.fanRim.height;

/** Six half-sections form one continuous fork at the three-way junction.
 * Sweep each from the common crown into the hull or a sector of a fan rim. */
function wishbone(parts: Fittings, m: Finishes, side: number) {
  const panels: BufferGeometry[] = [];
  const centre = new Vector2(1.36, 0.32);
  const fore = new Vector2(1.26, 0.108);
  const aft = new Vector2(1.205, 0.57);
  const fork = new Vector2(1.553, 0.32);

  // A section's crown follows the spine. At its widest point the same
  // section follows the silhouette, including the flare into each duct.
  function sweep(corner: Vector2, spine: Vector2, tangent: Vector2, crest: Vector2, control: Vector2,
    end: (w: number, h: number) => Vector3, shoulder: number) {
    // Keep the winding consistent across each pair of half-sections.
    const radius = corner.clone().sub(centre);
    const axis = spine.clone().sub(centre);
    const direction = tangent.clone().sub(corner);
    const orientation = Math.sign(radius.cross(axis)) * side;
    const flare = axis.cross(direction) / radius.cross(direction);
    panels.push(surface(32, 40, (u, v) => {
      const w = sin(u * PI), h = orientation * cos(u * PI), s = 1 - v;
      const tip = end(w, h);
      const start = centre.clone().lerp(corner, w);
      const guide = spine.clone().lerp(tangent, w);
      const p = start.multiplyScalar(s ** 3).addScaledVector(guide, 3 * s * s * v)
        .addScaledVector(crest.clone().lerp(control, w), 3 * s * v * v);
      // Roll the shoulder into the seam instead of pinching the highlight
      // where one cross-section divides into two.
      const roll = flare * w * w / (1 + w);
      const y = fanY + h * (0.152 * s * s * (1 + (2 - 3 * roll) * v) + shoulder * 3 * s * v * v);
      return new Vector3(side * (p.x + tip.x * v ** 3), y + (tip.y - fanY) * v ** 3, p.y + tip.z * v ** 3);
    }));
  }

  for (const [corner, dir] of [[fore, -1], [aft, 1]] as const) {
    const control = new Vector2(1.13, 0.35 + 0.214 * dir);
    sweep(corner, new Vector2(1.25, 0.32), corner.clone().sub(new Vector2(0.064, 0)),
      new Vector2(1.13, 0.35), control, (w, h) => {
        const z = 0.406 + dir * 0.272 * w, y = fanY + 0.182 * h;
        return new Vector3(halfWidthAt(y, z) - 0.015, y, z);
      }, 0.162);
  }

  function branch(f: Fan, angle: number, spread: number, edge: Vector2, sign: number,
    spine: Vector2, outer: Vector2, inner: Vector2) {
    const crest = outer.clone().lerp(inner, 0.5);
    for (const out of [true, false]) {
      const corner = out ? edge : fork;
      const tangent = out ? edge.clone().add(new Vector2(0.2, 0)) : fork.clone().add(new Vector2(0, sign * 0.205));
      sweep(corner, spine, tangent, crest, out ? outer : inner, (w, h) => {
        const a = angle + (out ? -sign : sign) * spread * w;
        const r = f.radius + rimWidth * (0.5 + 0.40 * w);
        return new Vector3(f.x + r * cos(a), f.y + 0.126 * h, f.z + r * sin(a));
      }, 0.073);
    }
  }
  branch(fans[0], 2.34, 0.237, fore, -1, new Vector2(1.58, 0.112),
    new Vector2(1.91, -0.293), new Vector2(2.013, -0.197));
  branch(fans[1], 3.32, 0.29, aft, 1, new Vector2(1.593, 0.556),
    new Vector2(1.664, 1.41), new Vector2(1.788, 1.268));

  // Weld before shading so reflections carry across the seams. The metal
  // is untextured, so all panels can use one common planar UV projection.
  const mesh = mergeGeometries(panels);
  mesh.deleteAttribute('normal');
  const { position, uv } = mesh.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i), position.getZ(i));
  const joined = mergeVertices(mesh, 1e-6);
  joined.computeVertexNormals();
  parts.add(m.silver, joined);
}

function duct(parts: Fittings, m: Finishes, f: Fan, side: number) {
  // All three bands share the same elliptical section and analytic normals.
  const band = (from: number, to: number, steps: number) =>
    new TorusGeometry(f.radius + rimWidth / 2, rimWidth / 2, steps, 192, TAU, from, to - from)
      .scale(1, 1, 2 * rimHeight / rimWidth).rotateX(-PI / 2).translate(side * f.x, f.y, f.z);
  parts.add(m.silver, band(0.61, 2.21, 14));
  parts.add(m.alloy, band(2.21, 2.46, 4));
  parts.add(m.graphite, band(2.46, TAU + 0.61, 26));

  const hub = (r1: number, r2: number, h: number, dy: number) =>
    new CylinderGeometry(r1, r2, h, 48).translate(side * f.x, f.y + dy, f.z);
  parts.add(m.seal, hub(0.132, 0.093, 0.235, -0.032));
  parts.add(m.alloy, hub(0.134, 0.134, 0.015, 0.085));
  parts.add(m.silver, new SphereGeometry(1, 48, 16, 0, TAU, 0, PI / 2)
    .scale(0.131, 0.082, 0.131).translate(side * f.x, f.y + 0.092, f.z));
  // Four slender stays sit immediately below the parked blades.
  for (let j = 0; j < 4; j++) {
    const a = j * PI / 2 + bladeAngle - 0.113;
    parts.add(m.seal, surface(12, 4, (u, v) => new Vector3(
      (f.radius + 0.032) * v, -0.108 + 0.025 * v + 0.012 * sin(u * TAU), 0.018 * cos(u * TAU))
      .applyAxisAngle(new Vector3(0, 1, 0), a).add(new Vector3(side * f.x, f.y, f.z))));
  }
}

/** How far the blades have blurred into a disc at this fraction of hover rpm (0 blades, 1 disc). */
function blurAt(rpm: number) {
  const t = Math.min(1, Math.max(0, (rpm - 0.12) / 0.3));
  return t * t * (3 - 2 * t);
}

function rotors(m: Finishes) {
  const blur = uniform(0);
  // The blades fade into the disc. Dither their shadow coverage at the same rate, so it
  // fades too where shadow maps are opaque.
  const bladeFinish = m.seal.clone();
  bladeFinish.name = 'Rotor blades';
  bladeFinish.transparent = true;
  bladeFinish.depthWrite = false;
  bladeFinish.opacityNode = blur.oneMinus();
  bladeFinish.maskShadowNode = rand(screenCoordinate.xy).greaterThanEqual(blur);
  const parts = new Fittings();
  for (let i = 0; i < D.blades; i++) {
    parts.add(m.seal, surface(16, 28, (u, v) => {
      const taper = sqrt(1 - v ** 14);
      const w = (0.041 + 0.08 * sin(PI * v)) * taper * cos(u * TAU);
      return new Vector3(0.067 + 0.905 * v, w * (0.42 - 0.32 * v) + 0.012 * taper * sin(TAU * u), w + 0.13 * v * v)
        .applyAxisAngle(new Vector3(0, 1, 0), TAU * i / D.blades + bladeAngle);
    }));
  }
  const solidSet = parts.build('Swept blades');
  const fadeSet = solidSet.clone();
  for (const child of fadeSet.children) {
    const mesh = child as Mesh;
    mesh.material = bladeFinish;
    mesh.renderOrder = 15;
  }
  // Unlit, so the disc takes the light of the sky around it: dark at night, not a grey glow.
  const haze = new MeshBasicNodeMaterial({ name: 'Rotor disc', transparent: true, depthWrite: false, side: DoubleSide });
  haze.colorNode = color(0x15202a).mul(U.ambient);
  const r = positionLocal.xy.length().div(0.977);
  haze.opacityNode = blur.mul(smoothstep(1.0, 0.94, r)).mul(smoothstep(0.1, 0.18, r)).mul(0.32);
  const disc = new Mesh(new CircleGeometry(0.977, 96), haze);
  disc.rotation.x = -PI / 2;
  disc.renderOrder = 16;
  const group = new Group();
  const units: { blades: Group; solid: Group; fade: Group; disc: Mesh; spin: number }[] = [];
  for (const f of fans) for (const side of [-1, 1]) {
    const solid = solidSet.clone();
    const fade = fadeSet.clone();
    fade.visible = false;
    const blades = new Group();
    blades.add(solid, fade);
    const haze = disc.clone();
    blades.position.set(side * f.x, f.y + 0.025, f.z);
    blades.scale.setScalar(f.radius);
    haze.position.copy(blades.position);
    haze.scale.copy(blades.scale);
    haze.visible = false;
    group.add(blades, haze);
    // Neighbours counter-rotate, fore and aft and side to side.
    units.push({ blades, solid, fade, disc: haze, spin: side * Math.sign(f.z) });
  }
  /** Turns the rotors for `dt` seconds at `rpm` (a fraction of hover speed) and blurs them to match. */
  function update(dt: number, rpm: number) {
    const b = blurAt(rpm);
    blur.value = b;
    for (const { blades, solid, fade, disc, spin } of units) {
      blades.rotation.y += spin * rpm * D.rotorHz * TAU * dt;
      solid.visible = b === 0;
      fade.visible = b > 0 && b < 1;
      blades.visible = b < 1;
      disc.visible = b > 0;
    }
  }
  return { group, units, update };
}

export function airframe(m: Finishes) {
  const parts = new Fittings();
  const canopy = pod(m, parts);
  for (const side of [-1, 1]) {
    wishbone(parts, m, side);
    for (const f of fans) duct(parts, m, f, side);
  }
  const body = parts.build('Manta airframe');
  const rotor = rotors(m);
  body.add(rotor.group);
  return { body, canopy, rotor };
}
