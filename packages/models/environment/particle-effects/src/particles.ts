import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Matrix4, Mesh, MeshBasicNodeMaterial, Sphere, Vector2, Vector3 } from 'three/webgpu';
import {
  Fn,
  If,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  color,
  cross,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  mx_noise_float,
  positionWorld,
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
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

export function uniforms() {
  return {
    time: uniform(0),
    fogColor: uniform(new Color()),
    rain: uniform(0),
    nightLights: uniform(0),
    lightning: uniform(0),
    windSpeed: uniform(0),
    windDir: uniform(new Vector2()),
    surfaceY: uniform(0),
    surfaceHalf: uniform(new Vector2()),
    roof: uniform(new Vector3()),
    roofHalf: uniform(new Vector2()),
    exclude: uniform(false),
    worldToVolume: uniform(new Matrix4()),
    halfExtents: uniform(new Vector3(1, 1, 1)),
    center: uniform(new Vector3()),
    strength: uniform(0),
    light: uniform(new Color()),
  };
}
type Uniforms = ReturnType<typeof uniforms>;

// Keep all surface bounds and positions in the model's local frame.
const cameraLocal = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
const underRoof = (xz: any, u: Uniforms) => {
  const d = xz.sub(u.roof.xz).abs();
  return d.x.lessThan(u.roofHalf.x).and(d.y.lessThan(u.roofHalf.y));
};
const BOX = new Vector3(34, 22, 34);
const STREAK = 0.004;
const SPLASH_AREA = 40;

/** Four corners per quad: `seed` is the same for all four, `corner` tells them apart. */
function quads(count: number, corners: number[][]) {
  const seed = new Float32Array(count * 4 * 4);
  const corner = new Float32Array(count * 4 * 2);
  const idx = new Uint32Array(count * 6);
  for (let i = 0; i < count; i++) {
    const s = [Math.random(), Math.random(), Math.random(), Math.random()];
    for (let k = 0; k < 4; k++) {
      seed.set(s, (i * 4 + k) * 4);
      corner.set(corners[k], (i * 4 + k) * 2);
    }
    const b = i * 4;
    idx.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(count * 4 * 3), 3));
  g.setAttribute('aSeed', new BufferAttribute(seed, 4));
  g.setAttribute('aCorner', new BufferAttribute(corner, 2));
  g.setIndex(new BufferAttribute(idx, 1));
  g.boundingSphere = new Sphere(new Vector3(), 1e6);
  return g;
}

function additive() {
  const m = new MeshBasicNodeMaterial();
  m.transparent = true;
  m.depthWrite = false;
  m.blending = AdditiveBlending;
  m.fog = false;
  return m;
}

/** What the rain shows of the light around it: the sky's (the fog's color), lightning, and at night a little of the lamps'. */
const rainLight = (U: Uniforms) => U.fogColor.mul(0.95).add(vec3(1, 0.84, 0.62).mul(U.nightLights.mul(0.03))).add(vec3(0.6, 0.65, 0.75).mul(U.lightning.mul(40)));

/** The size of one pixel at `dist` meters (m). */
const pixelAt = (dist: any) => dist.mul(2).div((cameraProjectionMatrix as any).element(1).element(1).abs().mul(screenSize.y));

