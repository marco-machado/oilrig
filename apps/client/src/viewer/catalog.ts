import { Box3, BoxGeometry, Group, Mesh, MeshStandardNodeMaterial, type Object3D } from 'three/webgpu';
import { createMovingLift } from '@oilrig/platform/elevator';
import { createTender } from '@oilrig/tender';
import { disposeGeometry } from '@oilrig/geometry/finishes';
import {
  type BoxElement,
  DIMS,
  type DoorDef,
  type Element,
  type FurnitureDef,
  type FurnitureKind,
  type Layout,
  type LightDef,
  type LightKind,
  NET,
  PLAYER,
  type PlayerInfo,
  type PropDef,
  type PropKind,
  type Vec3,
  getLayout,
} from '@oilrig/shared';
import { Avatars } from '../net/avatars.ts';
import { QUALITY, type QualityName } from '../render/quality.ts';
import { U } from '../state.ts';
import { Doors } from '../world/doors.ts';
import { buildFurniture } from '../world/furniture.ts';
import { buildLights, isFixture } from '../world/lights.ts';
import type { MaterialSet } from '../world/materials.ts';
import { buildProps } from '../world/props.ts';
import { buildStructure } from '../world/structure.ts';
import { MooringLines, tenderFinishes } from '../world/tender.ts';

// Every object the client builds, made with the game's own builders and moved to the
// origin: footprint centred on (0, 0), floor at y = 0. Furniture, props, doors
// and light fixtures come from the shared layout, so a new instance or size
// shows up here by itself.
// The platform's structure stays at its place in the world (`inPlace`), where its materials
// are painted. A new kind of element needs a part in ASSEMBLIES: tests/unit/object-viewer.test.ts
// fails until it has one.

export const CATEGORIES = ['Vehicles', 'People', 'Furniture', 'Fittings', 'Props', 'Light fixtures', 'Structure'] as const;
export type Category = (typeof CATEGORIES)[number];

/** A setter may ask the viewer to measure and frame the object again (its size changed). */
type Setter<T> = (v: T) => void | 'reframe';

export type Control =
  | { type: 'range'; label: string; min: number; max: number; step: number; value: number; format?: (v: number) => string; set: Setter<number> }
  | { type: 'toggle'; label: string; value: boolean; set: Setter<boolean> }
  | { type: 'select'; label: string; options: Array<[string, string]>; value: string; set: Setter<string> }
  | { type: 'color'; label: string; value: string; set: Setter<string> }
  | { type: 'text'; label: string; value: string; action: string; set: Setter<string> };

export interface Built {
  root: Group;
  controls: Control[];
  update?(dt: number, time: number): void;
}

export interface Entry {
  id: string;
  name: string;
  category: Category;
  about: string;
  /** Where the builder lives. */
  source: string;
  /** Instance ids in the layout, or a sentence when the game makes them at run time. */
  inWorld: string[] | string;
  /** Camera framing: a point to look at, a minimum radius, and the side to look from. */
  view?: { target?: Vec3; radius?: number; dir?: Vec3 };
  /** Kinds of the layout's elements it draws. */
  kinds?: string[];
  /** Built at its world coordinates: the viewer brings the floor to it. */
  inPlace?: boolean;
  build(materials: MaterialSet): Built | Promise<Built>;
}

const layout = getLayout();

const EMPTY: Layout = {
  elements: [],
  props: [],
  furniture: [],
  vessels: [],
  doors: [],
  zones: [],
  lights: [],
  places: [],
  spawn: { position: [0, 0, 0], yaw: 0 },
  respawn: { position: [0, 0, 0], yaw: 0 },
};
const only = (part: Partial<Layout>): Layout => ({ ...EMPTY, ...part });
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The distinct sizes among instances, with the ids that share each. */
function variants<T extends { id: string }>(defs: T[], key: (d: T) => string) {
  const out = new Map<string, T[]>();
  for (const d of defs) out.set(key(d), [...(out.get(key(d)) ?? []), d]);
  return [...out.values()];
}

/** What a builder made, and how to release all of it that is not the viewer's: its geometry and its own materials. */
interface Shown {
  group: Object3D;
  dispose(): void;
}

