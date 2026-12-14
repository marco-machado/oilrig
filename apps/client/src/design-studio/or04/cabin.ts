import {
  CanvasTexture, CatmullRomCurve3, DataTexture, DoubleSide, Float32BufferAttribute, Group, LatheGeometry, LinearFilter, LinearMipmapLinearFilter,
  LOD, Matrix4, Mesh, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type PerspectiveCamera, RepeatWrapping,
  RGBAFormat, SRGBColorSpace, Vector2, Vector3,
} from 'three/webgpu';
import { color, float, texture, uv } from 'three/tsl';
import type { DronePose, Vec3 } from '@oilrig/shared';
import { U } from '../../state.ts';
import { MONO, attitude } from '@marco.machado/manta';
import type { FlightMode } from '../../world/drone.ts';
import { Fittings, piping, surface } from '../../world/fittings.ts';
import { OR04 } from './dims.ts';
import { droneCabinEnvelope, halfWidthAt, pearlHighlights, roofAt, section, sillAt, smooth01 } from './shell.ts';

// The OR-04's pearl cabin: its finishes, the four moulded seats, the linings and glazing trim,
// and the panoramic flight display.

const D = OR04;
const B = D.body;

// ================================================================ cabin finishes

/** A seamless woven swatch. One height field supplies both the alternating yarns and their normals. */
function textile(courses: number, repeatX: number, repeatY: number, pile = false) {
  const size = 256;
  const heights = new Float32Array(size * size);
  let seed = 327643;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x * courses / size;
      const v = y * courses / size;
      const warp = Math.sin(Math.PI * u) ** 2;
      const weft = Math.sin(Math.PI * v) ** 2;
      const under = (Math.floor(u) + Math.floor(v)) % 2;
      const twill = 0.5 + 0.5 * Math.cos((u - v) * Math.PI / 2);
      heights[y * size + x] = (under ? warp : weft) * 0.46 + (under ? weft : warp) * 0.13 + twill * 0.15 + noise() * (pile ? 0.54 : 0.26);
    }
  }
  const pixels = new Uint8Array(size * size * 4);
  const normals = new Uint8Array(pixels.length);
  const height = (x: number, y: number) => heights[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const tone = Math.round(162 + Math.min(1.1, height(x, y)) * 75);
      pixels.set([tone, tone, tone, 255], i);
      const dx = (height(x - 1, y) - height(x + 1, y)) * 1.7;
      const dy = (height(x, y - 1) - height(x, y + 1)) * 1.7;
      const length = Math.hypot(dx, dy, 1);
      normals.set([128 + 125 * dx / length, 128 + 125 * dy / length, 128 + 125 / length, 255], i);
    }
  }
  const tile = (bytes: Uint8Array) => {
    const tex = new DataTexture(bytes, size, size, RGBAFormat);
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  };
  return { map: tile(pixels), normalMap: tile(normals) };
}