/** Streaks wrap around the camera and end where they meet a roof or the ground. */
export function rainStreaks(U: Uniforms, count: number) {
  const box = vec3(BOX.x, BOX.y, BOX.z);
  const fall = float(9.5);
  // A fourth-power superellipsoid encloses a cabin without requiring its mesh.
  const inside = (q: any) => {
    const local = U.worldToVolume.mul(modelWorldMatrix.mul(vec4(q, 1))).xyz.div(U.halfExtents);
    const squared = local.mul(local);
    return squared.dot(squared).lessThan(1);
  };
  const m = additive();
  const vFade = varyingProperty('float', 'vRainFade');
  m.positionNode = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    const c = attribute('aCorner', 'vec2') as any;
    const wind = vec3(U.windDir.x, 0, U.windDir.y).mul(U.windSpeed.mul(0.55));
    const vel = vec3(wind.x, fall.negate(), wind.z);
    const travel = vel.mul(U.time.mul(sd.w.mul(0.3).add(0.85)));
    const local = fract(sd.xyz.add(travel.div(box))).sub(0.5).mul(box);
    const base = cameraLocal.sub(fract(cameraLocal.div(box)).mul(box)).add(box.mul(0.5));
    let p: any = base.add(local);
    // Re-center on the camera along each axis.
    p = p.add(select(p.sub(cameraLocal).x.greaterThan(box.x.mul(0.5)), vec3(box.x.negate(), 0, 0), vec3(0)));
    p = p.add(select(p.sub(cameraLocal).x.lessThan(box.x.mul(-0.5)), vec3(box.x, 0, 0), vec3(0)));
    p = p.add(select(p.sub(cameraLocal).z.greaterThan(box.z.mul(0.5)), vec3(0, 0, box.z.negate()), vec3(0)));
    p = p.add(select(p.sub(cameraLocal).z.lessThan(box.z.mul(-0.5)), vec3(0, 0, box.z), vec3(0)));
    p = p.add(select(p.sub(cameraLocal).y.greaterThan(box.y.mul(0.5)), vec3(0, box.y.negate(), 0), vec3(0)));
    p = p.add(select(p.sub(cameraLocal).y.lessThan(box.y.mul(-0.5)), vec3(0, box.y, 0), vec3(0)));
    // `p` is the streak's upper end; it reaches `len` further along its fall.
    const dir = normalize(vel);
    const drop = dir.y.negate();
    const baseY = select(underRoof(p.xz, U), max(U.surfaceY, U.roof.y), U.surfaceY);
    const room = p.y.sub(baseY).div(drop);
    const len = min(float(0.5).add(sd.w.mul(0.45)), room);
    const hidden = room.lessThan(0.04).toVar();
    If(U.exclude, () => {
      hidden.assign(hidden.or(inside(p)).or(inside(p.add(dir.mul(len)))));
    });
    const shown = select(hidden, float(0), smoothstep(sd.w, sd.w.add(0.05), U.rain));
    const toCam = cameraLocal.sub(p.add(dir.mul(len.mul(0.5))));
    const dist = length(toCam);
    // Never thinner than the pixels it is drawn on: further off a streak keeps a pixel and a
    // half of width and gives up brightness instead, so the far rain is a soft veil of fine
    // lines, not specks that come and go between the pixels.
    const half = max(float(STREAK), pixelAt(dist).mul(0.75));
    // Faint right at the lens, and fading out towards the box's sides so its edge never shows.
    const reach = max(toCam.x.abs(), toCam.z.abs());
    vFade.assign(shown.mul(float(STREAK).div(half)).mul(smoothstep(0.25, 1.6, dist)).mul(smoothstep(BOX.x * 0.5, BOX.x * 0.36, reach)));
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

export function rainSplashes(U: Uniforms, count: number) {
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
    const cam = cameraLocal.xz as any;
    const cell = cam.sub(fract(cam.div(area)).mul(area)).add(area.mul(0.5));
    let q: any = cell.add(fract(sd.xy.add(jitter)).sub(0.5).mul(area));
    q = q.add(select(q.sub(cam).x.greaterThan(area.mul(0.5)), vec2(area.negate(), 0), vec2(0)));
    q = q.add(select(q.sub(cam).x.lessThan(area.mul(-0.5)), vec2(area, 0), vec2(0)));
    q = q.add(select(q.sub(cam).y.greaterThan(area.mul(0.5)), vec2(0, area.negate()), vec2(0)));
    q = q.add(select(q.sub(cam).y.lessThan(area.mul(-0.5)), vec2(0, area), vec2(0)));
    const y = U.surfaceY.add(0.012);
    const at = vec3(q.x, y, q.y);
    const dist = length(cameraLocal.sub(at));
    const onSurface = q.x.abs().lessThan(U.surfaceHalf.x).and(q.y.abs().lessThan(U.surfaceHalf.y));
    const covered = underRoof(q, U).and(U.roof.y.greaterThan(y));
    const wet = onSurface.and(covered.not()).and(cameraLocal.y.greaterThan(y));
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

export function rotorSpray(U: Uniforms) {
  const { center, strength, light } = U;
  const g = quads(700, [[-1, -1], [1, -1], [1, 1], [-1, 1]]);
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.fog = true;
  const life: any = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    return fract(U.time.mul(sd.w.mul(0.6).add(0.55)).add(sd.x));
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
    const toCam = normalize(cameraLocal.sub(base));
    const right = normalize(cross(vec3(0, 1, 0), toCam));
    const up = cross(toCam, right);
    return base.add(right.mul(c.x.mul(size))).add(up.mul(c.y.mul(size)));
  })();
  const c = attribute('aCorner', 'vec2') as any;
  const soft = smoothstep(1, 0.2, c.length());
  const n = mx_noise_float(vec3(c.mul(1.7), life.mul(3))).mul(0.5).add(0.5);
  // Fine mist: it scatters back only part of the light falling on it.
  m.colorNode = mix(color(0xb9c2c6), color(0xeef2f3), n).mul(light).mul(0.45);
  // Puffs fade out close to the camera, so none sweep through the cockpit as a hard-edged veil.
  const near = smoothstep(2.0, 4.5, positionWorld.sub(cameraPosition).length());
  m.opacityNode = soft.mul(n.mul(0.6).add(0.4)).mul(life.oneMinus()).mul(smoothstep(0, 0.1, life)).mul(strength).mul(near).mul(0.2);
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 15;
  mesh.name = 'rotor-spray';
  return mesh;
}