/** Swaps the content of a root group when a variant is picked. */
function swapper<T>(root: Group, make: (v: T) => Shown[]) {
  let current: Shown[] = [];
  return (v: T) => {
    for (const { dispose } of current) dispose();
    current = make(v);
    root.add(...current.map(({ group }) => group));
  };
}

/** The "Size" control for objects that come in more than one: `dims` are the two measures in its label. */
function sizeControl<T>(sizes: T[][], dims: (d: T) => [number, number], label: (d: T) => string, show: (d: T) => void): Control[] {
  if (sizes.length < 2) return [];
  return [
    {
      type: 'select',
      label: 'Size',
      options: sizes.map((s, i) => [
        String(i),
        `${dims(s[0])
          .map((v) => +v.toFixed(2))
          .join(' × ')} m (${s.map(label).join(', ')})`,
      ]),
      value: '0',
      set: (v) => {
        show(sizes[Number(v)][0]);
        return 'reframe';
      },
    },
  ];
}

// ---------------------------------------------------------------- vehicles

const tender: Entry = {
  id: 'tender',
  name: 'Tender',
  category: 'Vehicles',
  about:
    'Rigid-inflatable boat: white hull with a grey collar, a teak deck, a centre console with a windscreen, a bench and an outboard. In the game it rides the ocean waves at the boat landing, on mooring lines.',
  source: 'packages/models/world/tender/src/index.ts',
  inWorld: layout.vessels.map((v) => v.id),
  view: { dir: [-1, 0.5, -1.2] },
  build(m) {
    const root = new Group();
    const def = layout.vessels[0];
    const { hull } = createTender(def.size, tenderFinishes(m));
    // The lines run through world space to the landing: lay them out from the hull at its
    // mooring, then bring both back together.
    hull.position.set(...def.position);
    hull.rotation.y = def.rotationY;
    const lines = new MooringLines(def, m, hull);
    lines.update();
    lines.mesh.visible = false;
    const berth = new Group();
    berth.add(hull, lines.mesh);
    berth.applyMatrix4(hull.matrix.clone().invert());
    // Waterline at y = 0 in the game: lift the keel onto the floor.
    berth.position.y -= new Box3().setFromObject(hull).min.y;
    root.add(berth);
    return {
      root,
      controls: [
        {
          type: 'toggle',
          label: 'Mooring lines',
          value: false,
          set: (v) => {
            lines.mesh.visible = v;
            return 'reframe';
          },
        },
      ],
    };
  },
};

// ---------------------------------------------------------------- people

const avatar: Entry = {
  id: 'avatar',
  name: 'Avatar',
  category: 'People',
  about:
    'The same animated character appears in third person and for other players. Each player has a shirt color, a name tag and a chat bubble. AI agents have a badge on the tag. Choose Seated to see the drone pose.',
  source: 'apps/client/src/net/avatars.ts',
  inWorld: 'Your character in third person and every other person or AI agent aboard.',
  view: { dir: [-0.9, 0.35, -1.4], radius: 1.3 },
  async build() {
    const root = new Group();
    const avatars = await Avatars.create();
    root.add(avatars.group);
    let info: PlayerInfo = { id: 'viewer', name: 'Robin', color: '#3a8fb7', kind: 'human' };
    avatars.add(info);
    const reset = (next: Partial<PlayerInfo>) => {
      avatars.remove(info.id);
      info = { ...info, ...next };
      avatars.add(info);
    };
    // A plain block to sit on, as high as a drone seat above its cabin floor, and only under the hips.
    const seatH = DIMS.DRONE.seats[0][1] - DIMS.DRONE.body.floor;
    const seat = new Mesh(new BoxGeometry(0.5, seatH, 0.4).translate(0, seatH / 2, 0.05), new MeshStandardNodeMaterial({ color: 0x3a3f46, roughness: 0.75 }));
    seat.castShadow = seat.receiveShadow = true;
    seat.visible = false;
    root.add(seat);
    let pose = 'stand';
    const speeds: Record<string, number> = { stand: 0, walk: PLAYER.walkSpeed, run: PLAYER.runSpeed, seat: 0 };
    return {
      root,
      update(dt) {
        const now = performance.now();
        // Walk the real path inside the group, keeping the preview centred.
        avatars.group.position.z += speeds[pose] * dt;
        avatars.snapshot(now, [{ id: info.id, p: [0, 0, -avatars.group.position.z], yaw: 0, pitch: 0, speed: speeds[pose], grounded: true }]);
        const seated = pose === 'seat' ? new Map([[info.id, { position: [0, seatH - DIMS.DRONE.seatedHips, -avatars.group.position.z] as Vec3, yaw: 0 }]]) : undefined;
        avatars.update(now + NET.interpolationDelayMs, dt, seated);
        seat.visible = pose === 'seat';
      },
      controls: [
        {
          type: 'select',
          label: 'Pose',
          options: [
            ['stand', 'Standing'],
            ['walk', 'Walking'],
            ['run', 'Running'],
            ['seat', 'Seated'],
          ],
          value: pose,
          set: (v) => void (pose = v),
        },
        {
          type: 'select',
          label: 'Who',
          options: [
            ['human', 'Person'],
            ['agent', 'AI agent'],
          ],
          value: 'human',
          set: (v) => reset({ kind: v as PlayerInfo['kind'] }),
        },
        { type: 'text', label: 'Name', value: info.name, action: 'Set', set: (v) => reset({ name: v.trim() || 'Someone' }) },
        { type: 'color', label: 'Shirt', value: info.color, set: (v) => reset({ color: v }) },
        { type: 'text', label: 'Chat bubble', value: 'Hello from the deck!', action: 'Say', set: (v) => avatars.say(info.id, v) },
      ],
    };
  },
};

