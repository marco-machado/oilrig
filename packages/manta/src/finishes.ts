import {
  Vector3, AdditiveBlending, CanvasTexture, DoubleSide, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial,
  RepeatWrapping, SRGBColorSpace,
} from 'three/webgpu';
import {
  cameraPosition, color, float, frontFacing, mix, modelWorldMatrixInverse, normalLocal,
  normalWorld, positionLocal, positionWorld, select, smoothstep, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';

export function lighting() {
  return { exposure: uniform(1), nightLights: uniform(0), ambient: uniform(new Vector3(1, 1, 1)) };
}
export type Lighting = ReturnType<typeof lighting>;

// The Manta's finishes: paint, metals, glass, upholstery and the lamps' lenses.

function swatch(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const map = new CanvasTexture(c);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

function tile(x: number, y: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const map = swatch(128, 128, draw);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.repeat.set(x, y);
  return map;
}

function finish(name: string, hex: number, roughness: number, metalness = 0) {
  return new MeshStandardNodeMaterial({ name, color: hex, roughness, metalness, side: DoubleSide });
}

/* eslint-disable @typescript-eslint/no-explicit-any */

function luminous(U: Lighting, name: string, tint: number, power: any) {
  const m = finish(name, 0x13222c, 0.3);
  m.emissiveNode = color(tint).mul(power).div(U.exposure.clamp(0.07, 4));
  m.userData.castShadow = false;
  return m;
}

// A depth-tested falloff hugs each lens, including in the WebGL studio.
function halo(U: Lighting, tint: number, level: any) {
  const m = new MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
  });
  m.name = 'Light diffusion';
  m.colorNode = color(tint).div(U.exposure.clamp(0.03, 6));
  const across = uv().y.sub(0.5).abs().mul(2).oneMinus().pow(3);
  const ends = uv().x.mul(uv().x.oneMinus()).mul(18).clamp();
  // At grazing angles fade the sheet before its edge can silhouette against the sky.
  const facing = normalWorld.dot(cameraPosition.sub(positionWorld).normalize()).abs().mul(2).clamp();
  m.opacityNode = across.mul(ends).mul(facing).mul(U.nightLights.mul(0.34).add(0.075)).mul(level).clamp();
  m.userData.castShadow = false;
  m.forceSinglePass = true;
  return m;
}

/** Laminated canopy with a coated upper edge and a low-reflection inner face. */
export function canopyGlass(U: Lighting) {
  const glass = new MeshPhysicalNodeMaterial({
    name: 'Panoramic laminated glass', side: DoubleSide, transparent: true, depthWrite: false,
    roughness: 0.19, clearcoat: 0.32, clearcoatRoughness: 0.22, ior: 1.5,
  });
  const p = positionLocal;
  const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
  const incident = p.sub(eye).normalize();
  const normal = normalLocal.normalize();
  const grazing = incident.dot(normal).abs().oneMinus().pow(3);
  const roof = smoothstep(1.64, 2.15, p.y);
  const side = uv().x.min(uv().x.oneMinus());
  const edge = side.min(uv().y.oneMinus());
  // Fade the ceramic seal into rows of progressively smaller dots. Sampling
  // a mipmapped mask keeps the fine pattern stable at aircraft-view scale.
  const frit = swatch(128, 16, c => {
    c.fillStyle = 'white';
    for (let i = 0; i < 8; i++) {
      c.beginPath();
      c.arc(8 + 16 * i, i % 2 ? 11 : 5, 4.9 - 0.53 * i, 0, Math.PI * 2);
      c.fill();
    }
  });
  frit.wrapT = RepeatWrapping;
  const dots = texture(frit, vec2(side.sub(0.014).mul(24), p.z.mul(86))).a;
  const border = smoothstep(0.009, 0.028, edge).oneMinus().max(dots.mul(0.74));
  const inner = grazing.mul(0.35).add(roof.mul(0.31)).add(0.16);
  const outer = grazing.mul(0.52).add(roof.mul(0.06)).add(0.31);
  glass.opacityNode = mix(select(frontFacing, outer, inner), float(0.88), border);
  glass.colorNode = mix(select(frontFacing, color(0x112c3f), color(0x164059)), color(0x07161f), border);

  // Trace the reflected sightline onto the dashboard in cabin coordinates.
  // The light guide follows the brow at the base of the glass and shifts
  // with the observer, without an extra scene pass or a full-screen overlay.
  const ray = incident.reflect(normal);
  const down = ray.z.mul(0.31).sub(ray.y);
  const distance = p.y.sub(1.32).sub(p.z.add(1.757).mul(0.31)).div(down.max(0.01));
  const hit = p.add(ray.mul(distance));
  const x = hit.x.abs();
  const z = x.pow(2).mul(0.112).add(x.pow(6).mul(0.196)).sub(1.757);
  const delta = hit.z.sub(z);
  const valid = smoothstep(0.03, 0.25, distance).mul(smoothstep(0.08, 0.24, down))
    .mul(smoothstep(0.91, 1.075, x).oneMinus());
  const strip = smoothstep(0.012, 0.082, delta.abs()).oneMinus();
  const rim = smoothstep(0.002, 0.023, delta.add(0.046).abs()).oneMinus();
  const slots = hit.z.add(2.46).sub(x.pow(2).mul(0.63)).abs();
  const vents = smoothstep(0.016, 0.05, slots).oneMinus().mul(smoothstep(0.51, 0.65, x).oneMinus())
    .mul(smoothstep(0.045, 0.095, x));
  const glint = color(0x99d8ff).mul(strip.mul(0.32)).add(color(0xffd09f).mul(rim.mul(0.18)))
    .add(color(0xb6d1df).mul(vents.mul(0.095)));
  const reflection = glint.mul(valid).mul(U.nightLights.mul(-0.58).add(1));
  glass.emissiveNode = select(frontFacing, vec3(0), reflection.div(U.exposure.clamp(0.04, 6)));
  return glass;
}

