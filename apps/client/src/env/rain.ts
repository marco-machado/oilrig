import { AdditiveBlending, BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicNodeMaterial, Sphere, Vector3 } from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cross,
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
import { DIMS } from '@oilrig/shared';
import { U } from '../state.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

const BOX = new Vector3(34, 22, 34);
/** The drone's fuselage bounds in its body frame: centre and half-extents. */
const HULL = DIMS.DRONE.body;
const HULL_MID = new Vector3(0, (HULL.roof + HULL.belly) / 2, (HULL.nose + HULL.tail) / 2);
const HULL_HALF = new Vector3(HULL.halfWidth, (HULL.roof - HULL.belly) / 2, (HULL.tail - HULL.nose) / 2);

const P = DIMS.PAVILION;
const ROOF = { x0: P.x0 - P.overhang, x1: P.x1 + P.overhang, z0: P.z0 - P.overhang, z1: P.z1 + P.overhang, top: P.floor + P.height + P.roofThickness };
/**
 * What keeps the rain off, each a rectangle and the height of its top face: the pavilion's roof,
 * the main deck, the helideck and the elevator's head. A streak that starts under one is not
 * there, and one that starts above it ends on it. (Tested at its top end only, a streak used
 * to hang down through the roof into the room below.)
 */
const COVERS: Array<[number, number, number, number, number]> = [
  [ROOF.x0, ROOF.x1, ROOF.z0, ROOF.z1, ROOF.top],
  [DIMS.DECK.x0, DIMS.DECK.x1, DIMS.DECK.z0, DIMS.DECK.z1, DIMS.DECK.top],
  [DIMS.HELIPAD.x0, DIMS.HELIPAD.x1, DIMS.HELIPAD.z0, DIMS.HELIPAD.z1, DIMS.HELIPAD.top],
  [DIMS.ELEVATOR.x0, DIMS.ELEVATOR.x1, DIMS.ELEVATOR.z0, DIMS.ELEVATOR.z1, DIMS.ELEVATOR.head],
];
/** Half the width of a streak seen close (m). */
const STREAK = 0.004;
/** How far out the splashes on the deck are drawn (m). */
const SPLASH_AREA = 40;

const inRect = (x: any, z: any, x0: number, x1: number, z0: number, z1: number) => x.greaterThan(x0).and(x.lessThan(x1)).and(z.greaterThan(z0)).and(z.lessThan(z1));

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

/** What the rain shows of the light around it: the sky's (the fog's colour), lightning, and at night a little of the lamps'. */
const rainLight = () => vec3(U.fogColor).mul(0.95).add(vec3(1, 0.84, 0.62).mul(U.nightLights.mul(0.03))).add(vec3(0.6, 0.65, 0.75).mul(U.lightning.mul(40)));

/** The size of one pixel at `dist` metres (m). */
const pixelAt = (dist: any) => dist.mul(2).div((cameraProjectionMatrix as any).element(1).element(1).abs().mul(screenSize.y));

/**
 * Shader-only rain: streaks that wrap inside a box around the camera and stop at the roofs,
 * and the splashes they leave on the open decks.
 */
