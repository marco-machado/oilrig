import type { Rect } from '@oilrig/model-api';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import {
  AdditiveBlending, BufferAttribute, Color, Data3DTexture, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, MathUtils, Matrix4, Mesh,
  MeshBasicNodeMaterial, type Node, RedFormat, Sphere, Vector2, Vector3,
} from 'three/webgpu';
import {
  Fn,
  attribute,
  bool,
  cameraPosition,
  cameraProjectionMatrix,
  color,
  cross,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  positionLocal,
  float,
  floor,
  fract,
  length,
  max,
  min,
  normalize,
  screenSize,
  select,
  sin,
  smoothstep,
  texture3D,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

// Each effect takes the uniforms it is driven by. Those of a host that has its own come from the host.

/** What the host's world sets for the rain. */
export const rainUniforms = (time = uniform(0)) => ({
  time,
  fogColor: uniform(new Color()),
  rain: uniform(0),
  nightLights: uniform(0),
  lightning: uniform(0),
  windSpeed: uniform(0),
  windDir: uniform(new Vector2()),
});
export type RainInputs = ReturnType<typeof rainUniforms>;

/** A flat surface and the roof over it. */
export const siteUniforms = () => ({
  surfaceY: uniform(0),
  surfaceHalf: uniform(new Vector2()),
  roof: uniform(new Vector3()),
  roofHalf: uniform(new Vector2()),
});

/** The volume rain stays out of, while there is one. */
export const exclusionUniforms = () => ({
  exclude: uniform(false),
  worldToVolume: uniform(new Matrix4()),
  halfExtents: uniform(new Vector3(1, 1, 1)),
});
export type Exclusion = ReturnType<typeof exclusionUniforms>;

export const sprayUniforms = (time = uniform(0)) => ({
  time,
  center: uniform(new Vector3()),
  strength: uniform(0),
  /** Light on the spray: sky, sun and the lamps around it (unlit, it would glow white at night). */
  light: uniform(new Color(1, 1, 1)),
});

/** Where the drops fall, in the frame of the effect. */
export interface Site {
  /** The camera. */
  eye: Node<'vec3'>;
  /** How far a drop at `p` can fall, `drop` of it downward for each meter, before something stops it. Negative under a cover. */
  room(p: Node<'vec3'>, drop: Node<'float'>): Node<'float'>;
  /** Whether a point is in a volume that stays dry. Streaks that touch one are not drawn. */
  dry(p: Node<'vec3'>): Node<'bool'>;
  /** The height of the surface at `xz` and whether drops splash on it there. */
  surface(xz: Node<'vec2'>): { y: Node<'float'>; wet: Node<'bool'> };
}

/**
 * A volume that rain stays out of: a smooth shell (a superellipsoid of exponent 4) that fills a box
 * of these half extents around the middle of its own frame. It holds a whole cabin, nose and tail
 * tips included, without its mesh. The host moves it by changing the matrix.
 */
export interface RainExclusion {
  worldToVolume: Matrix4;
  halfExtents: Vector3;
}

/** Sets the volume, or clears it with null. It takes effect in the next frame, with the shaders as they are. */
export function setExclusion(u: Exclusion, volume: RainExclusion | null) {
  if (volume) {
    const { x, y, z } = volume.halfExtents;
    if (!(x > 0 && y > 0 && z > 0)) throw new Error('Rain exclusion needs positive half extents.');
    u.worldToVolume.value.copy(volume.worldToVolume);
    u.halfExtents.value.copy(volume.halfExtents);
  }
  u.exclude.value = volume !== null;
}

const excluded = (world: Node<'vec3'>, u: Exclusion): Node<'bool'> => {
  const local = u.worldToVolume.mul(vec4(world, 1)).xyz.div(u.halfExtents);
  const squared = local.mul(local);
  return select(u.exclude, squared.dot(squared).lessThan(1), bool(false));
};

/** Bounds and positions are in the model's local frame, wherever its host puts it. */
const cameraLocal = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;

/** One roof over one flat surface, both set by the model's parameters. */
export function simpleSite(U: ReturnType<typeof siteUniforms>, exclusion?: Exclusion): Site {
  const underRoof = (xz: Node<'vec2'>) => {
    const d = xz.sub(U.roof.xz).abs();
    return d.x.lessThan(U.roofHalf.x).and(d.y.lessThan(U.roofHalf.y));
  };
  return {
    eye: cameraLocal,
    room: (p, drop) => p.y.sub(select(underRoof(p.xz), max(U.surfaceY, U.roof.y), U.surfaceY)).div(drop),
    dry: q => (exclusion ? excluded(modelWorldMatrix.mul(vec4(q, 1)).xyz, exclusion) : bool(false)),
    surface(q) {
      const on = q.x.abs().lessThan(U.surfaceHalf.x).and(q.y.abs().lessThan(U.surfaceHalf.y));
      return { y: U.surfaceY, wet: on.and(underRoof(q).and(U.roof.y.greaterThan(U.surfaceY)).not()) };
    },
  };
}

export interface RainSite {
  /** What keeps the rain off. A streak that starts under one is not there, and one that starts above it ends on its top face. */
  covers: ReadonlyArray<Rect & { top: number }>;
  /** The open decks the drops splash on. Where they overlap the first counts. */
  decks: ReadonlyArray<Rect & { top: number }>;
  /** Parts of the decks that are under a roof or open to a floor below. */
  dry: readonly Rect[];
}

/** A host's decks and roofs, fixed for good, in world space. Drops that miss them all fall to the sea at y = 0. */
export function worldSite({ covers, decks, dry }: RainSite, exclusion: Exclusion): Site {
  const within = (x: Node<'float'>, z: Node<'float'>, r: Rect): Node<'bool'> => x.greaterThan(r.x0).and(x.lessThan(r.x1)).and(z.greaterThan(r.z0)).and(z.lessThan(r.z1));
  const any = (nodes: Array<Node<'bool'>>) => nodes.reduce((a, b) => a.or(b));
  return {
    eye: cameraPosition,
    room: (p, drop) => covers.reduce(
      (room: Node<'float'>, cover) => min(room, select(within(p.x, p.z, cover), p.y.sub(cover.top).div(drop), float(1e3))), p.y.div(drop)),
    dry: q => excluded(q, exclusion),
    surface(q) {
      if (!decks.length) return { y: float(0), wet: bool(false) };
      const on = decks.map(deck => within(q.x, q.y, deck));
      // The last deck needs no test: off all of them nothing is drawn.
      const y = decks.slice(0, -1).reduceRight((below: Node<'float'>, deck, i) => select(on[i], float(deck.top), below), float(decks.at(-1)!.top));
      const open = any(on);
      return { y, wet: dry.length ? open.and(any(dry.map(r => within(q.x, q.y, r))).not()) : open };
    },
  };
}

const BOX = new Vector3(34, 22, 34);
const WRAP = BOX.clone().multiplyScalar(100);
const FALL_SPEED = 8;
const WIND_SHARE = 0.8;
const STREAK = 0.004;
const SPLASH_AREA = 40;

/** Integrate the wind over time so a gust only affects the next step. */
export function rainTravel(U: RainInputs) {
  const travel = uniform(new Vector3());
  let last = U.time.value;
  return {
    travel,
    update() {
      const dt = U.time.value - last;
      last = U.time.value;
      if (dt === 0) return;
      const drift = U.windSpeed.value * WIND_SHARE * dt;
      const wind = U.windDir.value;
      const p = travel.value;
      p.x = MathUtils.euclideanModulo(p.x + wind.x * drift, WRAP.x);
      p.y = MathUtils.euclideanModulo(p.y - FALL_SPEED * dt, WRAP.y);
      p.z = MathUtils.euclideanModulo(p.z + wind.y * drift, WRAP.z);
    },
  };
}

/** One quad, drawn once for each seed. `corner` tells its four corners apart. */
function quads(count: number, corners: number[][]) {
  const g = new InstancedBufferGeometry();
  g.instanceCount = count;
  // Unread, but three takes the number of corners from it.
  g.setAttribute('position', new BufferAttribute(new Float32Array(4 * 3), 3));
  g.setAttribute('aSeed', new InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, Math.random), 4));
  g.setAttribute('aCorner', new BufferAttribute(new Float32Array(corners.flat()), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.boundingSphere = new Sphere(new Vector3(), 1e6);
  return g;
}

function additive() {
  const m = new MeshBasicNodeMaterial();
  m.transparent = true;
  m.depthWrite = false;
  m.blending = AdditiveBlending;
  m.fog = false;
  // Three compiles the scene's lights into an unlit material too, unless told not to.
  m.lights = false;
  return m;
}

/** What the rain shows of the light around it: the sky's (the fog's color), lightning, and at night a little of the lamps'. */
export const rainLight = (U: RainInputs): Node<'vec3'> => U.fogColor.mul(0.95).add(vec3(1, 0.84, 0.62).mul(U.nightLights.mul(0.03))).add(vec3(0.6, 0.65, 0.75).mul(U.lightning.mul(40)));

/** The size of one pixel at `dist` meters (m). */
const pixelAt = (dist: any) => dist.mul(2).div((cameraProjectionMatrix as any).element(1).element(1).abs().mul(screenSize.y));

/** Streaks wrap around the camera and end where they meet a roof or the ground. */
export function rainStreaks(U: RainInputs, count: number, { eye, room: roomAt, dry }: Site, travel: Node<'vec3'>) {
  const box = vec3(BOX.x, BOX.y, BOX.z);
  const fall = float(FALL_SPEED);
  const m = additive();
  const vFade = varyingProperty('float', 'vRainFade');
  m.positionNode = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    const c = attribute('aCorner', 'vec2') as any;
    const wind = vec3(U.windDir.x, 0, U.windDir.y).mul(U.windSpeed.mul(WIND_SHARE));
    const vel = vec3(wind.x, fall.negate(), wind.z);
    // 31 speeds in whole hundredths, so the travel can wrap at 100 boxes without a drop moving.
    const speed = floor(sd.w.mul(31)).div(100).add(0.85);
    const local = fract(sd.xyz.add(travel.mul(speed).div(box))).sub(0.5).mul(box);
    const base = eye.sub(fract(eye.div(box)).mul(box)).add(box.mul(0.5));
    let p: any = base.add(local);
    // Re-center on the camera along each axis.
    p = p.add(select(p.sub(eye).x.greaterThan(box.x.mul(0.5)), vec3(box.x.negate(), 0, 0), vec3(0)));
    p = p.add(select(p.sub(eye).x.lessThan(box.x.mul(-0.5)), vec3(box.x, 0, 0), vec3(0)));
    p = p.add(select(p.sub(eye).z.greaterThan(box.z.mul(0.5)), vec3(0, 0, box.z.negate()), vec3(0)));
    p = p.add(select(p.sub(eye).z.lessThan(box.z.mul(-0.5)), vec3(0, 0, box.z), vec3(0)));
    p = p.add(select(p.sub(eye).y.greaterThan(box.y.mul(0.5)), vec3(0, box.y.negate(), 0), vec3(0)));
    p = p.add(select(p.sub(eye).y.lessThan(box.y.mul(-0.5)), vec3(0, box.y, 0), vec3(0)));
    // `p` is the streak's upper end; it reaches `len` further along its fall.
    const dir = normalize(vel);
    const drop = dir.y.negate();
    const room = roomAt(p, drop).toVar();
    const len = min(float(0.5).add(sd.w.mul(0.45)), room);
    // Not there: under a cover, or with either end in a dry volume (none reaches in through the glass).
    const hidden = room.lessThan(0.04).or(dry(p)).or(dry(p.add(dir.mul(len))));
    const shown = select(hidden, float(0), smoothstep(sd.w, sd.w.add(0.05), U.rain));
    const toCam = eye.sub(p.add(dir.mul(len.mul(0.5))));
    const dist = length(toCam);
    // Never thinner than the pixels it is drawn on: further off a streak keeps a pixel and a
    // half of width and gives up brightness instead, so the far rain is a soft veil of fine
    // lines, not specks that come and go between the pixels.
    const half = max(float(STREAK), pixelAt(dist).mul(0.75));
    // Faint right at the lens, and fading out towards every face of the box, where a drop wraps to
    // the other side: it must not be seen to come or go. `p` is what wraps, so it is what counts.
    const off = p.sub(eye).div(box).abs();
    const reach = max(max(off.x, off.y), off.z);
    vFade.assign(shown.mul(float(STREAK).div(half)).mul(smoothstep(0.25, 1.6, dist)).mul(smoothstep(0.5, 0.36, reach)));
    const side = normalize(cross(dir, toCam));
    return p.add(side.mul(c.x.mul(half).mul(shown))).add(dir.mul(c.y.mul(len).mul(shown)));
  })();
  m.colorNode = Fn(() => rainLight(U))();
  m.opacityNode = Fn(() => {
    const c = attribute('aCorner', 'vec2') as any;
    // Soft across; along, a bright leading end with the tail trailing off above it.
    const across = float(1).sub(c.x.mul(c.x));
    const along = smoothstep(0, 0.7, c.y).mul(smoothstep(1, 0.9, c.y));
    return vFade.mul(across).mul(along).mul(0.36);
  })();
  const streaks = new Mesh(
    quads(count, [
      [-1, 0],
      [1, 0],
      [1, 1],
      [-1, 1],
    ]),
    m,
  );
  streaks.frustumCulled = false;
  streaks.renderOrder = 20;
  streaks.name = 'rain-streaks';
  return streaks;
}