export function cabinFinishes() {
  const pearl = new MeshPhysicalNodeMaterial({
    name: 'Pearl ceramic lacquer', color: 0xdfd9ce, roughness: 0.25, metalness: 0.26,
    clearcoat: 0.76, clearcoatRoughness: 0.22, iridescence: 0.10, iridescenceIOR: 1.32,
    side: DoubleSide,
  });
  pearlHighlights(pearl);
  const pewter = new MeshPhysicalNodeMaterial({
    name: 'Satin champagne alloy', color: 0xc3b5a3, metalness: 0.79, roughness: 0.29, side: DoubleSide,
  });
  const liner = new MeshStandardNodeMaterial({
    name: 'Stone microsuede lining', color: 0xb5b0a8, roughness: 0.81, metalness: 0.02, side: DoubleSide,
    ...textile(32, 43, 4, true), normalScale: new Vector2(0.17, 0.17),
  });
  // The recessed strip grazes the lining directly below it. This falloff follows
  // the moulding's UVs as its height changes around the dash and through the doors.
  const cove = liner.clone();
  cove.name = 'Illuminated microsuede cove';
  cove.aoNode = float(1).sub(uv().y.pow(3).mul(0.32));
  cove.emissiveNode = color(0x7bd8e0).mul(uv().y.pow(8).mul(0.35)).div(U.exposure.clamp(0.12, 4));
  const graphite = new MeshStandardNodeMaterial({
    name: 'Graphite window seals', color: 0x273236, roughness: 0.58, side: DoubleSide,
  });
  const cloth = new MeshPhysicalNodeMaterial({
    name: 'Glacier blue bouclé', color: 0x8da3b0, roughness: 0.91, sheen: 0.42, sheenRoughness: 0.84,
    sheenColor: 0xa2b1b7, ...textile(28, 9, 5), normalScale: new Vector2(0.45, 0.45), side: DoubleSide,
  });
  const carpet = new MeshStandardNodeMaterial({
    name: 'Heathered wool carpet', color: 0x84827e, roughness: 1, ...textile(32, 14, 20, true),
    normalScale: new Vector2(0.40, 0.40), side: DoubleSide, vertexColors: true,
  });
  const welt = new MeshStandardNodeMaterial({ name: 'Upholstery welt', color: 0x667f8c, roughness: 0.85, side: DoubleSide });
  const thread = new MeshStandardNodeMaterial({ name: 'Saddle thread', color: 0xb6c7cd, roughness: 0.84 });
  const light = new MeshStandardNodeMaterial({ name: 'Ice-blue light guide', color: 0xaee3e1, roughness: 0.38 });
  light.emissiveNode = color(0x78e1ee).mul(float(0.93).div(U.exposure.clamp(0.07, 4)));
  const edge = new MeshPhysicalNodeMaterial({
    name: 'Opal seat-shell bead', color: 0xb8d8da, roughness: 0.24, metalness: 0.30, clearcoat: 0.5,
  });
  edge.emissiveNode = color(0x79bbc4).mul(0.16);
  // Trim and fibres sit on opaque backing that already casts their shadows.
  for (const finish of [pewter, welt, thread, light, edge, carpet, graphite]) finish.userData.castShadow = false;
  return { pearl, pewter, liner, cove, graphite, cloth, carpet, welt, thread, light, edge };
}
export type CabinFinishes = ReturnType<typeof cabinFinishes>;

/** The flight display across the dash: a canvas drawn from a pose, lit through the glass. */
function flightDisplay(faceAspect: number) {
  const canvas = document.createElement('canvas');
  canvas.height = 208;
  canvas.width = Math.round(canvas.height * faceAspect);
  const ctx = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const material = new MeshPhysicalNodeMaterial({
    name: 'Curved instrument glass', color: 0x081319, roughness: 0.42, metalness: 0.015, specularIntensity: 0.24,
    clearcoat: 0.06, clearcoatRoughness: 0.40, side: DoubleSide,
  });
  material.emissiveNode = texture(map).rgb.mul(float(0.88).div(U.exposure.clamp(0.07, 3)));
  let previous = '';
  let nextSample = 0;
  // A late font load only dirties the panel once. A parked aircraft never uploads it every frame.
  void document.fonts.ready.then(() => { previous = ''; });

  function update(pose: DronePose, ground: number | null, occupied: boolean, mode?: FlightMode) {
    const rotor = Math.round(Math.max(0, pose.rotor) * 100);
    const power = occupied || rotor > 2;
    if (!power) {
      if (previous !== 'off') {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        map.needsUpdate = true;
        previous = 'off';
      }
      return;
    }
    // Sample moving instruments at 15 Hz. Boarding and font changes draw immediately.
    const now = performance.now();
    if (previous && previous !== 'off' && now < nextSample) return;
    nextSample = now + 1000 / 15;
    const altitude = pose.position[1];
    const state = mode ?? (rotor < 3 ? 'PARKED' : ground !== null && altitude - ground < 0.2 ? 'RUN UP' : 'FLIGHT');
    const agl = ground === null ? '—' : Math.max(0, altitude - ground).toFixed(1);
    const heading = (Math.round(-pose.yaw * 180 / Math.PI) % 360 + 360) % 360;
    const values = [String(Math.round(altitude)), agl, String(Math.round(Math.hypot(pose.velocity[0], pose.velocity[2]) * 3.6)),
      (pose.velocity[1] >= 0 ? '+' : '') + pose.velocity[1].toFixed(1), String(heading).padStart(3, '0')];
    const pitch = Math.round(pose.pitch * 100) / 100;
    const roll = Math.round(pose.roll * 100) / 100;
    const key = [state, rotor, pitch, roll, ...values].join('/');
    if (key === previous) return;
    previous = key;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    attitude(ctx, 111, 104, 61, pitch, roll);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#e0ebe8';
    ctx.font = '500 30px ' + MONO;
    ctx.letterSpacing = '4px';
    ctx.fillText(state, 201, 90);
    ctx.letterSpacing = '0px';
    ctx.fillStyle = '#435458';
    ctx.fillRect(202, 122, 91, 7);
    ctx.fillStyle = '#84e5ed';
    ctx.fillRect(202, 122, 8 + 83 * Math.min(1, rotor / 100), 7);
    ctx.fillStyle = '#b4c9cd';
    ctx.font = '500 23px ' + MONO;
    ctx.fillText('RPM', 310, 134);
    const labels = ['ALT', 'AGL', 'SPD', 'V/S', 'HDG'];
    const units = ['m', 'm', 'km/h', 'm/s', '°'];
    // Each column is as wide as its longest reading, and they share what is left over.
    const widest = ['600', '600.0', '108', '+7.0', '360'];
    const valueFont = '400 56px ' + MONO;
    const unitFont = '400 28px ' + MONO;
    const widths = labels.map((_, i) => {
      ctx.font = valueFont;
      const value = ctx.measureText(widest[i]).width;
      ctx.font = unitFont;
      return value + ctx.measureText(units[i]).width;
    });
    const first = 410;
    const spare = (canvas.width - first - 34 - widths.reduce((sum, width) => sum + width, 0)) / labels.length;
    let start = first;
    for (let i = 0; i < labels.length; start += widths[i] + spare, i++) {
      ctx.fillStyle = '#33464c';
      ctx.fillRect(start - 18, 43, 2, 118);
      ctx.fillStyle = '#7de3ed';
      ctx.font = '500 32px ' + MONO;
      ctx.letterSpacing = '4px';
      ctx.fillText(labels[i], start + 18, 76);
      ctx.letterSpacing = '0px';
      ctx.fillStyle = '#f2f3e9';
      ctx.font = valueFont;
      const value = values[i];
      ctx.fillText(value, start + 16, 145);
      const width = ctx.measureText(value).width;
      ctx.fillStyle = '#c5d2d2';
      ctx.font = unitFont;
      ctx.fillText(units[i], start + 24 + width, i === 4 ? 114 : 143);
    }
    map.needsUpdate = true;
  }
  return { material, update };
}

