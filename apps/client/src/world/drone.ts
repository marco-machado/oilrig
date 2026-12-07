import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Mesh, MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial, PointLight, Sphere, SRGBColorSpace, Vector3,
} from 'three/webgpu';
import {
  Fn, attribute, cameraPosition, color, cross, float, fract, mix, mx_noise_float, normalize, positionWorld, sin,
  smoothstep, texture, uniform, vec3,
} from 'three/tsl';
import {
  type AutopilotStage,
  DIMS,
  DroneAutopilot,
  DroneFlight,
  type DronePose,
  type DronePoseMsg,
  type DroneState,
  PLAYER,
  type Vec3,
  altitudeOf,
  droneClearPath,
  dronePose,
  exitSpots,
  lerpAngle,
  padOccupied,
} from '@oilrig/shared';
import { INDOORS, type LoopVoice, SPEED_OF_SOUND, type SoundEngine, setTarget } from '../env/audio.ts';
import { type Game, LOCAL_ID } from '../game/game.ts';
import type { Controls } from '../player/controls.ts';
import type { AimedLight } from '../render/stableClusteredLighting.ts';
import { U } from '../state.ts';
import { el, keys, reveal, setText } from '../ui/components/index.ts';
import { LAMPS, createManta, displayAspect } from './manta/index.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

// The platform's passenger drone, as the game shows and flies it. The aircraft is the Manta, a
// two-seat electric multicopter built in world/manta (airframe, cabin, finishes) to the
// dimensions in DIMS.DRONE. `Drone` here places it at a DronePose, turns its rotors, draws the
// pilot's flight display, runs its lamps and owns the rotor wash: uniforms the ocean reads
// (flattening under it) and a spray of particles over whatever deck it hovers above.
//
// The rest of the drone's client side is in this file too: the poses a pilot streams, this
// player's seat (boarding, flying, climbing out), its sound and the flight overlay. What others
// share stays with them: the schedule, flight model and autopilot (shared sim/drone.ts), the
// dimensions (DIMS.DRONE), the view from behind (game/chaseCamera.ts), the sea and the rain
// that make way for it.

const D = DIMS.DRONE;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ================================================================ instruments

export const MONO = '"JetBrains Mono Variable", ui-monospace, Menlo, monospace';

/** The annunciation shared by the cockpit glass and the flight HUD. */
export function flightMode(pose: DronePose, grounded: boolean, spooling: boolean, autopilot: boolean) {
  if (autopilot) return 'AUTO';
  if (spooling) return 'SPOOL';
  if (grounded) return 'PARKED';
  const cruising = Math.hypot(pose.velocity[0], pose.velocity[2]) > 3;
  const climb = pose.velocity[1];
  if (Math.abs(climb) > (cruising ? 1.2 : 0.8)) return climb > 0 ? 'CLIMB' : 'DESCENT';
  return cruising ? 'CRUISE' : 'HOVER';
}

export type FlightMode = ReturnType<typeof flightMode>;

/** An attitude indicator: a round window on the horizon, with the aircraft's wings across it. */
export function attitude(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, pitch: number, roll: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(roll);
  ctx.translate(0, pitch * radius * 1.8);
  const sky = ctx.createLinearGradient(0, -radius, 0, 0);
  sky.addColorStop(0, '#3581a0');
  sky.addColorStop(1, '#81c8dd');
  ctx.fillStyle = sky;
  ctx.fillRect(-3 * radius, -4 * radius, 6 * radius, 4 * radius);
  ctx.fillStyle = '#615347';
  ctx.fillRect(-3 * radius, 0, 6 * radius, 4 * radius);
  ctx.fillStyle = '#e4ece5';
  ctx.fillRect(-2 * radius, -1, 4 * radius, 2);
  for (const tick of [-2, -1, 1, 2]) {
    const width = Math.abs(tick) === 2 ? 26 : 13;
    ctx.fillRect(-width / 2, tick * 15, width, 1.7);
  }
  ctx.restore();
  ctx.strokeStyle = '#d4b461';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - 32, cy);
  ctx.lineTo(cx - 10, cy);
  ctx.lineTo(cx, cy + 6);
  ctx.lineTo(cx + 10, cy);
  ctx.lineTo(cx + 32, cy);
  ctx.stroke();
}

/**
 * The pilot's flight display: a canvas drawn from the pose, shown through `material`. Laid out
 * for a glass three times as wide as it is high (the Manta's), on a 768 x 256 grid: the
 * attitude on the left, then two rows of three, the mode over the rotors' speed and five
 * readings. `bar` is where the rotors' speed is drawn, for whoever reads the canvas.
 */