function hide(perforated: boolean) {
  const m = finish(perforated ? 'Ventilated cognac leather' : 'Cognac leather', 0xc86c37, 0.54);
  m.map = tile(6, 8, c => {
    c.fillStyle = '#f6f4f0';
    c.fillRect(0, 0, 128, 128);
    let seed = 34567;
    for (let i = 0; i < 5000; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      c.fillStyle = i % 2 ? '#ffffff50' : '#49180318';
      c.fillRect(seed & 127, (seed >> 12) & 127, 2, 1);
    }
    if (perforated) {
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
        const x = 4 + i * 16 + 8 * (j % 2), y = j * 16 + 8;
        c.fillStyle = '#fff';
        c.beginPath(); c.arc(x, y + 1, 3.2, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#452617';
        c.beginPath(); c.arc(x, y, 2.9, 0, Math.PI * 2); c.fill();
      }
    }
  });
  m.bumpMap = m.map;
  m.bumpScale = 0.00045;
  return m;
}

export function finishes(U: Lighting) {
  /** How brightly the lamps burn, as multiples of their steady glow: whoever flies it flashes them. */
  const lamps = { head: uniform(1), tail: uniform(1) };
  const silver = new MeshPhysicalNodeMaterial({
    name: 'Satin platinum', color: 0xc3c6c8, metalness: 0.68, roughness: 0.27,
    clearcoat: 0.42, clearcoatRoughness: 0.18, side: DoubleSide,
  });
  const hull = new MeshPhysicalNodeMaterial({
    name: 'Midnight petrol lacquer', color: 0x102734, metalness: 0.38, roughness: 0.25,
    clearcoat: 0.75, clearcoatRoughness: 0.17, side: DoubleSide,
  });
  const alloy = finish('Champagne alloy', 0xe3ab76, 0.26, 0.72);
  const wordmark = finish('Manta lettering', 0xeee1ce, 0.35, 0.42);
  wordmark.map = swatch(512, 108, c => {
    c.font = 'bold 82px Arial';
    c.textAlign = 'center';
    c.fillStyle = '#fff';
    [...'MANTA'].forEach((letter, i) => c.fillText(letter, 64 + i * 96, 84));
  });
  wordmark.alphaTest = 0.42;
  wordmark.userData.castShadow = false;
  const seal = finish('Graphite', 0x151b21, 0.52, 0.24);
  const graphite = finish('Graphite fan guards', 0x24272d, 0.33, 0.56);
  const suede = finish('Midnight microsuede', 0x202637, 0.91);
  const carbon = finish('Satin carbon twill', 0xffffff, 0.42, 0.19);
  carbon.map = tile(32, 6, c => {
    c.fillStyle = '#151b27';
    c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      const over = (i + j) % 4 < 2;
      c.fillStyle = over ? '#242934' : '#191e29';
      c.fillRect(i * 16, j * 16, 16, 16);
      c.fillStyle = '#ffffff09';
      for (let k = 0; k < 16; k += 4) {
        c.fillRect(i * 16 + (over ? k : 0), j * 16 + (over ? 0 : k), over ? 1 : 16, over ? 16 : 1);
      }
    }
  });
  const flute = finish('Edge-lit fluted titanium', 0x3e566a, 0.34, 0.5);
  const stripes = tile(36, 1, c => {
    for (let x = 0; x < 128; x++) {
      const v = Math.round(202 + Math.cos(Math.PI * x / 8) * 52);
      c.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
      c.fillRect(x, 0, 1, 128);
    }
  });
  flute.emissiveNode = texture(stripes).rgb.mul(color(0x9ddaff))
    .mul(uv().y.pow(2).mul(0.72).add(0.12)).div(U.exposure.clamp(0.07, 4));
  const stitch = finish('Saddle stitching', 0xe3a36d, 0.74);
  const ice = luminous(U, 'Ice blue light guide', 0xb2e1ff, 1);
  const headlamp = luminous(U, 'LED headlights', 0xdbf4ff, lamps.head.mul(3.4));
  const taillamp = luminous(U, 'Continuous tail light', 0xff0201, lamps.tail.mul(0.92));
  taillamp.color.set(0x290000);
  taillamp.roughness = 0.61;
  for (const m of [stitch, alloy, flute]) m.userData.castShadow = false;
  return { lighting: U, lamps, silver, hull, alloy, wordmark, seal, graphite, suede, carbon, flute, stitch, ice, headlamp, taillamp,
    redGlow: halo(U, 0xff0904, lamps.tail), whiteGlow: halo(U, 0xc5eaff, lamps.head), titanium: finish('Smoked titanium', 0x4c5c65, 0.29, 0.62),
    leather: hide(false), insert: hide(true), webbing: finish('Navy seat belt', 0x212b39, 0.8) };
}
export type Finishes = ReturnType<typeof finishes>;