// ================================================================ seats

const gauss = (t: number, center: number, width: number) => Math.exp(-(((t - center) / width) ** 2));
const signedPow = (n: number, power: number) => Math.sign(n) * Math.abs(n) ** power;

// The load-bearing shell flares from a rolled front lip into the shoulders and integrated headrest.
const spine = new CatmullRomCurve3([
  [0.308,-0.112,-0.438], [0.355,-0.130,-0.357], [0.367,-0.143,-0.145],
  [0.361,-0.145,0.035], [0.337,-0.115,0.171], [0.323,-0.044,0.239],
  [0.324,0.076,0.266], [0.346,0.251,0.300], [0.352,0.423,0.344],
  [0.326,0.566,0.379], [0.282,0.666,0.406], [0.232,0.737,0.427], [0.208,0.764,0.438],
].map(([x,y,z]) => new Vector3(x,y,z)));

function seatShellPoint(u: number, t: number, depth: number) {
  const p = spine.getPointAt(t);
  const dir = spine.getTangentAt(t);
  const len = Math.hypot(dir.y, dir.z);
  const edge = Math.abs(u);
  const taperedEnds = 1 - 0.60 * gauss(t, 1, 0.12) - 0.26 * gauss(t, 0, 0.095);
  const wing = edge ** 2.65 * (0.128 + 0.044 * gauss(t, 0.63, 0.23)) * taperedEnds + depth;
  return new Vector3(u * p.x, p.y + dir.z / len * wing - 0.025 * gauss(t, 0, 0.12) - 0.079 * edge ** 3 * gauss(t, 1, 0.12),
    p.z - dir.y / len * wing + 0.056 * edge ** 3 * gauss(t, 0, 0.12));
}

type Cushion = 'squab' | 'backrest';

/** The cross-section is a padded superellipse. Its two end caps return through a
 * quarter-circle so the front edge, corners and headrest carry a continuous highlight. */
