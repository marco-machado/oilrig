import { BoxGeometry, type BufferGeometry, Group, type Material, Mesh, MeshStandardNodeMaterial, type Object3D, Vector3 } from 'three/webgpu';
import { color, fract, positionLocal, smoothstep, vec2 } from 'three/tsl';
import { mergeAll, tubeGeometry, type Vec3 } from '@oilrig/geometry';
import { bronzeFrame, disposal, type FinishState } from '@oilrig/geometry/finishes';
import { AUTO_DOOR, type Door, inDoorSensor } from './shell.ts';

/** Can be passed directly to the corresponding door sound. Position is in world space. */
export interface DoorMove {
  id: string;
  type: 'slide' | 'reverse';
  position: Vec3;
  seconds: number;
}

/** How long a door takes to slide open or shut (s): open before someone running reaches it. */
export const SLIDE = 0.6;

/** Etched dot band on the glass (the safety marking real glass doors carry at eye level). */
function etchMaterial(alongX: boolean) {
  const m = new MeshStandardNodeMaterial({ color: 0xeef2f2, roughness: 0.6, metalness: 0 });
  const u = alongX ? positionLocal.x : positionLocal.z;
  const cell = fract(vec2(u, positionLocal.y).div(0.022)).sub(0.5);
  m.opacityNode = smoothstep(0.36, 0.3, cell.length());
  m.alphaTest = 0.5;
  return m;
}

const isAlongX = ({ size }: Door) => size[0] > size[2];

/** The glass, its etched bands and the bronze frame, around the panel's center. */
function drawPanel(def: Door) {
  const [sx, sy, sz] = def.size;
  const alongX = isAlongX(def);
  const len = alongX ? sx : sz;
  // Panel-local helpers: u runs along the door, n through it.
  const box = (u0: number, u1: number, y0: number, y1: number, n: number) => {
    const b = new BoxGeometry(alongX ? u1 - u0 : n, y1 - y0, alongX ? n : u1 - u0);
    return b.translate(alongX ? (u0 + u1) / 2 : 0, (y0 + y1) / 2, alongX ? 0 : (u0 + u1) / 2);
  };
  const f = 0.075;
  const h = sy / 2;
  const bronze: BufferGeometry[] = [
    box(-len / 2, len / 2, h - f, h, 0.09),
    box(-len / 2, len / 2, -h, -h + f, 0.09),
    box(-len / 2, -len / 2 + f, -h, h, 0.09),
    box(len / 2 - f, len / 2, -h, h, 0.09),
  ];
  // Two etched bands at the heights the eye and a child's eye fall on.
  const bands = [-h + 1.0, -h + 1.5].map((y) => box(-len / 2 + f, len / 2 - f, y - 0.06, y + 0.06, (alongX ? sz : sx) + 0.004));
  // Long pull handles on both faces, at the edge that leads the opening.
  const slide = Math.sign(alongX ? def.openOffset[0] : def.openOffset[2]) || 1;
  const hu = -slide * (len / 2 - 0.16);
  for (const side of [-1, 1]) {
    const n = side * 0.075;
    const at = (y: number, off = 0): [number, number, number] => (alongX ? [hu, y, n * (1 - off)] : [n * (1 - off), y, hu]);
    bronze.push(tubeGeometry(at(-h + 0.55), at(-h + 1.75), 0.017, 10));
    bronze.push(tubeGeometry(at(-h + 0.6, 1), at(-h + 0.6, 0.45), 0.012, 8));
    bronze.push(tubeGeometry(at(-h + 1.7, 1), at(-h + 1.7, 0.45), 0.012, 8));
  }
  return { glass: new BoxGeometry(sx, sy, sz), etch: mergeAll(bands), frame: mergeAll(bronze) };
}

/** Fixed parts of a doorway: a lit header strip on both faces, a steel sill, a mat outside. */
function drawThreshold(def: Door) {
  const alongX = isAlongX(def);
  const len = alongX ? def.size[0] : def.size[2];
  const [cx, cy, cz] = def.center;
  const [ox, oz] = def.outward;
  const h = def.size[1] / 2;
  const top = cy + h;
  const floor = cy - h - 0.02;
  const at = (y: number, out: number, w: number, hh: number, d: number) => {
    const b = alongX ? new BoxGeometry(w, hh, d) : new BoxGeometry(d, hh, w);
    return b.translate(cx + (alongX ? 0 : out * ox), y, cz + (alongX ? out * oz : 0));
  };
  return {
    header: [-0.17, 0.1].map(out => at(top - 0.035, out, len + 0.1, 0.035, 0.05)),
    sill: at(floor + 0.006, 0, len + 0.2, 0.014, 0.42),
    mat: at(floor - 0.062, 0.95, Math.min(len - 0.3, 1.8), 0.016, 0.9),
  };
}

/** The travel of one panel. The caller decides when it moves and which way. */
export class DoorPanel {
  readonly def: Door;
  readonly group = new Group();
  private travel = 0;

  constructor(def: Door) {
    this.def = def;
    this.group.name = 'panel';
    this.place(0);
  }