export function flightDisplay(faceAspect: number) {
  const W = 768, H = 256;
  const canvas = document.createElement('canvas');
  canvas.height = H;
  canvas.width = Math.round(H * faceAspect);
  const ctx = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const material = new MeshPhysicalNodeMaterial({
    name: 'Flight display glass', color: 0x05080a, roughness: 0.42, metalness: 0.015, specularIntensity: 0.24,
    clearcoat: 0.06, clearcoatRoughness: 0.40, side: DoubleSide,
  });
  material.emissiveNode = texture(map).rgb.mul(float(0.92).div(U.exposure.clamp(0.07, 3)));
  let previous = '';
  let nextSample = 0;
  // A late font load only dirties the panel once. A parked aircraft never uploads it every frame.
  void document.fonts.ready.then(() => { previous = ''; });

  const labels = ['ALT', 'AGL', 'SPD', 'V/S', 'HDG'];
  const units = ['m', 'm', 'km/h', 'm/s', '°'];
  /** Where each reading goes: the mode has the first cell of the grid, the readings the other five. */
  const cell = (i: number) => ({ x: 214 + ((i + 1) % 3) * 168, y: i < 2 ? 30 : 136 });
  const bar = { x: cell(-1).x, y: cell(-1).y + 50, width: 84, height: 7 };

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
    ctx.setTransform(canvas.width / W, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    attitude(ctx, 122, 128, 66, pitch, roll);
    ctx.textBaseline = 'alphabetic';
    // The mode, and the rotors' speed under it.
    const first = cell(-1);
    ctx.fillStyle = '#e0ebe8';
    ctx.font = '500 27px ' + MONO;
    ctx.letterSpacing = '3px';
    ctx.fillText(state, first.x, first.y + 28);
    ctx.letterSpacing = '0px';
    ctx.fillStyle = '#435458';
    ctx.fillRect(bar.x, bar.y, bar.width, bar.height);
    ctx.fillStyle = '#84e5ed';
    ctx.fillRect(bar.x, bar.y, 8 + (bar.width - 8) * Math.min(1, rotor / 100), bar.height);
    ctx.fillStyle = '#b4c9cd';
    ctx.font = '500 19px ' + MONO;
    ctx.fillText('RPM', first.x + 94, first.y + 61);
    ctx.fillStyle = '#33464c';
    ctx.fillRect(first.x - 14, 125, 3 * 168 - 8, 2);
    for (let i = 0; i < labels.length; i++) {
      const { x, y } = cell(i);
      if ((i + 1) % 3) ctx.fillRect(x - 14, y + 4, 2, 80);
    }
    for (let i = 0; i < labels.length; i++) {
      const { x, y } = cell(i);
      ctx.fillStyle = '#7de3ed';
      ctx.font = '500 24px ' + MONO;
      ctx.letterSpacing = '3px';
      ctx.fillText(labels[i], x, y + 24);
      ctx.letterSpacing = '0px';
      ctx.fillStyle = '#f2f3e9';
      ctx.font = '400 46px ' + MONO;
      ctx.fillText(values[i], x - 2, y + 76);
      const width = ctx.measureText(values[i]).width;
      ctx.fillStyle = '#c5d2d2';
      ctx.font = '400 20px ' + MONO;
      ctx.fillText(units[i], x + 3 + width, i === 4 ? y + 52 : y + 75);
    }
    map.needsUpdate = true;
  }
  return { material, update, bar };
}

/** Spray kicked up from a deck: camera-facing quads flowing outward along the surface. */
function deckSpray(count: number) {
  const seeds = new Float32Array(count * 4 * 4);
  const corners = new Float32Array(count * 4 * 2);
  const idx = new Uint32Array(count * 6);
  const cs = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (let i = 0; i < count; i++) {
    const s = [Math.random(), Math.random(), Math.random(), Math.random()];
    for (let k = 0; k < 4; k++) {
      seeds.set(s, (i * 4 + k) * 4);
      corners.set(cs[k], (i * 4 + k) * 2);
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(count * 4 * 3), 3));
  g.setAttribute('aSeed', new BufferAttribute(seeds, 4));
  g.setAttribute('aCorner', new BufferAttribute(corners, 2));
  g.setIndex(new BufferAttribute(idx, 1));
  g.boundingSphere = new Sphere(new Vector3(), 1e5);

  const center = uniform(new Vector3(D.pad[0], D.pad[1], D.pad[2]));
  const strength = uniform(0);
  /** Light on the spray: sky, sun and the lamps around it (unlit, it would glow white at night). */
  const light = uniform(new Color(1, 1, 1));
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
    const toCam = normalize(cameraPosition.sub(base));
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
  mesh.name = 'rotor-wash';
  return { mesh, center, strength, light };
}

// ---------------------------------------------------------------- sway

/**
 * The small movements of a hovering machine: a slow bob and a slight wander in pitch and roll,
 * calmer at speed and gone once the skids touch. Cosmetic: every browser adds its own from
 * the clock, and the seats (and so the cameras in them) follow it.
 */
export function swayPose<T extends DronePose & { grounded?: boolean }>(pose: T, t: number): T {
  if (!pose.visible || pose.grounded || pose.rotor < 0.5) return pose;
  const speed = Math.hypot(pose.velocity[0], pose.velocity[2]);
  const k = (0.45 + 0.55 * Math.max(0, 1 - speed / 12)) * Math.max(0, Math.min(1, pose.altitude / 4));
  if (k <= 0) return pose;
  const dy = (Math.sin(t * 1.9) * 0.035 + Math.sin(t * 3.1 + 1.3) * 0.02) * k;
  return {
    ...pose,
    position: [pose.position[0], pose.position[1] + dy, pose.position[2]],
    pitch: pose.pitch + Math.sin(t * 1.5 + 2) * 0.007 * k,
    roll: pose.roll + Math.sin(t * 1.15) * 0.01 * k,
  };
}