function cushionPoint(kind: Cushion, a: number, v: number) {
  const s = (1 - Math.cos(v * Math.PI)) / 2;
  const edgeDistance = Math.min(s, 1 - s);
  const endCap = Math.min(1, edgeDistance / (kind === 'squab' ? 0.13 : 0.115));
  const round = Math.sqrt(Math.max(0, endCap * (2 - endCap)));
  const across = signedPow(Math.sin(a), 0.76);
  const edge = Math.abs(across);
  const normal = signedPow(Math.cos(a), 0.74);
  const crown = 1 - edge * edge;
  const seam = gauss(edge, 0.71, 0.026);
  const roll = gauss(edge, 0.87, 0.13);
  const face = Math.max(0, normal);
  if (kind === 'squab') {
    const w = 0.337 - 0.025 * s ** 3 - 0.057 * (1 - round);
    const y = -0.076 - 0.015 * Math.sin(Math.PI * s) + (0.076 + 0.017 * crown) * round * normal
      + 0.054 * edge ** 2.6 + round * face * (0.036 * roll - 0.012 * seam);
    return new Vector3(w * across, y, -0.414 + 0.616 * s + 0.046 * edge ** 3 * (1 - s) ** 4);
  }
  const w = 0.292 + 0.037 * Math.sin(Math.PI * s) - 0.078 * s ** 3 - 0.041 * (1 - round);
  const z = 0.170 + 0.225 * s - 0.020 * gauss(s, 0.29, 0.18)
    - (0.061 + 0.013 * crown) * round * normal - edge ** 2.7 * (0.074 + 0.040 * Math.sin(s * Math.PI))
    - round * face * (0.029 * roll - 0.010 * seam);
  return new Vector3(w * across, 0.003 + 0.743 * s - 0.062 * edge ** 2.8 * s ** 4, z);
}

function seatLevel(m: CabinFinishes, detailed: boolean, mounts: Matrix4[]) {
  const parts = new Fittings();
  const segments = (count: number) => detailed ? count : Math.max(4, Math.ceil(count * 0.45));
  const face = (x: number, t: number) => seatShellPoint(2 * x - 1, t, 0);
  const back = (x: number, t: number) => seatShellPoint((2 * x - 1) * 0.983, t, -0.042 - 0.030 * Math.sin(Math.PI * t));
  parts.add(m.pearl, surface(segments(22), segments(34), face), surface(segments(24), segments(36), back));
  for (let edge = 0; edge < 4; edge++) {
    const at = (t: number, v: number) => {
      const x = edge === 0 ? t : edge === 1 ? 1 : edge === 2 ? 1 - t : 0;
      const y = edge === 0 ? 0 : edge === 1 ? t : edge === 2 ? 1 : 1 - t;
      const roll = Math.sin(Math.PI * v) * 0.013;
      const p = face(x, y).lerp(back(x, y), v);
      // Carry the fillet around each corner. Adjacent sweeps must meet at
      // exactly the same point from the outer face through to the inner one.
      const outward = new Vector3((2 * x - 1) ** 9, y ** 12, -((1 - y) ** 12)).normalize();
      p.addScaledVector(outward, roll);
      return p;
    };
    parts.add(m.pearl, surface(segments(edge % 2 ? 48 : 26), segments(8), at));
    if (detailed && edge !== 0) parts.add(m.edge, piping(t => at(t, 0.26), edge % 2 ? 56 : 32, 0.0019));
  }
  for (const kind of ['squab', 'backrest'] as const) {
    parts.add(m.cloth, surface(segments(60), segments(44), (u, v) => cushionPoint(kind, (u - 0.5) * Math.PI * 2, v)));
    if (!detailed) continue;
    for (const side of [-1, 1]) {
      const seam = (t: number, offset: number) => cushionPoint(kind, side * Math.asin((0.71 + offset) ** (1 / 0.76)), 0.025 + t * 0.95);
      parts.add(m.welt, piping(t => seam(t, 0), 48, 0.00145));
      for (let i = 0; i < 43; i++) parts.add(m.thread, piping(t => seam((i + 0.58 * t) / 43, 0.020), 2, 0.00072));
      parts.add(m.welt, piping(t => cushionPoint(kind, side * 1.48, 0.013 + t * 0.974), 50, 0.00175));
    }
  }

  const floor = B.floor - D.seats[0][1];
  const foot = (profile: number[][]) => {
    const g = new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), segments(48)).scale(1, 1, 1.22).translate(0, 0, 0.005);
    // All four pedestals share this mesh. Roll the lower flange up at the
    // outboard edges, leaving the central face embedded in the carpet.
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const lift = 0.018 * smooth01((Math.abs(p.getX(i)) - 0.12) / 0.08);
      p.setY(i, p.getY(i) + lift * (1 - smooth01((p.getY(i) - floor) / 0.09)));
    }
    g.computeVertexNormals();
    return g;
  };
  parts.add(m.graphite, foot([[0.01,floor+0.006], [0.207,floor+0.006], [0.212,floor+0.019], [0.203,floor+0.026]]));
  parts.add(m.pewter, foot([[0.205,floor+0.019], [0.207,floor+0.030], [0.200,floor+0.040]]));
  parts.add(m.pearl, foot([[0.202,floor+0.031], [0.182,floor+0.054], [0.155,-0.340], [0.152,-0.308],
    [0.169,-0.274], [0.207,-0.244], [0.249,-0.214], [0.269,-0.183], [0.273,-0.151], [0.253,-0.122], [0.01,-0.114]]));
  return parts.build(detailed ? 'Close upholstery' : 'Distant upholstery', mounts);
}