// ---------------------------------------------------------------- furniture

const FURNITURE: Record<FurnitureKind, { name: string; about: string }> = {
  'outdoor-sofa': { name: 'Outdoor sofa', about: 'Teak frame with slatted arms and a backboard, and loose seat and back cushions (one pair per 85 cm or so of width).' },
  firepit: { name: 'Firepit', about: 'Travertine drum with a steel rim, glowing embers and flames. It lights the lounge at night.' },
};

function furnitureEntry(kind: FurnitureKind): Entry {
  const defs = layout.furniture.filter((f) => f.kind === kind);
  const sizes = variants(defs, (f) => f.size.join('×'));
  return {
    id: kind,
    name: FURNITURE[kind].name,
    category: 'Furniture',
    about: FURNITURE[kind].about,
    source: 'packages/models/world/furniture/src/index.ts',
    inWorld: defs.map((f) => f.id),
    build(m) {
      const root = new Group();
      let fire: ((t: number) => void) | null = null;
      const show = swapper<FurnitureDef>(root, (f) => {
        const built = buildFurniture(only({ furniture: [{ ...f, position: [0, 0, 0], rotationY: 0 }] }), m);
        fire = built.update;
        return [built];
      });
      show(sizes[0][0]);
      return {
        root,
        update: (_dt, t) => fire?.(t),
        controls: sizeControl(sizes, (f) => [f.size[0], f.size[2]], (f) => f.id, show),
      };
    },
  };
}

// ---------------------------------------------------------------- fittings

const doors: Entry = (() => {
  const sizes = variants(layout.doors, (d) => d.size.join('×'));
  return {
    id: 'door',
    name: 'Sliding glass door',
    category: 'Fittings',
    about:
      'Glass panel in a bronze frame with etched safety bands and long pull handles, a lit header, a steel sill and a mat outside. It slides open along the facade by itself when someone comes near, and shuts behind them.',
    source: 'packages/models/world/bridge/src/panels.ts',
    inWorld: layout.doors.map((d) => d.id),
    build(m) {
      const root = new Group();
      let view: Doors | null = null;
      let def: DoorDef | null = null;
      const state = { open: false };
      const show = swapper<DoorDef>(root, (d) => {
        // The floor inside the doorway sits 7 cm above the deck outside (where the mat lies).
        def = { ...d, center: [0, d.size[1] / 2 + 0.02 + 0.07, 0] };
        view = new Doors(only({ doors: [def] }), m, { setDoorOpen() {} });
        view.setOpen(def.id, state.open);
        return [view];
      });
      show(sizes[0][0]);
      return {
        root,
        update(dt) {
          view?.update(dt);
        },
        controls: [
          {
            type: 'toggle',
            label: 'Open',
            value: false,
            set: (v) => {
              state.open = v;
              view?.setOpen(def!.id, v);
            },
          },
          ...sizeControl(sizes, (d) => [Math.max(d.size[0], d.size[2]), d.size[1]], (d) => d.name, show),
        ],
      };
    },
  };
})();

