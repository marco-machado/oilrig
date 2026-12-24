import { Box3, Group, type Material, Mesh, Vector3 } from 'three/webgpu';
import { createMaterials, createState, disposeTree, updateState, visualModel } from '@oilrig/geometry/finishes';
import { Structure } from '@oilrig/geometry/structure';
import type { Definition, Values } from '@oilrig/model-api';
import { ELEVATOR, HELIPAD, RAIL_GUARD, RAIL_HEIGHT } from './dimensions.ts';
import { buildPlatform, type Finish, type PlatformSection } from './rig.ts';
import { button, car, doors, elevator, entrance, type LiftInputs } from './lift.ts';
import type { PartId } from './definition.ts';

const layers = {
  jacket: 'jacket', truss: 'truss', deck: 'deck', terrace: 'terrace', walkway: 'walkway',
  stairs: 'stairs', 'stair-tower': 'tower', 'boat-landing': 'landing', 'elevator-shaft': 'elevator',
  helipad: 'helipad', 'safety-net': 'net', padGangway: 'gangways', topGangway: 'gangways',
} satisfies Record<PlatformSection, string>;

const finish = (id: Finish) => id === 'steelGrey' ? 'steelGray' : id;

/** Both visual modes consume the same drawing as the simulation. */
function drawPlatform(select: (id: PlatformSection) => Structure | undefined) {
  let b: Structure | undefined;
  buildPlatform({
    section(id) { b = select(id); },
    tube: (kind, start, end, radius, material = 'steelYellow') => b?.tube(kind, start, end, radius, finish(material)),
    beam: (kind, start, end, depth, width, material = 'steelYellow') => b?.beam(kind, start, end, depth, width, finish(material)),
    boxMinMax: (kind, min, max, material) => b?.boxMinMax(kind, min, max, finish(material)),
    slab: (kind, outer, holes, top, thickness, material) => b?.slab(kind, outer, holes, top, thickness, finish(material)),
    stair: (kind, bottom, top, width, risers) => b?.stair(kind, bottom, top, width, risers),
    rail: (kind, points, options) => b?.rail(kind, points, {
      height: options?.height ?? RAIL_HEIGHT, glass: options?.collide ?? true, guardHeight: RAIL_GUARD,
    }),
  });
}

function flight(b: Structure, v: Values) {
  const run = Number(v.run), rise = Number(v.rise), width = Number(v.width);
  b.stair('stair', [0, 0, 0], [run, rise, 0], width, Number(v.risers));
  for (const z of [-width / 2 + 0.05, width / 2 - 0.05]) {
    b.rail('stair-rail', [[0, 0, z], [run, rise, z]], { glass: false });
  }
}

const rebuild: Partial<Record<PartId, string[]>> = {
  stairs: ['width', 'rise', 'run', 'risers'], railings: ['height', 'length', 'rise', 'glass'], gangway: ['variant'],
};

/** The full platform uses sea level as its origin. Each standalone part has its own local frame. */
export function factory(def: Definition, part?: PartId) {
  return (options: Values = {}) => visualModel(def, options, part ? rebuild[part] ?? [] : [], v => {
    const state = createState();
    const materials = createMaterials(state, part === 'railings' || part === 'stairs' ? 20 : 0, HELIPAD);
    const group = new Group();
    const sections = new Map<Group, string>();
    const rails: Group[] = [];
    function add(name: string, b: Structure) {
      const section = b.build(materials);
      section.name = name;
      group.add(section);
      sections.set(section, name);
      for (const child of section.children) {
        if (child.name.endsWith('-rail') && child instanceof Group) rails.push(child);
      }
    }

    let pose: ((values: Values) => void) | undefined;
    if (part === 'railings') {
      const b = new Structure();
      b.rail('guardrail', [[0, 0, 0], [Number(v.length), Number(v.rise), 0]],
        { height: Number(v.height), glass: Boolean(v.glass), guardHeight: RAIL_GUARD });
      add(part, b);
    } else if (part === 'stairs') {
      const b = new Structure();
      flight(b, v);
      add(part, b);
    } else if (part === 'elevator-car') {
      const cabin = car(materials, state);
      group.add(cabin.group);
      pose = values => cabin.update(Boolean(values.traveling));
    } else if (part === 'elevator-doors') {
      const landing = doors(materials);
      group.add(landing.group);
      pose = values => landing.update(Number(values.doors));
    } else if (part === 'elevator-button') {
      const station = button();
      group.add(station.group);
      pose = values => { station.lit.value = Number(values.lit); };
    } else {
      const selected = part === 'gangway' ? (v.variant === 'elevator' ? 'topGangway' : 'padGangway')
        : part === 'elevator' ? 'elevator-shaft' : part;
      const drawings = new Map<PlatformSection, Structure>();
      drawPlatform(id => {
        if (selected && selected !== id) return;
        if (!drawings.has(id)) drawings.set(id, new Structure());
        return drawings.get(id);
      });
      for (const [id, b] of drawings) add(part ?? layers[id], b);
    }

    if (!part || part === 'elevator') {
      const lift = elevator(materials, state);
      group.add(lift.group);
      sections.set(lift.group, 'elevator');
      pose = values => {
        const y = Number(values.carHeight);
        const stop = ELEVATOR.stops.findIndex(height => height === y);
        lift.update({
          y, doors: Number(values.doors), stop: stop < 0 ? null : stop, destination: null,
          calling: values.calling === 'deck' ? 1 : values.calling === 'landing' ? 0 : null,
        });
      };
    }

    if (part === 'elevator' || part === 'elevator-shaft') group.position.set(...entrance).negate();
    else if (part && !part.startsWith('elevator-')) {
      const bounds = new Box3().setFromObject(group);
      group.position.copy(bounds.getCenter(new Vector3())).negate().setY(-bounds.min.y);
    }
    return {
      group,
      update(dt, values) {
        updateState(state, dt, values);
        if (!part) for (const [section, name] of sections) section.visible = Boolean(values[name]);
        for (const rail of rails) rail.visible = values.railings !== false;
        pose?.(values);
      },
      dispose: () => disposeTree(group),
    };
  });
}

export interface PlatformInputs extends LiftInputs {
  wetness: number;
  night: number;
}

/** Fixed assembly in world metres. Batch static sections by finish, keeping the moving lift separate. */
export function createPlatform(shared?: Record<Finish | 'stone', Material>) {
  const state = createState();
  // Borrow the host's weather-aware finishes when batching into an existing world.
  const materials = createMaterials(state, 0, HELIPAD, shared && { ...shared, steelGray: shared.steelGrey });
  const structure = new Structure({ batch: true });
  drawPlatform(() => structure);
  const group = structure.build(materials);
  group.name = 'platform';
  const glass = group.children.filter(o => o instanceof Mesh && o.material === materials.glassThin);
  const lift = elevator(materials, state);
  group.add(lift.group);
  return {
    group, glass, lift,
    update(inputs: PlatformInputs) {
      state.wetness.value = inputs.wetness;
      state.nightLights.value = inputs.night;
      lift.update(inputs);
    },
    dispose: () => disposeTree(group, shared && new Set(Object.values(shared))),
  };
}