export function cabinSeats(m: CabinFinishes) {
  const mounts = D.seats.map(([x, y, z]) => new Matrix4().makeTranslation(x, y, z));
  const seats = new LOD();
  seats.name = 'Four moulded passenger seats';
  seats.addLevel(seatLevel(m, true, mounts), 0);
  // Past the ducts, the glass still shows the seat forms. Welt, thread and the
  // shell bead are subpixel at that distance. Hysteresis keeps orbiting stable.
  seats.addLevel(seatLevel(m, false, mounts), 8.5, 0.12);
  return seats;
}

// ================================================================ cabin

const floorY = B.floor + 0.009;
const TAU = Math.PI * 2;
const blend = (a: number, b: number, f: number) => a + (b - a) * f;

/** Intersect a horizontal ray with the actual fuselage loft at the fitting's height. */
function hullRadius(a: number, y: number) {
  const dx = Math.sin(a);
  const dz = -Math.cos(a);
  let lo = 0;
  let hi = 3.2;
  for (let i = 0; i < 14; i++) {
    const r = (lo + hi) * 0.5;
    const z = dz * r;
    if (z > B.nose && z < B.tail && Math.abs(dx * r) < droneCabinEnvelope.halfWidthAt(y, z)) lo = r;
    else hi = r;
  }
  return lo;
}

function polar(a: number, y: number, inset: number, toSkin = 0) {
  const x = Math.sin(a);
  const z = -Math.cos(a);
  const power = 4.15;
  const radius = (Math.abs(x / 1.185) ** power + Math.abs(z / (z < 0 ? 1.86 : 1.92)) ** power) ** (-1 / power);
  const hull = hullRadius(a, y) - 0.016;
  const r = blend(Math.min(hull, radius) - inset, hull, toSkin);
  return new Vector3(x * r, y, z * r);
}

const rise = (a: number) => 0.060 * Math.max(0, Math.cos(a)) ** 2;
// The light cove dives from the instrument brow down into each door, then rises
// behind the rear seats. Its upper edge stays registered to the fixed window sill.
function mouldHeight(a: number, y: number) {
  const along = Math.acos(Math.cos(a));
  const t = Math.min(1, Math.max(0, (along - 0.49) / 0.93));
  const drop = 0.327 * t * t * (3 - 2 * t) * (0.35 + 0.65 * Math.sin(along) ** 2);
  const weight = y < 1.269 ? Math.max(0, (y - floorY) / (1.269 - floorY)) : Math.max(0, (1.487 - y) / (1.487 - 1.269));
  return y + rise(a) * Math.min(1, Math.max(0, (y - floorY) / 0.35)) - drop * weight;
}
const rim = (a: number, y: number, inset: number) => polar(a, mouldHeight(a, y), inset);
const band = (a: number, t: number, lift = 0) => rim(a, blend(1.303, 1.487, t), blend(0.135, 0.034, t) + lift);