const elevator: Entry = {
  id: 'elevator',
  name: 'Elevator car',
  category: 'Fittings',
  about:
    'The glass elevator’s moving parts: a car with a stone floor, bronze frame and handrails, a ceiling lamp and a button panel, plus the four-leaf landing doors, which slide clear of the whole doorway, and the call button at the stop. The shaft is part of the platform structure.',
  source: 'packages/models/world/platform/src/lift.ts',
  inWorld: `One, from the boat landing (${DIMS.ELEVATOR.stops[0]} m) to the main deck (${DIMS.ELEVATOR.stops[1]} m).`,
  view: { dir: [0.8, 0.45, -1.3] },
  build() {
    const E = DIMS.ELEVATOR;
    // The lower stop only: the deck's is 17 m up.
    const lift = createMovingLift([E.stops[0]]);
    const root = new Group();
    const shift = new Group();
    // The car's floor slab hangs below its floor level: stand it on the ground.
    shift.position.set(-(E.x0 + E.x1) / 2, -E.stops[0] + 0.12, -(E.z0 + E.z1) / 2);
    shift.add(lift.group);
    root.add(shift);
    const state = { doors: 0, calling: false, travel: false };
    const update = () => lift.update({
      y: E.stops[0], doors: state.doors, stop: state.travel ? null : 0,
      calling: state.calling ? 0 : null, destination: null,
    }, U.nightLights.value);
    update();
    return {
      root,
      update,
      controls: [
        { type: 'range', label: 'Doors', min: 0, max: 1, step: 0.01, value: 0, format: (v) => (v === 0 ? 'closed' : v === 1 ? 'open' : `${Math.round(v * 100)}%`), set: (v) => void (state.doors = v) },
        { type: 'toggle', label: 'Called (button lit)', value: false, set: (v) => void (state.calling = v) },
        { type: 'toggle', label: 'Travelling (car panel lit)', value: false, set: (v) => void (state.travel = v) },
      ],
    };
  },
};

// ---------------------------------------------------------------- props

interface PropInfo {
  name: string;
  about: string;
  /** Height of the prop's anchor in the viewer, so it stands on (or hangs to) the floor. */
  y: (p: PropDef) => number;
  /** The real light that goes with it in the layout (the nearest of this kind). */
  light?: LightKind;
  /** Kind of the layout element that holds it. */
  mount?: string;
  /** The model package that draws it. */
  package: 'landscaping' | 'deck-equipment' | 'lighting';
}

const PROPS: Record<PropKind, PropInfo> = {
  grass: {
    name: 'Planter',
    about: 'Weathering-steel boxes on the terrace, filled with soil and planted with ornamental grass. The blades sway with the wind.',
    y: (p) => p.position[1] - DIMS.TERRACE.top,
    mount: 'planter',
    package: 'landscaping',
  },
  windsock: {
    name: 'Windsock',
    about: 'Striped sock on a pole at the helipad corner. It turns with the wind and lifts as it strengthens; a red obstruction light blinks on top.',
    y: () => 4.4,
    light: 'obstruction',
    mount: 'windsock-pole',
    package: 'deck-equipment',
  },
  ladder: { name: 'Ladder', about: 'Steel ladder hanging into the sea off the boat landing, beside the tender.', y: (p) => p.size?.[1] ?? 3, package: 'deck-equipment' },
  fender: { name: 'Fender', about: 'Rubber fender along the edge of the boat landing.', y: () => 0.9, package: 'deck-equipment' },
  bollard: { name: 'Bollard lamp', about: 'Low lamp posts along the terrace paths. The band under the cap glows at night and lights the deck around it.', y: () => 0, light: 'deckLamp', package: 'lighting' },
  helipadLight: { name: 'Helipad edge light', about: 'Green dome lights round the helipad: dim by day, bright at night. A few real lights spill green on the deck.', y: () => 0, light: 'helipadEdge', package: 'lighting' },
  flood: { name: 'Floodlight', about: 'Lamp head on a short post at the helipad corners, aimed across the deck.', y: () => 0, light: 'flood', package: 'lighting' },
};

