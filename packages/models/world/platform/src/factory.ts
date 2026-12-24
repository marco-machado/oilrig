import { Box3, Group, Vector3 } from 'three/webgpu';
import { Fittings } from '@oilrig/geometry';
import { createMaterials, createState, disposeTree, type FinishState, type MaterialSet, updateState, visualModel } from '@oilrig/geometry/finishes';
import { Structure } from '@oilrig/geometry/structure';
import { type Definition, once, type Values } from '@oilrig/model-api';
import { ELEVATOR, HELIPAD, RAIL_GUARD, RAIL_HEIGHT } from './dimensions.ts';
import { buildPlatform, type PlatformSection } from './rig.ts';
import { button, car, doors, elevator, entrance, type LiftInputs } from './lift.ts';
import type { PartId } from './definition.ts';

/** The parameter that shows each section of the whole platform. */
const layers = {
  jacket: 'jacket', truss: 'truss', deck: 'deck', terrace: 'terrace', walkway: 'walkway',
  stairs: 'stairs', 'stair-tower': 'tower', 'boat-landing': 'landing', 'elevator-shaft': 'elevator',
  helipad: 'helipad', 'safety-net': 'net', padGangway: 'gangways', topGangway: 'gangways',
} satisfies Record<PlatformSection, string>;

/** Both visual modes consume the same drawing as the simulation. */
function drawPlatform(select: (id: PlatformSection) => Structure | undefined) {
  let b: Structure | undefined;
  buildPlatform({
    section(id) { b = select(id); },
    tube: (kind, start, end, radius, material = 'steelYellow') => b?.tube(kind, start, end, radius, material),
    beam: (kind, start, end, depth, width, material = 'steelYellow') => b?.beam(kind, start, end, depth, width, material),
    boxMinMax: (kind, min, max, material) => b?.boxMinMax(kind, min, max, material),
    slab: (kind, outer, holes, top, thickness, material) => b?.slab(kind, outer, holes, top, thickness, material),
    stair: (kind, bottom, top, width, risers) => b?.stair(kind, bottom, top, width, risers),
    rail: (kind, points, options) => b?.rail(kind, points, {
      height: options?.height ?? RAIL_HEIGHT, glass: options?.collide ?? true, guardHeight: RAIL_GUARD,
    }),
  });
}

/** What the parts are made with. */
interface Kit {
  materials: MaterialSet;
  nightLights: FinishState['nightLights'];
}
interface Drawing {
  group: Group;
  /** Follows the parameters that need no rebuild. */
  pose?(values: Values): void;
}
interface Part {
  /** The parameters that build it again. */
  rebuild?: readonly string[];
  /** How high its origin stands above the water (m). */
  altitude?: number;
  /** Where its origin goes: where it was drawn, at the lift's entrance, or in the middle of its foot. */
  center: 'none' | 'entrance' | 'bounds';
  build(kit: Kit, values: Values): Drawing[];
}

/** A finished structure under its name. Its railings can be hidden. */
function structure(name: string, b: Structure): Drawing {
  const group = b.build();
  group.name = name;
  const rails = group.children.filter(child => b.rails.has(child.name));
  return { group, pose(values) { for (const rail of rails) rail.visible = values.railings !== false; } };
}

/** The sections of the platform that are given a name, each drawn under it. */
function sections({ materials }: Kit, names: Partial<Record<PlatformSection, string>>) {
  const drawings = new Map<PlatformSection, Structure>();
  drawPlatform(id => {
    if (!names[id]) return;
    if (!drawings.has(id)) drawings.set(id, new Structure(materials));
    return drawings.get(id);
  });
  return [...drawings].map(([id, b]) => structure(names[id]!, b));
}

function lift({ materials, nightLights }: Kit): Drawing {
  const { group, update } = elevator(materials, nightLights);
  return {
    group,
    pose(values) {
      const y = Number(values.carHeight);
      const stop = ELEVATOR.stops.findIndex(height => height === y);
      update({
        y, doors: Number(values.doors), stop: stop < 0 ? null : stop, destination: null,
        calling: values.calling === 'deck' ? 1 : values.calling === 'landing' ? 0 : null,
      });
    },
  };
}

const toggled = (key: string, { group, pose }: Drawing): Drawing => ({
  group,
  pose(values) {
    group.visible = Boolean(values[key]);
    pose?.(values);
  },
});

/** The whole platform, with sea level as its origin. */
const whole: Part = {
  center: 'none',
  build: kit => [
    ...sections(kit, layers).map(section => toggled(section.group.name, section)),
    toggled('elevator', lift(kit)),
  ],
};

const section = (id: PlatformSection, center: Part['center'] = 'bounds'): Part =>
  ({ center, build: kit => sections(kit, { [id]: id }) });