function linings(parts: Fittings, m: CabinFinishes) {
  // A rolled upper moulding, an undercut light cove and a concave kick panel. The
  // last row of the upper moulding meets the sill on the same loft as the windscreen.
  const contour = (profile: number[][], lower = false) => {
    const curve = new CatmullRomCurve3(profile.map(([y, inset, skin]) => new Vector3(y, inset, skin)));
    return surface(136, (profile.length - 1) * 3, (u, v) => {
      const a = (u - 0.5) * TAU;
      const p = curve.getPoint(v);
      // Where the brow meets the glazing the outer edge descends to the real dipped nose sill.
      const z = -Math.cos(a) * hullRadius(a, p.x);
      const y = blend(mouldHeight(a, p.x), droneCabinEnvelope.sillAt(z) - 0.017, Math.max(0, p.z));
      const toe = lower ? 0.21 * Math.max(0, Math.cos(a)) ** 6 * Math.max(0, (1.23 - p.x) / 0.46) : 0;
      return polar(a, y, p.y + toe, Math.max(0, p.z));
    });
  };
  parts.add(m.cove, contour([[floorY - 0.01, 0.036, 0], [0.83, 0.038, 0], [0.92, 0.022, 0],
    [1.08, -0.001, 0], [1.18, 0.029, 0], [1.237, 0.095, 0], [1.258, 0.113, 0]], true));
  parts.add(m.graphite, contour([[1.254, 0.110, 0], [1.271, 0.119, 0], [1.283, 0.118, 0]]));
  parts.add(m.light, piping(t => rim(t * TAU, 1.269, 0.1232), 192, 0.0045, true));
  parts.add(m.pearl, contour([[1.273, 0.116, 0], [1.282, 0.137, 0], [1.293, 0.139, 0],
    [1.303, 0.135, 0], [1.395, 0.0845, 0], [1.487, 0.034, 0], [1.506, 0.016, 0],
    [1.511, 0.004, 0], [1.503, -0.001, 0.08], [1.491, 0, 0.32], [1.477, 0, 0.70], [1.448, 0, 1]]));
  parts.add(m.graphite, piping(t => {
    const a = t * TAU;
    const z = -Math.cos(a) * hullRadius(a, 1.448);
    return polar(a, droneCabinEnvelope.sillAt(z) - 0.014, 0, 1);
  }, 180, 0.007, true));

  // The soft black demister reveal separates the lacquered brow from the windscreen.
  parts.add(m.graphite, piping(t => rim((t - 0.5) * TAU, 1.510, 0.003), 164, 0.0042, true));

  const floor = surface(128, 34, (u, v) => {
    const a = u * TAU;
    const r = (hullRadius(a, floorY) - 0.010) * v;
    const x = Math.sin(a) * r, z = -Math.cos(a) * r;
    // The mat is backed by moulded covers where the landing struts meet the belly.
    const strut = Math.exp(-(((Math.abs(x) - 0.66) / 0.16) ** 4 + ((Math.abs(z) - 0.966) / 0.17) ** 4));
    return new Vector3(x, floorY + 0.057 * strut, z);
  });
  const pos = floor.getAttribute('position');
  const uv = floor.getAttribute('uv');
  const colors: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let contact = 0;
    for (const seat of D.seats) contact += 0.40 * Math.exp(-(((x - seat[0]) / 0.34) ** 2 + ((z - seat[2]) / 0.47) ** 2));
    const ao = (1 - contact) * (1 - 0.22 * uv.getY(i) ** 8);
    colors.push(ao, ao, ao);
    uv.setXY(i, x / 2.4, z / 4.4);
  }
  floor.setAttribute('color', new Float32BufferAttribute(colors, 3));
  parts.add(m.carpet, floor);
}

/** The aft headliner follows the underside of the rear arm-root fairings. */
function headlinerHeight(x: number, z: number) {
  const y = droneCabinEnvelope.roofAt(x, z) - 0.023;
  const dx = Math.abs(x) - 0.82;
  const r = (dx / 0.284) ** 2 + ((z - 1.10) / 0.350) ** 2;
  if (r >= 1.42) return y;
  const cap = droneCabinEnvelope.roofAt(0.82, 1.10) + 0.02 - 0.123 * Math.sqrt(Math.max(0, 1 - r));
  const t = Math.min(1, (1.42 - r) / 0.40);
  return y - Math.max(0, y - cap + 0.014) * t * t * (3 - 2 * t);
}

/** Bond a compact shoe to the outer face of the windscreen frame. The boom
 * picks up on its original centreline and taper just outside the glazing. */