function propEntry(kind: PropKind): Entry {
  const info = PROPS[kind];
  const defs = layout.props.filter((p) => p.kind === kind);
  return {
    id: `prop-${kind}`,
    name: info.name,
    category: 'Props',
    about: info.about,
    source: `packages/models/world/${info.package}/src/index.ts`,
    inWorld: defs.map((p) => p.id),
    view: kind === 'helipadLight' ? { radius: 0.8 } : undefined,
    kinds: info.mount ? [info.mount] : undefined,
    build(m) {
      const root = new Group();
      let density: QualityName = 'high';
      let shown = defs[0];
      let animate: (() => void) | null = null;
      let lights: ReturnType<typeof buildLights> | null = null;
      const show = swapper<PropDef>(root, (p) => {
        shown = p;
        const anchor: Vec3 = [p.position[0], p.position[1] - info.y(p), p.position[2]];
        const local = (v: Vec3) => sub(v, anchor);
        const props = [{ ...p, position: local(p.position) }];
        const parts: Shown[] = [];
        if (!isFixture(kind)) {
          const mount = mountOf(p);
          const built = buildProps(only({ props, elements: mount ? [moveElement(mount, local)] : [] }), m, QUALITY[density].grassDensity);
          animate = built.update;
          parts.push(built);
        }
        if (info.light) {
          const near = layout.lights.filter((l) => l.kind === info.light).sort((a, b) => dist(a.position, p.position) - dist(b.position, p.position))[0];
          lights = buildLights(only({ props, lights: [{ ...near, position: local(near.position) }] }), m);
          parts.push(lights);
        }
        return parts;
      });
      show(shown);
      const wind: Control = { type: 'range', label: 'Wind', min: 0, max: 20, step: 0.5, value: U.windSpeed.value, format: (v) => `${v} m/s`, set: (v) => void (U.windSpeed.value = v) };
      return {
        root,
        update(_dt, t) {
          lights?.update(t);
          animate?.();
        },
        controls:
          kind === 'grass'
            ? [
                wind,
                ...sizeControl(
                  variants(defs, (p) => String(p.size)),
                  (p) => {
                    const { size } = mountOf(p) as BoxElement;
                    return [size[0], size[2]];
                  },
                  (p) => p.id,
                  show,
                ),
                {
                  type: 'select',
                  label: 'Density (quality)',
                  options: (Object.keys(QUALITY) as QualityName[]).map((q) => [q, `${QUALITY[q].name} · ${QUALITY[q].grassDensity} blades/m²`]),
                  value: density,
                  set: (v) => {
                    density = v as QualityName;
                    show(shown);
                  },
                },
              ]
            : kind === 'windsock'
              ? [wind]
              : [],
      };
    },
  };
}

/** The layout element that holds a prop: the nearest of its mount's kind. */
function mountOf(p: PropDef): Element | undefined {
  const away = (e: Element) => Math.min(...pointsOf(e).map((v) => dist(v, p.position)));
  return layout.elements.filter((e) => e.kind === PROPS[p.kind].mount).sort((a, b) => away(a) - away(b))[0];
}

function pointsOf(e: Element): Vec3[] {
  switch (e.type) {
    case 'tube':
    case 'ibeam':
      return [e.a, e.b];
    case 'box':
      return [e.center];
    case 'stair':
      return [e.bottom, e.top];
    case 'rail':
    case 'hull':
      return e.points;
  }
}

function moveElement(e: Element, f: (v: Vec3) => Vec3): Element {
  switch (e.type) {
    case 'tube':
    case 'ibeam':
      return { ...e, a: f(e.a), b: f(e.b) };
    case 'box':
      return { ...e, center: f(e.center) };
    case 'stair':
      return { ...e, bottom: f(e.bottom), top: f(e.top) };
    case 'rail':
    case 'hull':
      return { ...e, points: e.points.map(f) };
  }
}

// ---------------------------------------------------------------- light fixtures

