import { Box3, Group, Vector3 } from 'three/webgpu';
import { createMaterials, createState, disposeTree, updateState, visualModel } from '@oilrig/geometry/finishes';
import { Structure } from '@oilrig/geometry/structure';
import type { Definition, Values } from '@oilrig/model-api';
import { HELIPAD } from './dimensions.ts';
import { drawings } from './rig.ts';
import { button, car, doors, elevator, entrance } from './lift.ts';
import type { PartId } from './definition.ts';

const layers = {
  jacket: 'jacket', truss: 'truss', deck: 'deck', terrace: 'terrace', walkway: 'walkway',
  stairs: 'stairs', 'stair-tower': 'tower', 'boat-landing': 'landing', 'elevator-shaft': 'elevator',
  helipad: 'helipad', 'safety-net': 'net', padGangway: 'gangways', topGangway: 'gangways',
} satisfies Record<keyof typeof drawings, string>;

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
    function draw(name: string, drawPart: (b: Structure) => void) {
      const b = new Structure();
      drawPart(b);
      const section = b.build(materials);
      section.name = name;
      group.add(section);
      sections.set(section, name);
      for (const child of section.children) {
        if (child.name.endsWith('-rail') && child instanceof Group) rails.push(child);
      }
    }

    let pose: ((values: Values) => void) | undefined;
    if (!part) {
      for (const id of Object.keys(drawings) as (keyof typeof drawings)[]) draw(layers[id], drawings[id]);
    } else if (part === 'railings') {
      draw(part, b => b.rail('guardrail', [[0, 0, 0], [Number(v.length), Number(v.rise), 0]],
        { height: Number(v.height), glass: Boolean(v.glass) }));
    } else if (part === 'stairs') {
      draw(part, b => flight(b, v));
    } else if (part === 'gangway') {
      draw(part, v.variant === 'elevator' ? drawings.topGangway : drawings.padGangway);
    } else if (part === 'elevator') {
      draw(part, drawings['elevator-shaft']);
    } else if (part === 'elevator-car') {
      const cabin = car(materials, state);
      group.add(cabin.group);
      pose = values => cabin.update(Boolean(values.travelling));
    } else if (part === 'elevator-doors') {
      const landing = doors(materials);
      group.add(landing.group);
      pose = values => landing.update(Number(values.doors));
    } else if (part === 'elevator-button') {
      const station = button();
      group.add(station.group);
      pose = values => { station.lit.value = Number(values.lit); };
    } else {
      draw(part, drawings[part]);
    }

    if (!part || part === 'elevator') {
      const lift = elevator(materials, state);
      group.add(lift.group);
      sections.set(lift.group, 'elevator');
      pose = values => lift.update(Number(values.carHeight), Number(values.doors), String(values.calling));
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