// ---------------------------------------------------------------- the drone

/** Which way the headlamps throw their light, in the body frame: ahead and down, onto what it lands on. */
const HEAD_AIM = new Vector3(0, -0.45, -0.89).normalize();

export class Drone {
  readonly spray = deckSpray(700);
  private readonly display = flightDisplay(displayAspect);
  /** The aircraft itself: `canopy`, `cabin`, `rotor` and `displayFits` are what others ask it for. */
  readonly manta = createManta(this.display.material);
  /** What the scene holds: the aircraft with its lamps, placed at the pose. */
  readonly group = this.manta.group;
  // Three lamps, all clustered point lights that only ever change intensity (CLAUDE.md,
  // "Rendering rules"): the headlamps' beam, aimed; the tail lamp's red spill; the cabin's glow.
  private readonly headLight = new PointLight(0xddefff, 0, 40, 2);
  private readonly tailLight = new PointLight(0xff0501, 0, 6, 2);
  private readonly cabinLight = new PointLight(0xbfe6ff, 0, 4, 2);
  private time = 0;
  /** Lamplight around the spray (lampLightAt), set by the caller each frame. */
  sprayLamplight = 0;
  /** Latest pose, for audio and debugging. */
  pose: DronePose | null = null;

  constructor() {
    // One beam for the pair of headlamps, from between them and a little ahead of the nose, so
    // it lights what is in front and below and not the nose itself.
    const [left, right] = LAMPS.head;
    this.headLight.position.copy(left).lerp(right, 0.5).setZ(D.body.nose - 0.12);
    Object.assign(this.headLight.userData, { aim: HEAD_AIM.clone(), cone: 0.5 } satisfies AimedLight);
    this.headLight.name = 'Headlamp beam';
    this.tailLight.position.copy(LAMPS.tail);
    this.tailLight.name = 'Tail light spill';
    this.cabinLight.position.set(0, D.body.roof - 0.35, D.seats[0][2] + 0.15);
    this.cabinLight.name = 'Cabin light';
    this.group.add(this.headLight, this.tailLight, this.cabinLight);
    this.group.visible = false;
  }

  /**
   * Places the drone. `ground` is the height of whatever solid surface lies under it (null
   * over open water); `occupied` lights the cabin and the instruments.
   */
  update(pose: DronePose, dt: number, ground: number | null, occupied: boolean, mode?: FlightMode) {
    this.pose = pose;
    this.time += dt;
    this.group.visible = pose.visible;
    if (!pose.visible) {
      U.washSea.value = 0;
      U.droneCabin.value.makeTranslation(0, -1e5, 0);
      this.spray.strength.value = 0;
      this.spray.mesh.visible = false;
      this.headLight.intensity = 0;
      this.tailLight.intensity = 0;
      this.cabinLight.intensity = 0;
      return;
    }
    const [x, y, z] = pose.position;
    this.group.position.set(x, y, z);
    this.group.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
    this.group.updateMatrixWorld();
    (this.headLight.userData as AimedLight).aim!.copy(HEAD_AIM).transformDirection(this.group.matrixWorld);
    U.droneCabin.value.copy(this.group.matrixWorld).invert();

    const rpm = Math.max(0, pose.rotor);
    this.manta.rotor.update(dt, rpm);
    if (this.manta.cabin.visible) this.display.update(pose, ground, occupied, mode);
    // Dim: night exposure runs up to 6×, and anything brighter washes the cabin out.
    this.cabinLight.intensity = occupied ? 0.3 : 0;

    // While the motors run the tail lamp is the beacon (a double blink) and the headlamps the
    // strobe (a flash a second); near the ground at night the headlamps are the landing light.
    const running = rpm > 0.05;
    const night = U.nightLights.value;
    const flash = running && this.time % 1.0 < 0.07 ? 1 : 0;
    const bc = (this.time + 0.4) % 1.3;
    const blink = running && (bc < 0.07 || (bc > 0.2 && bc < 0.27)) ? 1 : 0;
    const height = ground === null ? y : y - ground;
    const low = height < 60 && rpm > 0.5 && height > 0.4;
    this.manta.lamps.head.value = 1 + 2.5 * flash + (low ? 0.8 * night : 0);
    this.manta.lamps.tail.value = 1 + 5 * blink;
    this.headLight.intensity = flash * (2 + 25 * night) + (low ? 30 * night : 0);
    // The tail lamp's own glow follows the exposure (as its lens does), so its pool on the hull
    // and the deck looks the same by day and by night; the beacon flashes over it.
    this.tailLight.intensity = (0.08 + 0.79 * night) / Math.min(4, Math.max(0.07, U.exposure.value)) + blink * (0.6 + 5 * night);

    // Rotor wash: spray on a deck below, flattening on the sea.
    // Idling on the pad moves no air worth seeing; the spray builds towards lift-off.
    const thrust = clamp01((rpm - 0.45) / 0.4);
    const deck = ground !== null && ground > 0.5 ? thrust * thrust * clamp01(1 - height / 12) : 0;
    this.spray.center.value.set(x, ground ?? 0, z);
    this.spray.strength.value = deck;
    // At no strength it is 700 blended quads shaded to nothing, most of the time: the drone is parked.
    this.spray.mesh.visible = deck > 0;
    const lamps = this.sprayLamplight / Math.PI;
    this.spray.light.value.copy(U.ambient.value).addScalar(lamps);
    U.washCenter.value.set(x, z);
    U.washSea.value = ground === null || ground < 0.5 ? rpm * rpm * clamp01((26 - y) / 20) : 0;
  }
}