const FIXTURES: Partial<Record<LightKind, { name: string; about: string; y: number; view: Entry['view'] }>> = {
  downlight: { name: 'Downlight', about: 'Recessed warm downlights in the ceiling of the Bridge, shown 2.6 m up. Switch to night to see the pool of light on the floor.', y: 2.6, view: { target: [0, 1.3, 0], radius: 1.8, dir: [1, 0.15, 1.2] } },
  bulkhead: { name: 'Bulkhead lamp', about: 'Box lamps under the main deck, in the stair tower and at the elevator, shown 2.3 m up.', y: 2.3, view: { target: [0, 1.5, 0], radius: 1.3, dir: [1, 0.1, 1.2] } },
  obstruction: { name: 'Obstruction light', about: 'Blinking red aircraft-warning lights on the roof of the Bridge and the windsock pole.', y: 0.12, view: { radius: 0.7 } },
};

function fixtureEntry(kind: LightKind): Entry {
  const info = FIXTURES[kind]!;
  const defs = layout.lights.filter((l) => l.kind === kind);
  return {
    id: `light-${kind}`,
    name: info.name,
    category: 'Light fixtures',
    about: info.about,
    source: 'packages/models/world/lighting/src/index.ts',
    inWorld: defs.map((l) => l.id),
    view: info.view,
    build(m) {
      const def: LightDef = { ...defs[0], position: [0, info.y, 0] };
      const lights = buildLights(only({ lights: [def] }), m);
      const root = new Group();
      root.add(lights.group);
      return { root, update: (_dt, t) => lights.update(t), controls: [] };
    },
  };
}

// ---------------------------------------------------------------- structure

interface Assembly {
  id: string;
  name: string;
  about: string;
  /** The kinds of layout elements it is made of, each with its label. */
  parts: Record<string, string>;
  view?: Entry['view'];
}

const ASSEMBLIES: Assembly[] = [
  {
    id: 'jacket',
    name: 'Jacket',
    about:
      'The steel frame that carries the platform, from the seabed, 30 m down, up to the girders under the main deck. Four legs on piles, a second column beside each, X braces on every face and struts out to the deck edges. The paint rusts in the splash zone, and growth covers the steel below the waterline.',
    parts: {
      leg: 'Legs',
      'pile-sleeve': 'Pile sleeves',
      column: 'Columns',
      'horizontal-brace': 'Horizontal braces',
      'plan-brace': 'Plan braces',
      'x-brace': 'X braces',
      'deck-strut': 'Deck struts',
    },
  },
  {
    id: 'lower-walkway',
    name: 'Lower walkway',
    about:
      'A ring of grating around the platform, 4 m below the main deck, with a rail on both sides. Outriggers and edge beams carry it and hangers tie its outer edge to the deck. Trusses on the leg lines join the beams beside it to the deck girders above.',
    parts: {
      walkway: 'Gratings',
      'walkway-rail': 'Rails',
      'walkway-edge': 'Edge beams',
      outrigger: 'Outriggers',
      hanger: 'Hangers',
      'lower-beam': 'Lower beams',
      'truss-post': 'Truss posts',
      'truss-diagonal': 'Truss diagonals',
    },
  },
  {
    id: 'main-deck',
    name: 'Main deck',
    about:
      'The 60 × 40 m deck, 20 m above the sea: grating on girders, edge beams and secondary beams. The grating leaves out the terrace and the opening for the north stair. The rail around the edge, topped with a strip of glass, opens at the helipad gangway and at the elevator.',
    parts: { deck: 'Gratings', girder: 'Girders', 'edge-beam': 'Edge beams', 'deck-beam': 'Deck beams', 'deck-rail': 'Rails' },
  },
  {
    id: 'north-stair',
    name: 'North stair',
    about: 'One flight of 21 grating steps from the main deck down to the lower walkway. Rails run along both sides and around the opening in the deck.',
    parts: { stair: 'Flight', 'stair-rail': 'Stair rails', 'opening-rail': 'Opening rail' },
  },
  {
    id: 'stair-tower',
    name: 'Stair tower',
    about: 'Switchback stair from the lower walkway down to the boat landing: 13 m in five flights, with a grating landing at the top and at every turn, inside a frame of eight posts.',
    parts: { 'tower-stair': 'Flights', 'tower-landing': 'Landings', 'tower-post': 'Posts', 'tower-rail': 'Rails' },
  },
  {
    id: 'boat-landing',
    name: 'Boat landing',
    about:
      'Grating platform 3 m above the sea, where the tender moors. It stands on four piles that reach the seabed and is tied back to the southwest leg. The elevator shaft stands in the cut-out.',
    parts: { 'boat-landing': 'Gratings', 'landing-beam': 'Beams', 'landing-rail': 'Rail', 'landing-pile': 'Piles', 'landing-tie': 'Ties' },
  },
  {
    id: 'elevator-shaft',
    name: 'Elevator shaft',
    about:
      'Glass shaft in a dark frame, from the boat landing up past the main deck, with a doorway at both stops, a head for the machinery on top and a gangway to the deck edge. The car and the doors have their own entry under Fittings.',
    parts: {
      'elevator-shaft': 'Glass panels',
      'elevator-pit': 'Pit plates',
      'elevator-head': 'Head',
      'elevator-post': 'Posts',
      'elevator-frame': 'Frame members',
      'elevator-sill': 'Sills',
      'elevator-gangway': 'Gangway',
      'elevator-cheek': 'Cheek plates',
      'elevator-bracket': 'Brackets',
    },
    // The doorways face north.
    view: { dir: [0.8, 0.45, -1.3] },
  },
  {
    id: 'helipad',
    name: 'Helipad',
    about:
      'A 20 × 20 m helideck east of the main deck and level with it, marked with an H in a yellow circle. Beams from the deck and four struts from the east legs hold it out over the sea. A safety net with a rail surrounds it, open at the gangway.',
    parts: {
      helideck: 'Deck',
      'helideck-beam': 'Beams',
      'helideck-strut': 'Struts',
      'safety-net': 'Safety nets',
      'net-rail': 'Net rail',
      'net-frame': 'Net frame tubes',
      gangway: 'Gangway',
      'gangway-rail': 'Gangway rails',
    },
  },
  {
    id: 'bridge',
    name: 'The Bridge',
    about:
      'The glass room on the terrace: glass panels between dark mullions on a concrete floor, under a flat roof that overhangs them by 2 m and rests on slim columns. The doorways are open here, because the sliding doors have their own entry under Fittings.',
    parts: {
      'bridge-floor': 'Floor',
      roof: 'Roof',
      fascia: 'Fascias',
      'roof-column': 'Roof columns',
      'glass-wall': 'Glass panels',
      mullion: 'Mullions',
      'glazing-channel': 'Glazing channels',
    },
    // Low enough to look in under the roof.
    view: { dir: [1, 0.25, 1.3] },
  },
  {
    id: 'terrace',
    name: 'Terrace',
    about: 'Teak decking around the Bridge, 55 × 30.5 m, 5 cm above the grating of the main deck.',
    parts: { terrace: 'Decking' },
  },
];