export function createRain(count: number) {
  const active = uniform(0);
  const box = vec3(BOX.x, BOX.y, BOX.z);
  const fall = float(9.5);
  const hullMid = vec3(HULL_MID.x, HULL_MID.y, HULL_MID.z);
  const hullHalf = vec3(HULL_HALF.x, HULL_HALF.y, HULL_HALF.z);
  // Inside the drone: a superellipsoid (exponent 4) round the fuselage's bounds, in its body
  // frame. It holds the whole shell, nose and tail tips included.
  const inDrone = (q: any) => {
    const b = U.droneCabin.mul(vec4(q, 1)).xyz.sub(hullMid).div(hullHalf);
    const b2 = b.mul(b);
    return b2.x.mul(b2.x).add(b2.y.mul(b2.y)).add(b2.z.mul(b2.z)).lessThan(1);
  };

  // ---- streaks
  const m = additive();
  const vFade = varyingProperty('float', 'vRainFade');
  m.positionNode = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    const c = attribute('aCorner', 'vec2') as any;
    const wind = vec3(U.windDir.x, 0, U.windDir.y).mul(U.windSpeed.mul(0.55));
    const vel = vec3(wind.x, fall.negate(), wind.z);
    const travel = vel.mul(U.time.mul(sd.w.mul(0.3).add(0.85)));
    const local = fract(sd.xyz.add(travel.div(box))).sub(0.5).mul(box);
    const base = cameraPosition.sub(fract(cameraPosition.div(box)).mul(box)).add(box.mul(0.5));
    let p: any = base.add(local);
    // Re-centre on the camera along each axis.
    p = p.add(select(p.sub(cameraPosition).x.greaterThan(box.x.mul(0.5)), vec3(box.x.negate(), 0, 0), vec3(0)));
    p = p.add(select(p.sub(cameraPosition).x.lessThan(box.x.mul(-0.5)), vec3(box.x, 0, 0), vec3(0)));
    p = p.add(select(p.sub(cameraPosition).z.greaterThan(box.z.mul(0.5)), vec3(0, 0, box.z.negate()), vec3(0)));
    p = p.add(select(p.sub(cameraPosition).z.lessThan(box.z.mul(-0.5)), vec3(0, 0, box.z), vec3(0)));
    p = p.add(select(p.sub(cameraPosition).y.greaterThan(box.y.mul(0.5)), vec3(0, box.y.negate(), 0), vec3(0)));
    p = p.add(select(p.sub(cameraPosition).y.lessThan(box.y.mul(-0.5)), vec3(0, box.y, 0), vec3(0)));
    // `p` is the streak's upper end; it reaches `len` further along its fall.
    const dir = normalize(vel);
    const drop = dir.y.negate();
    // How far it can fall before a cover (or the sea) stops it: negative under one.
    let room: any = p.y.div(drop);
    for (const [x0, x1, z0, z1, top] of COVERS) room = min(room, select(inRect(p.x, p.z, x0, x1, z0, z1), p.y.sub(top).div(drop), float(1e3)));
    const len = min(float(0.5).add(sd.w.mul(0.45)), room);
    // Not there: under a cover, or with either end inside the drone (none reaches in through the glass).
    const hidden = room.lessThan(0.04).or(inDrone(p)).or(inDrone(p.add(dir.mul(len))));
    const shown = select(hidden, float(0), active.mul(smoothstep(sd.w, sd.w.add(0.05), U.rain)));
    const toCam = cameraPosition.sub(p.add(dir.mul(len.mul(0.5))));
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
  m.colorNode = Fn(() => rainLight())();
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

  // ---- splashes: each drop that lands on an open deck leaves a ring that spreads and fades
  const sm = additive();
  const vLife = varyingProperty('float', 'vSplashLife');
  const vShow = varyingProperty('float', 'vSplashShow');
  const T = DIMS.TERRACE;
  const H = DIMS.HELIPAD;
  const D = DIMS.DECK;
  const S = DIMS.NORTH_STAIR.opening;
  sm.positionNode = Fn(() => {
    const sd = attribute('aSeed', 'vec4') as any;
    const c = attribute('aCorner', 'vec2') as any;
    // Each splash lives a third of a second or so, then lands somewhere else.
    const t: any = U.time.mul(sd.z.mul(1.2).add(2.4)).add(sd.w.mul(7));
    const life: any = fract(t);
    const turn: any = floor(t);
    const jitter = fract(sin(vec2(turn.mul(12.9898).add(sd.x.mul(78.233)), turn.mul(39.346).add(sd.y.mul(11.135)))).mul(43758.5453));
    const area = float(SPLASH_AREA);
    const cam = cameraPosition.xz as any;
    const cell = cam.sub(fract(cam.div(area)).mul(area)).add(area.mul(0.5));
    let q: any = cell.add(fract(sd.xy.add(jitter)).sub(0.5).mul(area));
    q = q.add(select(q.sub(cam).x.greaterThan(area.mul(0.5)), vec2(area.negate(), 0), vec2(0)));
    q = q.add(select(q.sub(cam).x.lessThan(area.mul(-0.5)), vec2(area, 0), vec2(0)));
    q = q.add(select(q.sub(cam).y.greaterThan(area.mul(0.5)), vec2(0, area.negate()), vec2(0)));
    q = q.add(select(q.sub(cam).y.lessThan(area.mul(-0.5)), vec2(0, area), vec2(0)));
    // The open decks, top down: the terrace's boards, the helideck, the rest of the main deck.
    // Not under the pavilion's roof, nor over the stairwell.
    const onTerrace = inRect(q.x, q.y, T.x0, T.x1, T.z0, T.z1);
    const onHelideck = inRect(q.x, q.y, H.x0, H.x1, H.z0, H.z1);
    const onDeck = inRect(q.x, q.y, D.x0, D.x1, D.z0, D.z1);
    const dry = inRect(q.x, q.y, ROOF.x0, ROOF.x1, ROOF.z0, ROOF.z1).or(inRect(q.x, q.y, S.x0, S.x1, S.z0, S.z1));
    const y = select(onTerrace, float(T.top), select(onHelideck, float(H.top), float(D.top))).add(0.012);
    const at = vec3(q.x, y, q.y);
    const dist = length(cameraPosition.sub(at));
    const wet = onTerrace.or(onHelideck).or(onDeck).and(dry.not()).and(cameraPosition.y.greaterThan(y));
    const shown = select(wet, active.mul(smoothstep(sd.w, sd.w.add(0.05), U.rain)), float(0));
    vLife.assign(life);
    vShow.assign(shown.mul(smoothstep(SPLASH_AREA * 0.5, SPLASH_AREA * 0.3, dist)));
    // The ring spreads from a couple of centimetres to a hand's width; no smaller than three pixels.
    const radius = max(life.mul(0.07).add(0.02), pixelAt(dist).mul(1.5)).mul(shown);
    return at.add(vec3(c.x.mul(radius), 0, c.y.mul(radius)));
  })();
  sm.colorNode = Fn(() => rainLight())();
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
    quads(Math.max(1, Math.round(count * 0.3)), [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [1, -1],
    ]),
    sm,
  );
  splashes.frustumCulled = false;
  splashes.renderOrder = 19;

  const group = new Group();
  group.name = 'rain';
  group.add(streaks, splashes);
  return {
    group,
    update() {
      active.value = U.rain.value > 0.02 ? 1 : 0;
      group.visible = active.value > 0;
    },
  };
}