// ================================================================ poses from the pilot

interface Sample {
  t: number;
  pose: DronePoseMsg;
}

/** Interpolates the drone poses a pilot streams through the server, like other people's avatars. */
export class DronePoses {
  private readonly samples: Sample[] = [];

  push(t: number, pose: DronePoseMsg) {
    const last = this.samples[this.samples.length - 1];
    if (last && t <= last.t) return;
    this.samples.push({ t, pose });
    if (this.samples.length > 40) this.samples.shift();
  }

  clear() {
    this.samples.length = 0;
  }

  get latest(): DronePoseMsg | null {
    return this.samples[this.samples.length - 1]?.pose ?? null;
  }

  sample(t: number): (DronePose & { grounded: boolean }) | null {
    const s = this.samples;
    if (s.length === 0) return null;
    let a = s[0];
    let b = s[0];
    if (t >= s[s.length - 1].t) a = b = s[s.length - 1];
    else if (t > s[0].t) {
      for (let i = 1; i < s.length; i++) {
        if (s[i].t >= t) {
          a = s[i - 1];
          b = s[i];
          break;
        }
      }
    }
    const u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
    const lerp = (x: number, y: number) => x + (y - x) * u;
    const p: Vec3 = [lerp(a.pose.p[0], b.pose.p[0]), lerp(a.pose.p[1], b.pose.p[1]), lerp(a.pose.p[2], b.pose.p[2])];
    return {
      visible: true,
      position: p,
      velocity: [...b.pose.v] as Vec3,
      yaw: lerpAngle(a.pose.yaw, b.pose.yaw, u),
      pitch: lerp(a.pose.pitch, b.pose.pitch),
      roll: lerp(a.pose.roll, b.pose.roll),
      rotor: lerp(a.pose.rotor, b.pose.rotor),
      altitude: altitudeOf(p),
      grounded: b.pose.grounded,
    };
  }
}

// ================================================================ this player's seat

const PILOT_DT = 1 / 120;
/** As far up or down as the view goes (rad), as in `Controls`. */
const VIEW_PITCH = Math.PI / 2 - 0.01;
const SEAT_NAMES = ['pilot', 'passenger'];
const DRONE_NEWS: Partial<Record<DroneState['phase'], string>> = {
  approach: 'The drone is on its way back.',
  hold: 'The drone is holding off: please clear the helipad.',
  depart: 'The drone is lifting off.',
  return: 'The drone is flying itself back to the helipad.',
};

/** The drone as this browser shows it. */
export type ShownDrone = DronePose & { grounded: boolean };

/** The drone as far as this browser's player is concerned: boarding, flying, climbing out. */
export class DroneSeat {
  private readonly g: Game;
  /** The flight model, while this player is the pilot. */
  flight: DroneFlight | null = null;
  /** Flying home on its own, with the pilot looking around freely (relative to the drone). */
  autopilot: DroneAutopilot | null = null;
  private pilotAcc = 0;
  /**
   * Looking around from the pilot's seat (right mouse button held): the heading the drone
   * keeps meanwhile, and the pitch the view returns to when the button is let go.
   */
  private held: { yaw: number; pitch: number } | null = null;
  /**
   * How far the view still is from where the pilot steers, after they let the look-around
   * button go: it swings back by itself, and the stick and the mouse steer again meanwhile.
   */
  private readonly back = { yaw: 0, pitch: 0 };
  /** The seat this player sits in. */
  mine: number | null = null;
  /** The drone as the last frame drew it. */
  last: ShownDrone | null = null;
  /** Flight readings for chase view and seats with a restricted view of the panel. */
  readonly overlay = new FlightOverlay();

  constructor(g: Game) {
    this.g = g;
  }

  /** Takes over the drone's state and crew (from the server or the local schedule), with the news for the chat. */
  set(next: DroneState, nextCrew: Array<string | null>, announce: boolean) {
    const g = this.g;
    if (announce && next.phase !== g.droneState.phase) {
      if (next.phase === 'landed' && g.droneState.phase === 'descend') g.ui.addChat({ system: 'The drone has landed on the helipad.' });
      else if (next.phase === 'piloted') g.ui.addChat({ system: `${g.nameOf(nextCrew[0]) === 'you' ? 'You are' : `${g.nameOf(nextCrew[0])} is`} flying the drone.` });
      else if (DRONE_NEWS[next.phase]) g.ui.addChat({ system: DRONE_NEWS[next.phase]! });
    }
    if (next.phase !== 'piloted') g.dronePoses.clear();
    g.droneState = next;
    g.crew = nextCrew;
    this.sync();
  }