export function rainSplashes(U: RainInputs, count: number, { eye, surface }: Site) {
  // ---- splashes: each drop that lands on an open deck leaves a ring that spreads and fades
  const sm = additive();
  const vLife = varyingProperty('float', 'vSplashLife');
  const vShow = varyingProperty('float', 'vSplashShow');
  sm.positionNode = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    const c = attribute('aCorner', 'vec2') as any;
    // Each splash lives a third of a second or so, then lands somewhere else.
    const t: any = U.time.mul(sd.z.mul(1.2).add(2.4)).add(sd.w.mul(7));
    const life: any = fract(t);
    const turn: any = floor(t);
    const jitter = fract(sin(vec2(turn.mul(12.9898).add(sd.x.mul(78.233)), turn.mul(39.346).add(sd.y.mul(11.135)))).mul(43758.5453));
    const area = float(SPLASH_AREA);
    const cam = eye.xz as any;
    const cell = cam.sub(fract(cam.div(area)).mul(area)).add(area.mul(0.5));
    let q: any = cell.add(fract(sd.xy.add(jitter)).sub(0.5).mul(area));
    q = q.add(select(q.sub(cam).x.greaterThan(area.mul(0.5)), vec2(area.negate(), 0), vec2(0)));
    q = q.add(select(q.sub(cam).x.lessThan(area.mul(-0.5)), vec2(area, 0), vec2(0)));
    q = q.add(select(q.sub(cam).y.greaterThan(area.mul(0.5)), vec2(0, area.negate()), vec2(0)));
    q = q.add(select(q.sub(cam).y.lessThan(area.mul(-0.5)), vec2(0, area), vec2(0)));
    const landing = surface(q);
    const y = landing.y.add(0.012);
    const at = vec3(q.x, y, q.y);
    const dist = length(eye.sub(at));
    const wet = landing.wet.and(eye.y.greaterThan(y));
    const shown = select(wet, smoothstep(sd.w, sd.w.add(0.05), U.rain), float(0));
    vLife.assign(life);
    vShow.assign(shown.mul(smoothstep(SPLASH_AREA * 0.5, SPLASH_AREA * 0.3, dist)));
    // The ring spreads from a couple of centimeters to a hand's width; no smaller than three pixels.
    const radius = max(life.mul(0.07).add(0.02), pixelAt(dist).mul(1.5)).mul(shown);
    return at.add(vec3(c.x.mul(radius), 0, c.y.mul(radius)));
  })();
  sm.colorNode = Fn(() => rainLight(U))();
  sm.opacityNode = Fn(() => {
    const c = attribute('aCorner', 'vec2') as any;
    const r = length(c);
    // The flash of the drop itself, then a faint ring that thins as it spreads (a bright one
    // read as bubbles on the boards).
    const ring = smoothstep(0.55, 0.8, r).mul(smoothstep(1, 0.88, r));
    const flash = smoothstep(0.5, 0, r).mul(smoothstep(0.3, 0, vLife));
    const fade = float(1).sub(vLife);
    return vShow.mul(ring.mul(fade).mul(fade).mul(0.5).add(flash)).mul(0.5);
  })();
  const splashes = new Mesh(
    // Wound to face up.
    quads(count, [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [1, -1],
    ]),
    sm,
  );
  splashes.frustumCulled = false;
  splashes.renderOrder = 19;
  splashes.name = 'rain-splashes';
  return splashes;
}

