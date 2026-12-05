import {
  AdditiveBlending, CanvasTexture, DoubleSide, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial,
  RepeatWrapping, SRGBColorSpace,
} from 'three/webgpu';
import {
  cameraPosition, color, float, frontFacing, mix, modelWorldMatrixInverse, normalLocal,
  normalWorld, positionLocal, positionWorld, select, smoothstep, texture, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { U } from '../../state.ts';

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

function luminous(name: string, tint: number, power: number) {
  const m = finish(name, 0x13222c, 0.3);
  m.emissiveNode = color(tint).mul(power).div(U.exposure.clamp(0.07, 4));
  m.userData.castShadow = false;
  return m;
}

// A depth-tested falloff hugs each lens, including in the WebGL studio.
function halo(tint: number) {
  const m = new MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
  });
  m.name = 'Light diffusion';
  m.colorNode = color(tint).div(U.exposure.clamp(0.03, 6));
  const across = uv().y.sub(0.5).abs().mul(2).oneMinus().pow(3);
  const ends = uv().x.mul(uv().x.oneMinus()).mul(18).clamp();
  // At grazing angles fade the sheet before its edge can silhouette against the sky.
  const facing = normalWorld.dot(cameraPosition.sub(positionWorld).normalize()).abs().mul(2).clamp();
  m.opacityNode = across.mul(ends).mul(facing).mul(U.nightLights.mul(0.34).add(0.075));
  m.userData.castShadow = false;
  m.forceSinglePass = true;
  return m;
}

/** Laminated canopy with a coated upper edge and a low-reflection inner face. */
export function canopyGlass() {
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

export function finishes() {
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
  const ice = luminous('Ice blue light guide', 0xb2e1ff, 1);
  const headlamp = luminous('LED headlights', 0xdbf4ff, 3.4);
  const taillamp = luminous('Continuous tail light', 0xff0201, 0.92);
  taillamp.color.set(0x290000);
  taillamp.roughness = 0.61;
  for (const m of [stitch, alloy, flute]) m.userData.castShadow = false;
  return { silver, hull, alloy, wordmark, seal, graphite, suede, carbon, flute, stitch, ice, headlamp, taillamp,
    redGlow: halo(0xff0904), whiteGlow: halo(0xc5eaff), titanium: finish('Smoked titanium', 0x4c5c65, 0.29, 0.62),
    leather: hide(false), insert: hide(true), webbing: finish('Navy seat belt', 0x212b39, 0.8) };
}
export type Finishes = ReturnType<typeof finishes>;

/** A physical 3:1 instrument face. These are the concept's sample readings, independent of gameplay. */
export function instrumentGlass() {
  const map = swatch(1200, 400, c => {
    c.fillStyle = '#04090c'; c.fillRect(0, 0, 1200, 400);
    c.save();
    c.translate(260, 200);
    c.beginPath(); c.arc(0, 0, 161, 0, Math.PI * 2); c.clip();
    const vertical = c.createLinearGradient(0, -161, 0, 161);
    vertical.addColorStop(0, '#051a35'); vertical.addColorStop(0.495, '#057bcb');
    vertical.addColorStop(0.5, '#a25b29'); vertical.addColorStop(1, '#311a10');
    c.fillStyle = vertical; c.fillRect(-165, -165, 330, 330);
    c.fillStyle = '#d7f5ff'; c.fillRect(-160, -1, 320, 2);
    for (let i = 0; i < 72; i++) {
      c.fillRect(-1, -161, 2, i % 6 === 0 ? 19 : 6); c.rotate(Math.PI / 36);
    }
    for (let n = -4; n <= 4; n++) {
      const w = n % 2 ? 11 : 26;
      c.fillRect(-w, n * 24, 2 * w, 2);
    }
    c.fillStyle = 'white';
    c.beginPath();
    for (const [x, y] of [[-81, -6], [-15, -6], [0, -19], [15, -6], [81, -6], [81, 6], [14, 4], [0, 10], [-14, 4], [-81, 6]]) c.lineTo(x, y);
    c.fill(); c.restore();
    c.fillStyle = '#354249';
    for (const x of [503, 810]) c.fillRect(x, 47, 2, 306);
    c.fillRect(550, 199, 545, 2);
    c.textAlign = 'center';
    ['ALT', 'SPD', 'V/S', 'HDG'].forEach((label, i) => {
      const x = i % 2 ? 966 : 656, y = i < 2 ? 77 : 259;
      c.font = '42px Arial'; c.fillStyle = '#f7f3ea'; c.fillText(label, x, y);
      c.font = '68px Arial'; c.fillStyle = '#69ecff';
      c.fillText(['84 m', '76 km/h', '0.0', '270°'][i], x, y + 81);
    });
  });
  const m = finish('Pilot flight display', 0x05080a, 0.42);
  m.emissiveNode = texture(map).rgb.mul(float(0.96).div(U.exposure.clamp(0.07, 4)));
  m.userData.castShadow = false;
  return m;
}