  /** 0 shut, 1 fully open. */
  get progress() { return this.travel; }

  /** Seconds until the panel stops if it heads for `target` now. */
  remaining(target: number) { return Math.abs(target - this.travel) * SLIDE; }

  /** Moves toward `target` for at most this long. */
  advance(seconds: number, target: number) {
    if (this.travel === target) return;
    if (this.remaining(target) <= seconds + 1e-12) this.place(target);
    else this.place(this.travel + Math.sign(target - this.travel) * seconds / SLIDE);
  }

  place(progress: number) {
    this.travel = progress;
    const e = progress * progress * (3 - 2 * progress);
    const { center: [cx, cy, cz], openOffset: [ox, oy, oz], outward: [nx, nz] } = this.def;
    // Slide just outside the fixed glass so the panels do not intersect.
    const out = Math.min(1, progress * 6) * 0.08;
    this.group.position.set(cx + ox * e + nx * out, cy + oy * e, cz + oz * e + nz * out);
  }
}

export interface DoorFinishes {
  glass: Material;
  sill: Material;
  /** 0 by day, 1 at night. */
  nightLights: FinishState['nightLights'];
}

/**
 * A set of sliding doors in the frame of their definitions. The thresholds are one mesh per
 * finish for the whole set. The doors come first in the group, in the order of `defs`: a group
 * with the door's ID that holds its `panel`, which moves by itself.
 */
export function createSlidingDoors(defs: readonly Door[], { glass, sill, nightLights }: DoorFinishes) {
  const group = new Group();
  group.name = 'doors';
  if (!defs.length) return { group, panels: [], dispose: disposal(group) };
  const header = new MeshStandardNodeMaterial({ color: 0x1a1b1d, roughness: 0.4 });
  header.emissiveNode = color(0xffe0b0).mul(nightLights.mul(7).add(0.8));
  const mat = new MeshStandardNodeMaterial({ color: 0x2f2a25, roughness: 1 });
  const bronze = bronzeFrame();
  const etches = new Map<boolean, Material>();
  const etch = (alongX: boolean) => {
    if (!etches.has(alongX)) etches.set(alongX, etchMaterial(alongX));
    return etches.get(alongX)!;
  };
  const thresholds = defs.map(drawThreshold);
  const panels = defs.map(def => {
    const panel = new DoorPanel(def);
    const drawing = drawPanel(def);
    const frame = new Mesh(drawing.frame, bronze);
    frame.castShadow = true;
    panel.group.add(new Mesh(drawing.glass, glass), new Mesh(drawing.etch, etch(isAlongX(def))), frame);
    const door = new Group().add(panel.group);
    door.name = def.id;
    group.add(door);
    return panel;
  });
  const fixed = (geometries: BufferGeometry[], material: Material) => {
    const mesh = new Mesh(mergeAll(geometries), material);
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  fixed(thresholds.flatMap(t => t.header), header);
  fixed(thresholds.map(t => t.sill), sill);
  fixed(thresholds.map(t => t.mat), mat);
  return {
    group, panels,
    /** For a host that takes the set down. Its glass and sill stay its own. */
    dispose: disposal(group, [header, mat, bronze, ...etches.values()]),
  };
}

/**
 * Opens a panel by itself for visitors near its doorway, holds it, then returns it to the manual
 * opening. `frame` is the object whose space the door is defined in.
 */
export function doorSensor(panel: DoorPanel, frame: Object3D) {
  const { def } = panel;
  /** Seconds the door still stays open after the last visitor. */
  let hold = 0;
  let manual: number | undefined;
  let direction = 0;
  function advance(seconds: number, target: number, onMove?: (event: DoorMove) => void) {
    if (seconds <= 0) return;
    const next = Math.sign(target - panel.progress);
    if (next && next !== direction) {
      onMove?.({
        id: def.id, type: direction ? 'reverse' : 'slide', seconds: panel.remaining(target),
        position: frame.localToWorld(new Vector3(...def.center)).toArray(),
      });
    }
    panel.advance(seconds, target);
    direction = panel.progress === target ? 0 : next;
  }
  return (dt: number, opening: number, people: readonly Vec3[], onMove?: (event: DoorMove) => void) => {
    // A visitor on either side holds this door open. Hysteresis prevents chatter at the jamb.
    const slack = hold > 0 ? AUTO_DOOR.slack : 0;
    if (people.some(at => inDoorSensor(def, at, slack))) {
      hold = AUTO_DOOR.holdMs / 1000;
      advance(dt, 1, onMove);
    } else {
      // A single long frame can include the end of opening, the hold and part of closing.
      const held = Math.min(dt, hold);
      advance(held, 1, onMove);
      hold -= held;
      // A rounding residue after 90 frames at 60 Hz must not keep the wider sensor active.
      if (hold < 1e-12) hold = 0;
      if (dt === 0 && hold === 0 && manual !== opening) {
        panel.place(opening);
        direction = 0;
      } else advance(dt - held, opening, onMove);
    }
    manual = opening;
  };
}