/**
 * How a puff of spray billows over its life, the same for every puff. Worked out once (32 KB),
 * because noise worked out at each pixel of 700 overlapping puffs was most of what they cost.
 */
function billows() {
  const size = 32, noise = new ImprovedNoise(), data = new Uint8Array(size ** 3);
  const at = (i: number, span: number) => ((i + 0.5) / size) * span;
  for (let z = 0, i = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    // The noise is always zero at whole numbers: this patch has none in its middle.
    data[i] = MathUtils.clamp(noise.noise(at(x, 3.4) + 5.6, at(y, 3.4) + 1.4, at(z, 3)) * 0.5 + 0.5, 0, 1) * 255;
  }
  const texture = new Data3DTexture(data, size, size, size);
  texture.format = RedFormat;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Spray kicked up from a deck: camera-facing quads flowing outward along the surface. `eye` is the
 * camera in the effect's own frame.
 */
export function rotorSpray({ time, center, strength, light }: ReturnType<typeof sprayUniforms>, eye: Node<'vec3'> = cameraLocal) {
  const g = quads(700, [[-1, -1], [1, -1], [1, 1], [-1, 1]]);
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.fog = true;
  m.lights = false;
  const noise = billows();
  m.addEventListener('dispose', () => noise.dispose());
  const life: any = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    return fract(time.mul(sd.w.mul(0.6).add(0.55)).add(sd.x));
  })();
  m.positionNode = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    const c = attribute('aCorner', 'vec2') as any;
    const t: any = life;
    const ang: any = sd.y.mul(Math.PI * 2).add(t.mul(0.5));
    const r: any = float(1.6).add(t.mul(t.mul(-6).add(17)));
    const hop: any = sin(t.mul(Math.PI)).mul(sd.z.mul(1.0).add(0.15));
    const base: any = (center as any).add(vec3(ang.cos().mul(r), hop.add(0.08), ang.sin().mul(r)));
    const size = t.mul(2.0).add(0.45);
    const toCam: any = normalize(eye.sub(base));
    const right = normalize(cross(vec3(0, 1, 0), toCam));
    const up = cross(toCam, right);
    return base.add(right.mul(c.x.mul(size))).add(up.mul(c.y.mul(size)));
  })();
  const c = attribute('aCorner', 'vec2') as any;
  const soft = smoothstep(1, 0.2, c.length());
  const n = texture3D(noise, vec3(c.mul(0.5).add(0.5), life)).r;
  // Fine mist: it scatters back only part of the light falling on it.
  m.colorNode = mix(color(0xb9c2c6), color(0xeef2f3), n).mul(light).mul(0.45);
  // Puffs fade out close to the camera, so none sweep through the cockpit as a hard-edged veil.
  const near = smoothstep(2.0, 4.5, positionLocal.sub(eye).length());
  // They thin out towards the deck, so none ends on it in a hard line.
  const lift = smoothstep(0, 0.6, positionLocal.y.sub(center.y));
  m.opacityNode = soft.mul(lift).mul(n.mul(0.6).add(0.4)).mul(life.oneMinus()).mul(smoothstep(0, 0.1, life)).mul(strength).mul(near).mul(0.2);
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 15;
  mesh.name = 'rotor-spray';
  return mesh;
}