function assemblyEntry({ id, name, about, parts, view }: Assembly): Entry {
  const kinds = Object.keys(parts);
  const elements = layout.elements.filter((e) => e.render && kinds.includes(e.kind));
  const ofKind = (kind: string) => elements.filter((e) => e.kind === kind);
  return {
    id,
    name,
    category: 'Structure',
    about,
    source: 'apps/client/src/world/structure.ts',
    inWorld: `One, made of ${elements.length} layout elements.`,
    view,
    kinds,
    inPlace: true,
    build(m) {
      const root = new Group();
      const show = swapper<Element[]>(root, (list) => {
        const group = buildStructure(only({ elements: list }), m);
        return [{ group, dispose: () => disposeGeometry(group) }];
      });
      show(elements);
      return {
        root,
        controls:
          kinds.length > 1
            ? [
                {
                  type: 'select',
                  label: 'Show',
                  options: [['all', 'Everything'], ...kinds.map((k): [string, string] => [k, `${parts[k]} (${ofKind(k).length})`])],
                  value: 'all',
                  set: (v) => {
                    show(v === 'all' ? elements : ofKind(v));
                    return 'reframe';
                  },
                },
              ]
            : [],
      };
    },
  };
}

// ---------------------------------------------------------------- the list

const kindsOf = <T extends string>(list: Array<{ kind: T }>) => [...new Set(list.map((d) => d.kind))];

export const CATALOG: Entry[] = [
  tender,
  avatar,
  ...kindsOf(layout.furniture).map(furnitureEntry),
  doors,
  elevator,
  ...kindsOf(layout.props).map(propEntry),
  ...kindsOf(layout.lights)
    .filter((k) => FIXTURES[k])
    .map(fixtureEntry),
  ...ASSEMBLIES.map(assemblyEntry),
];