  /** The drone as this browser should show it right now. */
  current(now: number, renderT: number): ShownDrone {
    const g = this.g;
    const { dbg } = g.stage;
    if (this.flight) return { ...this.flight.pose, grounded: this.flight.grounded };
    if (g.droneState.phase === 'piloted') {
      const live = g.dronePoses.sample(renderT);
      if (live) return live;
    }
    const t = dbg.drone ? g.droneState.t0 + (dbg.droneT ?? 0) * 1000 + g.simTime * 1000 : now;
    return { ...dronePose(g.droneState, t), grounded: g.droneState.phase === 'landed' || g.droneState.phase === 'piloted' };
  }

  /** Sits the player down or stands them up when the crew list says their seat changed. */
  private sync() {
    const g = this.g;
    const { controls, sw } = g.stage;
    const seat = g.crew.indexOf(g.selfId);
    const next = seat < 0 ? null : seat;
    if (next === this.mine) return;
    const pose = this.last;
    if (next !== null) {
      // Sit down: the pilot looks where the drone points; passengers look relative to it.
      g.player.seated = true;
      if (next === 0) {
        this.flight = new DroneFlight(sw, g.droneState.from, g.droneState.padYaw);
        this.pilotAcc = 0;
        controls.yaw = g.droneState.padYaw;
      } else {
        controls.yaw = 0;
      }
      controls.pitch = D.boardingPitch;
      g.ui.addChat({ system: next === 0 ? 'You take the pilot’s seat. Space to lift off.' : `You take the ${SEAT_NAMES[next]} seat.` });
    } else {
      // Stood up (climbed out, or the server let us go): look the way we were looking.
      if (this.mine !== null && (this.mine > 0 || this.autopilot) && pose) controls.yaw += pose.yaw;
      this.autopilot = null;
      this.endLook();
      g.player.seated = false;
      this.flight?.dispose();
      this.flight = null;
    }
    this.mine = next;
  }

  board() {
    const g = this.g;
    if (g.online) {
      g.net.send({ type: 'board' });
      return;
    }
    const seat = g.localCrew.board(LOCAL_ID, { pilot: true });
    if (seat === 0) g.localDrone.takeControl(Date.now());
    this.set(g.localDrone.state, [...g.localCrew.seats], false);
  }

  /** A free spot beside the drone with a floor under it, for climbing out. */
  private exitSpot(pose: DronePose): Vec3 | null {
    const g = this.g;
    const { sw } = g.stage;
    const capsule = new sw.R.Capsule((PLAYER.height - 2 * PLAYER.radius) / 2, PLAYER.radius);
    for (const [wx, , wz] of exitSpots(pose, this.mine ?? 0)) {
      const ground = g.ground([wx, pose.position[1] + 1.6, wz], 3.5);
      if (ground === null || Math.abs(ground - pose.position[1]) > 1.5) continue;
      const center = { x: wx, y: ground + PLAYER.height / 2 + 0.06, z: wz };
      const blocked = sw.world.intersectionWithShape(center, { x: 0, y: 0, z: 0, w: 1 }, capsule, undefined, undefined, undefined, undefined, (col) => {
        const i = sw.info.get(col.handle);
        return !!i && i.kind !== 'drone';
      });
      if (!blocked) return [wx, ground, wz];
    }
    return null;
  }

  climbOut(pose: ShownDrone) {
    const g = this.g;
    const { controls } = g.stage;
    if (!pose.grounded) return;
    const spot = this.exitSpot(pose);
    if (!spot) {
      g.ui.addChat({ system: 'No room to climb out here.' });
      return;
    }
    const wasPilot = this.mine === 0;
    const yawNow = this.viewYaw(pose);
    if (g.online) g.net.send({ type: 'unboard', p: spot });
    // Leave locally straight away; the server agrees or corrects.
    const seats = g.crew.map((id) => (id === g.selfId ? null : id));
    if (!g.online) {
      g.localCrew.leave(LOCAL_ID);
      if (wasPilot) g.localDrone.release(Date.now(), pose.position, pose.yaw, true);
    }
    const next = g.online ? { ...g.droneState, ...(wasPilot ? { phase: 'landed' as const, from: pose.position, padYaw: pose.yaw, fromYaw: pose.yaw } : {}) } : g.localDrone.state;
    this.set(next, seats, false);
    controls.yaw = yawNow;
    g.player.teleport(spot);
  }

  /** Where the seated player looks: the pilot steers with the view, everyone else looks around the cabin. */
  viewYaw(pose: DronePose) {
    const { controls } = this.g.stage;
    return this.mine === 0 && !this.autopilot ? controls.yaw + this.back.yaw : pose.yaw + controls.yaw;
  }

  /** How far up or down the seated player looks. */
  viewPitch() {
    return Math.max(-VIEW_PITCH, Math.min(VIEW_PITCH, this.g.stage.controls.pitch + this.back.pitch));
  }

