import { bearing, type Rect } from '@oilrig/model-api';
import {
  Color,
  Vector2,
  DoubleSide,
  type Material,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
} from 'three/webgpu';
import {
  Fn,
  Loop,
  abs,
  attribute,
  bumpMap,
  cameraPosition,
  color,
  dot,
  float,
  floor,
  fract,
  fwidth,
  hash,
  int,
  length,
  max,
  min,
  mix,
  mx_cell_noise_vec3,
  mx_fractal_noise_float,
  mx_noise_float,
  modelWorldMatrixInverse,
  normalLocal,
  normalWorld,
  normalize,
  positionLocal,
  positionWorld,
  uniform,
  saturate,
  select,
  smoothstep,
  sqrt,
  step,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
export { disposal, disposeGeometry, disposeTree, visualModel } from './visual.ts';

export function createState() {
  return {
    time: uniform(0), wetness: uniform(0), nightLights: uniform(0),
    windDir: uniform(new Vector2(1, 0)), windSpeed: uniform(5),
  };
}
export type FinishState = ReturnType<typeof createState>;

type Conditions = Partial<Record<'wetness' | 'night' | 'windSpeed' | 'windDirection', number | string | boolean>>;

export function updateState(state: FinishState, dt: number, values: Conditions) {
  state.time.value += dt;
  if (values.wetness !== undefined) state.wetness.value = Number(values.wetness);
  if (values.night !== undefined) state.nightLights.value = Number(values.night);
  if (values.windSpeed !== undefined) state.windSpeed.value = Number(values.windSpeed);
  if (values.windDirection !== undefined) bearing(state.windDir.value, Number(values.windDirection));
}

// TSL graph builders: node types are kept loose on purpose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

const n01 = (n: Node) => n.mul(0.5).add(0.5);

/** Surface wetness for exposed surfaces (more on upward faces, none below the waterline). */
function wetMask({ wetness, height }: Palette) {
  const up = saturate(normalWorld.y);
  return wetness.mul(up.mul(0.6).add(0.4)).mul(step(0.3, height));
}

function paintedSteel(state: Palette, base: number, rustiness: number) {
  const m = new MeshStandardNodeMaterial();
  const { p, height: y } = state;
  const grime: Node = n01(mx_fractal_noise_float(p.mul(0.35), 4, 2, 0.5)).toVar();
  const fine: Node = n01(mx_noise_float(p.mul(9))).toVar();
  const streak = n01(mx_fractal_noise_float(p.mul(vec3(4, 0.08, 4)), 3, 2, 0.5));
  const rustSpot = smoothstep(0.66, 0.84, n01(mx_fractal_noise_float(p.mul(1.7).add(13.1), 4, 2, 0.55)));
  const streakMask = smoothstep(0.58, 0.86, streak);
  const splash = smoothstep(7, 2, y).mul(smoothstep(-3.5, -0.5, y));
  const submerged = smoothstep(-0.3, -2.5, y);
  const rustCol = mix(color(0x4a1f0c), color(0x9a4e1e), fine);
  const growthCol = mix(color(0x1c2615), color(0x46502f), grime);
  const paint = color(base).mul(grime.mul(0.22).add(0.84));
  const rustAmt = saturate(
    max(
      rustSpot.mul(0.8 * rustiness),
      max(streakMask.mul(0.45 * rustiness), splash.mul(smoothstep(0.25, 0.65, grime.add(fine.mul(0.4)))).mul(0.9)),
    ),
  ).toVar();
  const up = saturate(normalWorld.y);
  const salt = up.mul(smoothstep(0.72, 0.95, fine)).mul(0.22);
  const c = mix(mix(mix(paint, rustCol, rustAmt), growthCol, submerged.mul(0.88)), color(0xd8d3c2), salt);
  const wet = wetMask(state);
  m.colorNode = c.mul(float(1).sub(wet.mul(0.3)));
  m.roughnessNode = mix(grime.mul(0.2).add(0.36), float(0.86), rustAmt).mul(float(1).sub(wet.mul(0.55)));
  m.metalnessNode = float(0);
  return m;
}

function bareSteel(state: Palette, base: number, metal = 0.55) {
  const m = new MeshStandardNodeMaterial();
  const { p } = state;
  const grime: Node = n01(mx_fractal_noise_float(p.mul(0.8), 3, 2, 0.5));
  const wet = wetMask(state);
  m.colorNode = color(base).mul(grime.mul(0.3).add(0.75)).mul(float(1).sub(wet.mul(0.25)));
  m.roughnessNode = grime.mul(0.25).add(0.35).mul(float(1).sub(wet.mul(0.5)));
  m.metalnessNode = float(metal);
  return m;
}

/**
 * Bar grating with see-through gaps. Coverage accounts for the bar depth, so it reads
 * open when looking down and nearly solid at grazing angles, the way real grating does.
 */
function grating(state: Palette, opts: { base: number; period: [number, number]; half: [number, number]; depth: [number, number]; metal: number }) {
  const m = new MeshStandardNodeMaterial();
  m.alphaHash = true;
  m.side = DoubleSide;
  const { p, normal, eye } = state;
  const V: Node = normalize(eye.sub(p));
  const vy = max(abs(V.y), 0.05);
  const s = p.xz;
  const [pa, pb] = opts.period;
  const coverage = (coord: Node, period: number, half: number, depth: number, vh: Node) => {
    const d = abs(fract(coord.div(period)).sub(0.5)).mul(period);
    const w = min(float(half).add(vh.mul(depth * 0.5).div(vy)), float(period * 0.5));
    const aa = fwidth(coord).mul(0.75).max(1e-5);
    const sharp = float(1).sub(smoothstep(w.sub(aa), w.add(aa), d));
    // When the pattern is sub-pixel, fall back to its analytic coverage.
    const blur = saturate(aa.mul(4 / period));
    return mix(sharp, w.mul(2 / period), blur);
  };
  const cA = coverage(s.y, pa, opts.half[0], opts.depth[0], abs(V.z));
  const cB = coverage(s.x, pb, opts.half[1], opts.depth[1], abs(V.x));
  const cov = float(1).sub(float(1).sub(cA).mul(float(1).sub(cB)));
  const horizontal = abs(normal.y).greaterThan(0.5);
  m.opacityNode = select(horizontal, cov, float(1));
  // Bar tops catch the light; between them you look into the dark depth of the grating.
  const zero = float(0);
  const tops = float(1).sub(float(1).sub(coverage(s.y, pa, opts.half[0], 0, zero)).mul(float(1).sub(coverage(s.x, pb, opts.half[1], 0, zero))));
  // At grazing angles the bar sides fill the view, so the darkening fades out.
  const grazing = float(1).sub(vy).pow(2);
  const shade = select(horizontal, mix(mix(float(0.32), float(1), tops), float(0.9), grazing), float(1));
  const grime: Node = n01(mx_fractal_noise_float(p.mul(0.5), 3, 2, 0.5));
  const wet = wetMask(state);
  m.colorNode = color(opts.base).mul(grime.mul(0.35).add(0.7)).mul(shade).mul(float(1).sub(wet.mul(0.25)));
  m.roughnessNode = grime.mul(0.2).add(0.45).mul(float(1).sub(wet.mul(0.5)));
  m.metalnessNode = float(opts.metal);
  return m;
}

function teak(state: Palette, grainAxis: 'x' | 'z') {
  const m = new MeshStandardNodeMaterial();
  const { p, normal } = state;
  const W = 0.14;
  const L = 2.4;
  const across = grainAxis === 'x' ? p.z : p.x;
  const along = grainAxis === 'x' ? p.x : p.z;
  const row = floor(across.div(W));
  const off = hash(row.add(10000)).mul(L);
  const seg = floor(along.add(off).div(L));
  const plank = hash(row.mul(31).add(seg.mul(7)).add(50000)).toVar();
  const v = fract(across.div(W)).mul(W);
  const seamD = min(v, float(W).sub(v));
  const u = fract(along.add(off).div(L)).mul(L);
  const endD = min(u, float(L).sub(u));
  const aa = fwidth(across).max(1e-5);
  const seam = float(1).sub(smoothstep(float(0.004).sub(aa), float(0.004).add(aa), seamD));
  const endSeam = float(1).sub(smoothstep(float(0.0025).sub(aa), float(0.0025).add(aa), endD));
  const caulk = max(seam, endSeam).mul(step(0.5, abs(normal.y))).toVar();
  const grain = n01(mx_fractal_noise_float(vec3(along.mul(0.7), across.mul(26), plank.mul(40)), 3, 2.2, 0.5)).toVar();
  const wood = mix(color(0x6e4224), color(0x9a6438), plank).mul(grain.mul(0.35).add(0.8));
  const weathered = mix(wood, color(0x8f8476), n01(mx_noise_float(p.mul(0.25))).mul(0.25));
  const wet = wetMask(state);
  m.colorNode = mix(weathered, color(0x0c0c0c), caulk).mul(float(1).sub(wet.mul(0.4)));
  m.roughnessNode = mix(grain.mul(0.15).add(0.55), float(0.45), caulk).mul(float(1).sub(wet.mul(0.6)));
  m.metalnessNode = float(0);
  m.normalNode = bumpMap(float(1).sub(caulk.mul(0.6)).add(grain.mul(0.08)), float(0.25));
  return m;
}

// Worley noise with unit jitter. The speck fades to zero at 0.08 cell, so only
// cells intersecting that radius can contribute. At most two per axis, versus
// the general nearest-point search over all 27 neighbors.
const concreteSpeck = Fn(([p]: Node[]) => {
  const radius = 0.08;
  const cell = floor(p).toVar();
  const local = vec3(p.sub(cell)).toVar();
  const lo = floor(local.sub(radius)).toVar();
  const hi = floor(local.add(radius)).toVar();
  const nearest = float(1).toVar();
  const axis = (name: 'x' | 'y' | 'z') => ({ name, start: int(lo[name]), end: int(hi[name]), condition: '<=' });
  Loop(axis('x'), ({ x }: Node) => {
    Loop(axis('y'), ({ y }: Node) => {
      Loop(axis('z'), ({ z }: Node) => {
        const offset = vec3(x, y, z);
        // Keep MaterialX’s centering and rounding for jitter = 1.
        const point = mx_cell_noise_vec3(cell.add(offset)).sub(0.5).add(0.5);
        const delta = offset.add(point).sub(local);
        nearest.assign(min(nearest, dot(delta, delta)));
      });
    });
  });
  return smoothstep(radius, 0, sqrt(nearest));
});

function concrete({ p }: Palette) {
  const m = new MeshStandardNodeMaterial();
  const mottle = n01(mx_fractal_noise_float(p.mul(0.6), 4, 2, 0.55));
  const fine = n01(mx_fractal_noise_float(p.mul(5), 3, 2, 0.5));
  const speck = concreteSpeck(p.mul(38));
  m.colorNode = mix(color(0x9e9a93), color(0xbdb8b0), mottle.mul(0.6).add(fine.mul(0.4))).mul(float(1).sub(speck.mul(0.18)));
  // Honed rather than mirror-polished: indoors the reflected sky read as blue clouds on the floor.
  m.roughnessNode = mottle.mul(0.12).add(fine.mul(0.06)).add(0.4);
  m.metalnessNode = float(0);
  return m;
}

function plaster({ p }: Palette) {
  const m = new MeshStandardNodeMaterial();
  const n = n01(mx_noise_float(p.mul(3)));
  m.colorNode = color(0xeeebe4).mul(n.mul(0.05).add(0.96));
  m.roughnessNode = float(0.92);
  m.metalnessNode = float(0);
  return m;
}

/**
 * Clear glass as a plain transparent surface: cheaper than transmission, which also left a
 * milky veil over everything seen through the Bridge's facades.
 */
function glass(opacity: number) {
  return new MeshPhysicalNodeMaterial({
    // Dark body color: clear glass reflects and tints but has no diffuse of its own; a pale
    // one lit up like a lampshade under the landing light and read milky by day.
    color: new Color(0x1a2423),
    metalness: 0,
    roughness: 0.03,
    transparent: true,
    opacity,
    depthWrite: false,
    side: DoubleSide,
    forceSinglePass: true,
  });
}

function helideck(state: Palette) {
  const m = new MeshStandardNodeMaterial();
  const { p, normal, pad: H } = state;
  const cx = (H.x0 + H.x1) / 2;
  const cz = (H.z0 + H.z1) / 2;
  const q = vec2(p.x.sub(cx), p.z.sub(cz)).toVar();
  const half = (H.x1 - H.x0) / 2;
  const aa = fwidth(p.x).max(1e-4).mul(1.5);
  const inside = (d: Node) => smoothstep(aa, aa.negate(), d); // 1 where d < 0
  // perimeter line
  const dEdge = min(float(half).sub(abs(q.x)), float(half).sub(abs(q.y)));
  const perimeter = inside(abs(dEdge.sub(0.35)).sub(0.15));
  // TD/PM circle
  const r = length(q);
  const ring = inside(abs(r.sub(3.6)).sub(0.5));
  // "H", readable from the gangway (west)
  const bar = (a: Node, b: Node, ha: number, hb: number) => inside(max(abs(a).sub(ha), abs(b).sub(hb)));
  const hMark = max(max(bar(q.x, q.y.sub(1.4), 2.0, 0.35), bar(q.x, q.y.add(1.4), 2.0, 0.35)), bar(q.x, q.y, 0.35, 1.4));
  const wear = smoothstep(0.25, 0.75, n01(mx_fractal_noise_float(p.mul(1.3), 3, 2, 0.5)));
  const top = step(0.5, normal.y);
  const grooves = smoothstep(0.02, 0.0, abs(fract(p.z.div(0.3)).sub(0.5)).mul(0.3).sub(0.135)).mul(top);
  const base = color(0x37413e).mul(n01(mx_noise_float(p.mul(2.5))).mul(0.15).add(0.9)).mul(float(1).sub(grooves.mul(0.35)));
  const white = color(0xe9e7df);
  const yellow = color(0xe7b10e);
  const mark = (c: Node, mask: Node) => (prev: Node) => mix(prev, c.mul(wear.mul(0.15).add(0.85)), mask.mul(0.95));
  const painted = mark(white, hMark.mul(top))(mark(yellow, ring.mul(top))(mark(white, perimeter.mul(top))(base)));
  const wet = wetMask(state);
  m.colorNode = painted.mul(float(1).sub(wet.mul(0.3)));
  m.roughnessNode = float(0.72).sub(max(ring, max(perimeter, hMark)).mul(0.12)).mul(float(1).sub(wet.mul(0.55)));
  m.metalnessNode = float(0.1);
  return m;
}

function corten(state: Palette) {
  const m = new MeshStandardNodeMaterial();
  const { p } = state;
  const n = n01(mx_fractal_noise_float(p.mul(1.8), 4, 2, 0.55));
  const wet = wetMask(state);
  m.colorNode = mix(color(0x5a2810), color(0x94481d), n).mul(float(1).sub(wet.mul(0.35)));
  m.roughnessNode = n.mul(0.15).add(0.78).mul(float(1).sub(wet.mul(0.4)));
  m.metalnessNode = float(0);
  return m;
}

function simple(hex: number, roughness: number, metalness = 0) {
  const m = new MeshStandardNodeMaterial({ color: new Color(hex), roughness, metalness });
  return m;
}

/** The frames of what slides and rides: the lift and the Bridge's doors. Whoever makes one owns it. */
export const bronzeFrame = () => simple(0x8c6a43, 0.32, 0.85);

/** Woven upholstery. Each piece sets its own color through vertex colors. */
function fabric({ p }: Palette) {
  const m = new MeshStandardNodeMaterial();
  // The color node reads the attribute itself: `vertexColors` would multiply it in a second time.
  const weave = n01(mx_noise_float(p.mul(vec3(260, 90, 260)))).mul(0.5).add(n01(mx_noise_float(p.mul(vec3(90, 260, 90)))).mul(0.5));
  const mottle = n01(mx_fractal_noise_float(p.mul(3), 3, 2, 0.5));
  m.colorNode = attribute('color', 'vec3').mul(weave.mul(0.12).add(0.88)).mul(mottle.mul(0.08).add(0.94));
  m.roughnessNode = float(0.92);
  m.metalnessNode = float(0);
  return m;
}

/** Honed pale stone (travertine) with faint veins. */
function stone({ p }: Palette) {
  const m = new MeshStandardNodeMaterial();
  const base = n01(mx_fractal_noise_float(p.mul(1.4), 4, 2, 0.5));
  const vein = smoothstep(0.03, 0.0, abs(mx_fractal_noise_float(p.mul(vec3(0.9, 2.5, 0.9)), 4, 2, 0.55)));
  m.colorNode = mix(color(0xc4bcad), color(0xd9d2c4), base).mul(float(1).sub(vein.mul(0.18)));
  m.roughnessNode = base.mul(0.1).add(0.45);
  m.metalnessNode = float(0);
  return m;
}

function lamp(state: Palette) {
  const m = new MeshStandardNodeMaterial({ color: new Color(0x2a2a2a), roughness: 0.5, metalness: 0.3 });
  m.emissiveNode = color(0xffd7a3).mul(state.nightLights.mul(18));
  return m;
}

export interface FinishOptions {
  /**
   * Where the patterns are anchored. `local`: they follow the asset. `world`: they run on from one
   * mesh to the next, for a host whose surfaces meet.
   */
  space?: 'local' | 'world';
  /** Height of the asset's origin above the water (m), in local space. */
  altitude?: number;
  /** The helideck its markings are painted on. */
  pad?: Rect;
}
type Weather = Pick<FinishState, 'wetness' | 'nightLights'>;
interface Palette extends Weather {
  /** The point, the surface normal and the camera in the space the patterns are anchored in. */
  p: Node;
  normal: Node;
  eye: Node;
  /** Height above the water. */
  height: Node;
  pad: Rect;
}

/** The finishes, each made when it is first read. */
export type FinishId = keyof ReturnType<typeof recipes>;
export type MaterialSet = Readonly<Record<FinishId, Material>> & Made;

/** What a set can tell and do about itself. These are not among its keys, which are the finishes. */
interface Made {
  /** The finishes made so far: all there is to dispose, and what a tree borrows from the set. */
  created(): ReadonlySet<Material>;
  dispose(): void;
}

export function createMaterials(
  { wetness, nightLights }: Weather,
  { space = 'local', altitude = 20, pad = { x0: -10, x1: 10, z0: -10, z1: 10 } }: FinishOptions = {},
): MaterialSet {
  const palette: Palette = space === 'world'
    ? { wetness, nightLights, pad, p: positionWorld, normal: normalWorld, eye: cameraPosition, height: positionWorld.y }
    : {
      wetness, nightLights, pad, p: positionLocal, normal: normalLocal,
      eye: modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz, height: positionLocal.y.add(altitude),
    };
  const made = new Map<FinishId, Material>();
  const all = recipes(palette);
  function finish(id: FinishId) {
    let material = made.get(id);
    if (!material) {
      material = all[id]();
      material.name = id;
      // Panes and nets let the light through.
      if (id === 'glass' || id === 'glassThin' || id === 'net') material.userData.castShadow = false;
      made.set(id, material);
    }
    return material;
  }
  const about: Made = {
    created: () => new Set(made.values()),
    dispose() {
      for (const material of made.values()) material.dispose();
      made.clear();
    },
  };
  const getters = Object.keys(all).map((id) => [id, { enumerable: true, get: () => finish(id as FinishId) }]);
  return Object.create(about, Object.fromEntries(getters));
}

function recipes(palette: Palette) {
  return {
    steelYellow: () => paintedSteel(palette, 0xf0b20a, 1),
    steelDark: () => paintedSteel(palette, 0x2b2a28, 1.4),
    steelGray: () => bareSteel(palette, 0x8b8e90),
    grating: () => grating(palette, { base: 0x8e9193, period: [0.034, 0.1], half: [0.0028, 0.0025], depth: [0.03, 0.012], metal: 0.45 }),
    net: () => grating(palette, { base: 0x1f2224, period: [0.1, 0.1], half: [0.006, 0.006], depth: [0.01, 0.01], metal: 0 }),
    /** Planks along x. */
    teak: () => teak(palette, 'x'),
    /** Planks along z. */
    teakZ: () => teak(palette, 'z'),
    concrete: () => concrete(palette),
    plaster: () => plaster(palette),
    mullion: () => simple(0x17181a, 0.38, 0.6),
    glass: () => glass(0.12),
    glassThin: () => glass(0.2),
    helideck: () => helideck(palette),
    rubber: () => simple(0x0f0f0f, 0.88),
    corten: () => corten(palette),
    soil: () => simple(0x2a1c12, 1),
    lamp: () => lamp(palette),
    fabric: () => fabric(palette),
    stone: () => stone(palette),
  };
}