/** Each standalone part has a frame of its own. */
const parts: Record<PartId, Part> = {
  jacket: section('jacket'),
  truss: section('truss'),
  deck: section('deck'),
  terrace: section('terrace'),
  walkway: section('walkway'),
  'stair-tower': section('stair-tower'),
  'boat-landing': section('boat-landing'),
  helipad: section('helipad'),
  'safety-net': section('safety-net'),
  'elevator-shaft': section('elevator-shaft', 'entrance'),
  gangway: {
    center: 'bounds', rebuild: ['variant'],
    build: (kit, { variant }) => sections(kit, { [variant === 'elevator' ? 'topGangway' : 'padGangway']: 'gangway' }),
  },
  stairs: {
    center: 'bounds', altitude: 20, rebuild: ['width', 'rise', 'run', 'risers'],
    build({ materials }, v) {
      const run = Number(v.run), rise = Number(v.rise), width = Number(v.width);
      const b = new Structure(materials);
      b.stair('stair', [0, 0, 0], [run, rise, 0], width, Number(v.risers));
      for (const z of [-width / 2 + 0.05, width / 2 - 0.05]) {
        b.rail('stair-rail', [[0, 0, z], [run, rise, z]], { glass: false });
      }
      return [structure('stairs', b)];
    },
  },
  railings: {
    center: 'bounds', altitude: 20, rebuild: ['height', 'length', 'rise', 'glass'],
    build({ materials }, v) {
      const b = new Structure(materials);
      b.rail('guardrail', [[0, 0, 0], [Number(v.length), Number(v.rise), 0]],
        { height: Number(v.height), glass: Boolean(v.glass), guardHeight: RAIL_GUARD });
      return [structure('railings', b)];
    },
  },
  elevator: {
    center: 'entrance',
    build: kit => [...sections(kit, { 'elevator-shaft': 'elevator' }), lift(kit)],
  },
  'elevator-car': {
    center: 'none',
    build({ materials, nightLights }) {
      const { group, update } = car(materials, nightLights);
      return [{ group, pose: values => update(Boolean(values.traveling)) }];
    },
  },
  'elevator-doors': {
    center: 'none',
    build({ materials }) {
      const { group, update } = doors(materials);
      return [{ group, pose: values => update(Number(values.doors)) }];
    },
  },
  'elevator-button': {
    center: 'none',
    build() {
      const { group, lit } = button();
      return [{ group, pose: values => { lit.value = Number(values.lit); } }];
    },
  },
};

export function factory(def: Definition, part?: PartId) {
  const { rebuild = [], altitude = 0, center, build } = part ? parts[part] : whole;
  return (options: Values = {}) => visualModel(def, options, rebuild, v => {
    const state = createState();
    const group = new Group();
    const materials = createMaterials(state, { altitude, pad: HELIPAD });
    const drawings = build({ materials, nightLights: state.nightLights }, v);
    for (const drawing of drawings) group.add(drawing.group);
    if (center === 'entrance') group.position.set(...entrance).negate();
    if (center === 'bounds') {
      const bounds = new Box3().setFromObject(group);
      group.position.copy(bounds.getCenter(new Vector3())).negate().setY(-bounds.min.y);
    }
    return {
      group,
      update(dt, values) {
        updateState(state, dt, values);
        for (const drawing of drawings) drawing.pose?.(values);
      },
      dispose: () => disposeTree(group),
    };
  });
}

export interface PlatformInputs extends LiftInputs {
  /** For finishes of its own. A host's follow the host's weather. */
  wetness?: number;
  night?: number;
}

/** The platform makes finishes of its own, or takes the host's together with the host's night. */
export type PlatformOptions = { finishes?: undefined; nightLights?: undefined; into?: undefined } | {
  finishes: MaterialSet;
  /** 0 by day, 1 at night. */
  nightLights: FinishState['nightLights'];
  /** Collects the fixed structure. Without it the structure is in `group`, one mesh per finish. */
  into?: Fittings;
};

function ownFinishes() {
  const state = createState();
  return { state, finishes: createMaterials(state, { altitude: 0, pad: HELIPAD }), nightLights: state.nightLights, into: undefined };
}

/** Fixed assembly in world meters, with the moving lift separate. */
export function createPlatform(host: PlatformOptions = {}) {
  const { state, finishes, nightLights, into } = host.finishes ? { state: undefined, ...host } : ownFinishes();
  const own = new Fittings();
  const fixed = new Structure(finishes, into ?? own);
  drawPlatform(() => fixed);
  const group = own.build('platform');
  const lift = elevator(finishes, nightLights);
  group.add(lift.group);
  // Taken now: the host may dispose its finishes before the platform, and its set is empty then.
  const borrowed = host.finishes?.created();
  return {
    group, lift,
    update(inputs: PlatformInputs) {
      if (state) updateState(state, 0, inputs);
      lift.update(inputs);
    },
    dispose: once(() => disposeTree(group, borrowed)),
  };
}