  private endLook() {
    this.held = null;
    this.back.yaw = 0;
    this.back.pitch = 0;
  }

  /** H in the pilot's seat: fly home and land on the helipad, or hand the controls back. */
  private toggleAutopilot() {
    const g = this.g;
    const { controls, sw } = g.stage;
    if (!this.flight) return;
    if (this.autopilot) {
      this.stopAutopilot('Autopilot off: you have the controls.');
      return;
    }
    const p = this.flight.pose;
    if (this.flight.grounded && Math.hypot(p.position[0] - D.pad[0], p.position[2] - D.pad[2]) < 2.5) {
      g.ui.addChat({ system: 'You are already on the helipad.' });
      return;
    }
    this.autopilot = new DroneAutopilot(p.position, (a, b) => droneClearPath(sw, a, b));
    // The view stops steering: keep looking the same way, now relative to the drone.
    controls.yaw += this.back.yaw - this.flight.yaw;
    controls.pitch = this.viewPitch();
    this.endLook();
    g.ui.addChat({ system: 'Autopilot on: flying home to the helipad.' });
  }

  private stopAutopilot(message: string | null) {
    if (!this.autopilot || !this.flight) return;
    this.autopilot = null;
    this.g.stage.controls.yaw += this.flight.yaw;
    if (message) this.g.ui.addChat({ system: message });
  }

  /**
   * The heading the stick flies by: where the pilot looks. While they hold the look-around
   * button the drone keeps the heading it had, and the view is free. Let go, and the view
   * steers again at once, from that heading: what is left of the look aside swings back by
   * itself, so turning meanwhile turns the drone and not only the view.
   */
  private steer(looking: boolean, dt: number) {
    const { controls } = this.g.stage;
    const back = this.back;
    if (looking) {
      // Looking again before the view was back: go on from where it is.
      controls.yaw += back.yaw;
      controls.pitch = this.viewPitch();
      back.yaw = 0;
      back.pitch = 0;
      this.held ??= { yaw: controls.yaw, pitch: controls.pitch };
      return this.held.yaw;
    }
    if (this.held) {
      let dy = (controls.yaw - this.held.yaw) % (Math.PI * 2);
      if (dy > Math.PI) dy -= Math.PI * 2;
      if (dy < -Math.PI) dy += Math.PI * 2;
      back.yaw = dy;
      back.pitch = controls.pitch - this.held.pitch;
      controls.yaw = this.held.yaw;
      controls.pitch = this.held.pitch;
      this.held = null;
    }
    const k = Math.abs(back.yaw) + Math.abs(back.pitch) < 0.004 ? 1 : Math.min(1, dt * 9);
    back.yaw -= back.yaw * k;
    back.pitch -= back.pitch * k;
    return controls.yaw;
  }

  /** One frame in the pilot's seat: the stick or the autopilot flies the drone, in fixed steps. */
  pilot(dt: number, input: ReturnType<Controls['sampleFlight']>) {
    const g = this.g;
    const flight = this.flight;
    if (!flight) return;
    if (input.home) this.toggleAutopilot();
    else if (this.autopilot && Math.abs(input.forward) + Math.abs(input.right) + Math.abs(input.up) > 0.05) this.stopAutopilot('You have the controls.');
    const stick = this.autopilot ? input : { ...input, yaw: this.steer(input.look, dt) };
    // It waits above the pad while anyone (not aboard) stands on the landing circle.
    const padBusy = this.autopilot ? padOccupied(g.stage.avatars.standing((id) => g.crew.includes(id))) : false;
    this.pilotAcc += dt;
    let steps = 0;
    while (this.pilotAcc >= PILOT_DT && steps < 12) {
      flight.step(this.autopilot ? this.autopilot.step(flight, PILOT_DT, padBusy) : stick, PILOT_DT);
      this.pilotAcc -= PILOT_DT;
      steps++;
    }
    if (this.autopilot?.stage === 'landed') this.stopAutopilot('Landed on the helipad. E to climb out.');
    else if (this.autopilot?.stage === 'stuck') this.stopAutopilot('The autopilot cannot find a way home from here: you have the controls.');
    if (!g.online) g.localDrone.track(flight.pose.position, flight.yaw);
  }
}

// ================================================================ sound

/** The rotors as the listener hears them: a loop on the sound engine, placed at the drone. */
export class DroneSound {
  private readonly sound: SoundEngine;
  private voice: LoopVoice | null = null;

  constructor(sound: SoundEngine) {
    this.sound = sound;
  }