export function forwardMount(root: Vec3, end: Vec3) {
  const from = new Vector3(...root);
  const to = new Vector3(...end);
  const t = 0.74 / from.distanceTo(to);
  const start = from.clone().lerp(to, t);
  const radius = blend(0.12, 0.08, t);
  const axis = to.sub(from).normalize();
  const across = axis.clone().cross(new Vector3(0, 1, 0)).normalize();
  const top = across.clone().cross(axis);
  const inward = new Vector3(-axis.x, 0, -axis.z).normalize();
  const x0 = Math.sign(start.x) * 0.915;
  const collar = start.clone().addScaledVector(axis, 0.032);
  const fairing = surface(48, 24, (u, v) => {
    const c = Math.cos(u * TAU), s = Math.sin(u * TAU);
    // The closed sole runs along the narrow carbon arch under the glass.
    const soleRadius = Math.min(1, v * 12);
    const x = x0 + 0.084 * soleRadius * (across.x * c + inward.x * s);
    const z = droneCabinEnvelope.glass.aPillar + 0.033 * soleRadius * (across.z * c + inward.z * s);
    const sole = new Vector3(x, droneCabinEnvelope.roofAt(x, z) + 0.001, z);
    const rimRadius = (radius + 0.003) * Math.min(1, (1 - v) * 12);
    const rim = collar.clone().addScaledVector(across, rimRadius * c).addScaledVector(top, rimRadius * s);
    const p = sole.lerp(rim, Math.max(0, Math.min(1, (v * 12 - 1) / 10)));
    p.y = Math.max(p.y, droneCabinEnvelope.roofAt(p.x, p.z) + 0.001);
    return p;
  });
  return { start: start.toArray(), radius, fairing };
}

function glazingTrim(parts: Fittings, overhead: Fittings, m: CabinFinishes) {
  // The windscreen uses the airframe's carbon frame. Start the pearl trim
  // behind the front seats' eye line, at the rear edge of the panoramic glass.
  for (const z of [droneCabinEnvelope.glass.roofBar, droneCabinEnvelope.glass.bPillar, droneCabinEnvelope.glass.cPillar]) {
    const arch = (u: number, v: number, inset = 0) => {
      const end = Math.abs(2 * u - 1) ** 5;
      const width = 0.041 + 0.036 * end;
      const a = TAU * v;
      const station = z + width * Math.sin(a);
      const [x, y] = droneCabinEnvelope.archPoint(station, u);
      const n = new Vector3(x / 1.22, (y - 1.44) / 0.82, 0).normalize();
      const foot = Math.max(0, 1 - Math.sin(u * Math.PI) / 0.24) ** 2;
      const p = new Vector3(x, y - foot * 0.19, station).addScaledVector(n, -0.039 + Math.cos(a) * 0.030 - inset);
      // The return descends below the sill, where the shell curves inward.
      if (foot > 0) p.x = Math.sign(x) * Math.min(Math.abs(p.x), halfWidthAt(p.y, station) - 0.012);
      return p;
    };
    // The side door frames stop at the solid roof's headliner.
    overhead.add(m.pearl, surface(68, 12, arch));
    overhead.add(m.pewter, piping(t => arch(t, 0.68, 0.001), 72, 0.0021));
  }

  // A fitted aft bulkhead closes the unglazed tail behind the second row.
  const aft = (u: number, v: number) => {
    const side = 2 * u - 1;
    const z = 1.70 + 0.23 * (1 - side * side);
    const x = side * (droneCabinEnvelope.halfWidthAt(1.5, z) - 0.025);
    const cap = droneCabinEnvelope.roofAt(x, z) - 0.020;
    const y = blend(1.38, cap, v);
    return new Vector3(x, y, z + 0.035 * Math.sin(v * Math.PI));
  };
  overhead.add(m.liner, surface(50, 24, aft));
  overhead.add(m.pewter, piping(t => aft(t, 0.24), 44, 0.003));
  const roof = surface(32, 40, (u, v) => {
    const z = blend(droneCabinEnvelope.glass.roofBar, 1.94, v);
    const x = (u * 2 - 1) * (droneCabinEnvelope.halfWidthAt(droneCabinEnvelope.glass.doorTop, z) - 0.018);
    return new Vector3(x, headlinerHeight(x, z), z);
  });
  overhead.add(m.liner, roof);
  for (const side of [-1, 1]) {
    overhead.add(m.pearl, piping(t => {
      const z = blend(droneCabinEnvelope.glass.roofBar, droneCabinEnvelope.glass.cPillar, t);
      return new Vector3(side * (droneCabinEnvelope.halfWidthAt(droneCabinEnvelope.glass.doorTop, z) - 0.035), droneCabinEnvelope.glass.doorTop + 0.002, z);
    }, 58, 0.025));
    // Door pull recessed into the sculpted shoulder, with a slim bright return edge.
    for (const sideAngle of [1.39, 2.05]) {
      const aperture = (t: number, y: number) => band(side * (sideAngle + (t - 0.5) * 0.16), y, 0.006);
      parts.add(m.graphite, piping(t => aperture(t, 0.57), 20, 0.008));
      parts.add(m.pewter, piping(t => aperture(0.04 + 0.92 * t, 0.59), 20, 0.003));
    }
    for (let n = 0; n < 4; n++) {
      // Flush ventilation slots in the cheek outboard of the display.
      parts.add(m.graphite, piping(t => band(side * (0.81 + 0.16 * t), 0.31 + n * 0.105, 0.003), 20, 0.0025));
    }
  }
}