  /**
   * Both views aboard the drone travel with its rotors. Only the cabin muffles them.
   */
  set(pose: DronePose | null, aboard: boolean, inCabin: boolean) {
    const sound = this.sound;
    sound.cabin.inside = inCabin;
    const t = sound.now;
    if (t === null) return;
    sound.cabin.slipstream = aboard && pose ? Math.hypot(...pose.velocity) : 0;
    if (!pose || !pose.visible || pose.rotor < 0.01) {
      if (this.voice) setTarget(this.voice.gain.gain, 0, t, 0.4);
      return;
    }
    this.voice ??= sound.loopVoice('drone-loop.flac', 14);
    const v = this.voice;
    if (!v) return;
    const [x, y, z] = pose.position;
    const lx = x - sound.listenerPos[0];
    const ly = y + D.fans[0].y - sound.listenerPos[1];
    const lz = z - sound.listenerPos[2];
    const dist = Math.max(1, Math.hypot(lx, ly, lz));
    // Doppler from the speed along the line of sight (positive = receding).
    const vr = aboard ? 0 : (pose.velocity[0] * lx + pose.velocity[1] * ly + pose.velocity[2] * lz) / dist;
    const doppler = SPEED_OF_SOUND / (SPEED_OF_SOUND + Math.max(-150, Math.min(150, vr)));
    const rpm = Math.max(0, pose.rotor);
    setTarget(v.src.playbackRate, Math.max(0.3, (0.55 + 0.5 * rpm) * doppler), t, 0.08);
    // Heard from a room it is outside the walls: down, and without its highs.
    const walls = sound.indoors && !aboard;
    setTarget(v.gain.gain, Math.min(1.2, rpm * rpm * 1.1) * (inCabin ? 0.55 : walls ? INDOORS.level : 1), t, 0.15);
    // Air absorbs the highs over distance; the cabin muffles them for whoever sits inside.
    const air = Math.max(500, 15000 * Math.exp(-dist / 380));
    setTarget(v.filter.frequency, inCabin ? 1800 : walls ? Math.min(air, 900) : air, t, 0.1);
    sound.place(v.panner, x, y + D.fans[0].y, z);
  }
}

// ================================================================ flight overlay

const AUTOPILOT_STAGE: Partial<Record<AutopilotStage, string>> = {
  climb: 'Climbing clear',
  cruise: 'Flying home',
  hold: 'Holding: helipad occupied',
  descend: 'Landing on the helipad',
};

/** What the flight overlay shows. */
export interface FlightReadout {
  pilot: boolean;
  mode: FlightMode;
  altitude: number;
  ground: number | null;
  speed: number;
  climb: number;
  heading: number;
  /** Body attitude (radians) for the horizon. */
  pitch: number;
  roll: number;
  /** Rotor speed as a fraction of hover rpm. */
  rotor: number;
  grounded: boolean;
  /** Rotors coming up to speed for a lift-off. */
  spooling: boolean;
  seats: string;
  /** Flying itself home: what it is doing and how far it has to go (m). */
  autopilot: { stage: string; distance: number } | null;
  /** Standing on the helipad (nowhere to fly home to). */
  atPad: boolean;
}

/** The readout for this player's seat, from the drone as this frame shows it (`under`: the ground below it). */
export function flightReadout(g: Game, pose: ShownDrone, under: number | null, mode: FlightMode): FlightReadout {
  const seat = g.seat;
  return {
    pilot: seat.mine === 0,
    mode,
    altitude: pose.position[1],
    ground: under === null ? null : pose.position[1] - under,
    speed: Math.hypot(pose.velocity[0], pose.velocity[2]),
    climb: pose.velocity[1],
    heading: (-pose.yaw * 180) / Math.PI,
    pitch: pose.pitch,
    roll: pose.roll,
    rotor: pose.rotor,
    grounded: pose.grounded,
    spooling: !!seat.flight?.spooling,
    seats: `Pilot: ${g.nameOf(g.crew[0]) ?? 'nobody'} · ${g.crew.filter(Boolean).length} aboard`,
    autopilot: seat.autopilot ? { stage: AUTOPILOT_STAGE[seat.autopilot.stage] ?? 'Autopilot', distance: seat.autopilot.distanceHome(pose.position) } : null,
    atPad: pose.grounded && Math.hypot(pose.position[0] - D.pad[0], pose.position[2] - D.pad[2]) < 2.5,
  };
}

/** Chase instruments and the compact in-cabin fallback for a clipped or obstructed panel. */
export class FlightOverlay {
  /** The overlay's element, for the HUD to hold. */
  readonly root = el('div', { class: 'oh-flight' });
  private built: {
    values: HTMLElement[];
    hint: HTMLElement;
    mode: string;
    ap: HTMLElement;
    apStage: HTMLElement;
    apDistance: HTMLElement;
    horizon: HTMLElement;
    state: HTMLElement;
    rotorBar: HTMLElement;
    attitude: string;
    rotor: number;
    flightState: string;
  } | null = null;

  constructor() {
    this.root.hidden = true;
    // Wrapped controls and autopilot status change the height independently
    // of the viewport. Reserve just that much space for the chat above them.
    new ResizeObserver(([entry]) => {
      this.root.parentElement?.style.setProperty('--flight-height', `${entry.contentRect.height}px`);
    }).observe(this.root);
  }