function cabinInstruments(parts: Fittings, m: CabinFinishes) {
  // The insert starts a pearl shoulder in from the pilot's door and ends where the pilot's
  // view does at the narrowest field of view (55 degrees on a 16:9 screen).
  const from = -0.43, to = 0.25;
  const path = new CatmullRomCurve3(Array.from({ length: 49 }, (_, i) => band(blend(from, to, i / 48), 0.5, 0.0079)));
  const length = path.getLength();
  const heightAt = (lo: number, hi: number) => band(0, lo).distanceTo(band(0, hi));
  const cols = 80, rows = 16;
  const lens = (inset: number, lo: number, hi: number, lift: number) => {
    const width = length - 2 * inset;
    const height = heightAt(lo, hi);
    const radius = height * 0.25;
    const roundedU = (u: number, v: number) => {
      const dy = Math.max(0, radius - height * Math.min(v, 1 - v));
      const edge = (radius - Math.sqrt(Math.max(0, radius * radius - dy * dy))) / width;
      return blend(edge, 1 - edge, u);
    };
    const geometry = surface(cols, rows, (u, v) => {
      const point = path.getPointAt((inset + width * roundedU(u, v)) / length);
      return band(Math.atan2(point.x, -point.z), blend(lo, hi, v), lift);
    });
    // A millimetre of graphics covers the same length everywhere along the curved glass.
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setX(i, roundedU(uv.getX(i), uv.getY(i)));
    return geometry;
  };

  parts.add(m.pewter, lens(0, 0.088, 0.938, 0.004));
  parts.add(m.graphite, lens(0.004, 0.096, 0.929, 0.0057));
  const inset = 0.007;
  const lo = 0.108, hi = 0.918;
  const display = flightDisplay((length - 2 * inset) / heightAt(lo, hi));
  const screen = new Mesh(lens(inset, lo, hi, 0.0079), display.material);
  screen.name = 'Panoramic flight display';
  // Project a few points along both curved edges, including their rounded
  // ends. The display stays fixed in the cabin, so cache these in local space.
  const edge: Vector3[] = [];
  const positions = screen.geometry.getAttribute('position');
  for (let i = 0; i <= cols; i += cols / 8) {
    edge.push(new Vector3().fromBufferAttribute(positions, i), new Vector3().fromBufferAttribute(positions, rows * (cols + 1) + i));
  }
  const middle = (rows / 2) * (cols + 1);
  edge.push(new Vector3().fromBufferAttribute(positions, middle), new Vector3().fromBufferAttribute(positions, middle + cols));
  const projection = new Matrix4();
  const point = new Vector3();
  function fits(camera: PerspectiveCamera) {
    camera.updateMatrixWorld();
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(screen.matrixWorld);
    for (const p of edge) {
      point.copy(p).applyMatrix4(projection);
      if (Math.abs(point.x) > 0.98 || Math.abs(point.y) > 0.98 || point.z > 1 || point.z < -1) return false;
    }
    return true;
  }
  return { screen, update: display.update, fits };
}

export function createPearlCabin() {
  const materials = cabinFinishes();
  const parts = new Fittings();
  linings(parts, materials);
  const overhead = new Fittings();
  glazingTrim(parts, overhead, materials);
  const instruments = cabinInstruments(parts, materials);
  const group = new Group();
  group.name = 'Pearl cabin';
  const canopy = overhead.build('Overhead lining');
  group.add(parts.build('Cabin surround'), canopy, cabinSeats(materials), instruments.screen);
  return { group, canopy, update: instruments.update, displayFits: instruments.fits };
}