  /** The readout to show, or null to hide the overlay. Runs every frame. */
  set(f: FlightReadout | null, summary = false) {
    if (!f) {
      if (!this.root.hidden) this.root.hidden = true;
      return;
    }
    if (!this.built) {
      const gauges = el('div', { class: 'oh-gauges oh-glass' });
      // Attitude indicator: a round window on the horizon, which banks and slides with the cabin.
      const horizon = el('div', { class: 'oh-horizon__disc' }, el('div', { class: 'oh-horizon__sky' }), el('div', { class: 'oh-horizon__line' }), el('div', { class: 'oh-horizon__ticks' }));
      const state = el('span', { class: 'oh-horizon__state' }, '');
      const rotorBar = el('i', {});
      const horizonBox = el(
        'div',
        { class: 'oh-gauge oh-gauge--horizon' },
        el('div', { class: 'oh-horizon' }, horizon, el('div', { class: 'oh-horizon__wings', 'aria-hidden': 'true' })),
        el('div', { class: 'oh-horizon__side' }, state, el('span', { class: 'oh-rotor' }, el('span', { class: 'oh-rotor__track' }, rotorBar), el('span', { class: 'oh-rotor__label' }, 'RPM'))),
      );
      gauges.append(horizonBox);
      const values: HTMLElement[] = [];
      for (const [label, unit] of [
        ['ALT', 'm'],
        ['AGL', 'm'],
        ['SPD', 'km/h'],
        ['V/S', 'm/s'],
        ['HDG', '°'],
      ]) {
        const v = el('span', {});
        values.push(v);
        gauges.append(el('div', { class: 'oh-gauge' }, el('span', { class: 'oh-gauge__label' }, label), el('span', { class: 'oh-gauge__value' }, v, el('span', { class: 'oh-gauge__unit' }, unit))));
      }
      const hint = el('div', { class: 'oh-flight__hint oh-glass' });
      const apStage = el('span', {});
      const apDistance = el('span', { class: 'oh-autopilot__dist' });
      const ap = el('div', { class: 'oh-autopilot oh-glass', role: 'status' }, el('span', { class: 'oh-autopilot__dot', 'aria-hidden': 'true' }), el('b', {}, 'Autopilot'), apStage, apDistance);
      ap.hidden = true;
      this.root.append(ap, gauges, hint);
      this.built = { values, hint, mode: '', ap, apStage, apDistance, horizon, state, rotorBar, attitude: '', rotor: -1, flightState: '' };
    }
    if (this.root.hidden) this.root.hidden = false;
    this.root.classList.toggle('oh-flight--summary', summary);
    const b = this.built;
    const [alt, agl, spd, vs, hdg] = b.values;
    setText(alt, String(Math.round(f.altitude)));
    setText(agl, f.ground === null ? '—' : Math.max(0, f.ground).toFixed(1));
    setText(spd, String(Math.round(f.speed * 3.6)));
    setText(vs, `${f.climb >= 0 ? '+' : ''}${f.climb.toFixed(1)}`);
    setText(hdg, String(((Math.round(f.heading) % 360) + 360) % 360).padStart(3, '0'));
    // Horizon: nose up slides the line down; a right bank (roll < 0) tilts it anticlockwise.
    const rollDeg = (f.roll * 180) / Math.PI;
    const pitchPx = Math.max(-26, Math.min(26, (f.pitch * 180) / Math.PI * 1.6));
    const attitude = `${rollDeg.toFixed(1)}|${pitchPx.toFixed(1)}`;
    if (attitude !== b.attitude) {
      b.attitude = attitude;
      b.horizon.style.transform = `rotate(${rollDeg.toFixed(1)}deg) translateY(${pitchPx.toFixed(1)}px)`;
    }
    const rotor = Math.round(Math.min(1, Math.max(0, f.rotor)) * 100);
    if (rotor !== b.rotor) {
      b.rotor = rotor;
      b.rotorBar.style.width = `${rotor}%`;
    }
    const flightState = f.mode;
    if (flightState !== b.flightState) {
      b.flightState = flightState;
      setText(b.state, flightState);
      b.state.dataset.state = flightState.toLowerCase();
    }
    if (f.autopilot) {
      setText(b.apStage, f.autopilot.stage);
      const d = f.autopilot.distance;
      setText(b.apDistance, d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`);
    }
    reveal(b.ap, !!f.autopilot);
    const mode = `${f.pilot}|${f.grounded}|${f.spooling}|${f.seats}|${!!f.autopilot}|${f.atPad}`;
    if (mode !== b.mode) {
      b.mode = mode;
      const home: Array<[string | null, string]> = f.atPad ? [] : [['H', 'fly home']];
      const view: [string | null, string] = ['V', 'view'];
      const items: Array<[string | null, string]> = f.pilot
        ? f.autopilot
          ? [['H', 'take over'], [null, 'or move the stick'], [null, 'Mouse looks around'], view]
          : f.grounded
            ? [['Space', f.spooling ? 'hold to lift off' : 'lift off'], ...home, ['E', 'climb out'], view]
            : [['W A S D', 'fly'], [null, 'Mouse steers'], ['Right\u00a0mouse', 'look around'], ['Space', 'climb'], ['Shift / C', 'descend'], ...home, view]
        : f.grounded
          ? [['E', 'climb out'], view]
          : [[null, 'Riding along · look around with the mouse'], view];
      b.hint.replaceChildren(el('span', { class: 'oh-flight__seat' }, f.seats), ...items.map(([k, label]) => el('span', {}, k ? keys(k) : null, label)));
    }
  }
}
