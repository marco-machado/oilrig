import { Group } from 'three/webgpu';
import type { Definition, Values } from '@oilrig/model-api';
import { Fittings, type Vec3 } from '@oilrig/geometry';
import { createMaterials, createState, disposal, disposeGeometry, type MaterialSet, updateState, visualModel } from '@oilrig/geometry/finishes';
import { Structure } from '@oilrig/geometry/structure';
import { buildBridge, dimensions, type Door, doorway, facade, floor, roof, walls } from './shell.ts';
import { createSlidingDoors, type DoorMove, doorSensor } from './panels.ts';
import type { PartId } from './definition.ts';

const rebuild = ['height', 'doorWidth', 'width', 'depth', 'thickness', 'overhang', 'doorway'];

type Visual = ReturnType<typeof visualModel>;
type Automatic = Visual & {
  /** Feet in model-local meters. Supply an empty list after the last visitor leaves. */
  setVisitors(positions: readonly Vec3[]): void;
  /** Fires once when travel starts or reverses, before this frame advances the panel. */
  onMove?: (event: DoorMove) => void;
};

interface Drawing {
  /** The shell, or what the part has of it. */
  fixed?: Group;
  canopy?: Group;
  /** The doors to hang. */
  openings?: readonly Door[];
}
type Draw = (materials: MaterialSet, values: Values) => Drawing;

function drawn(materials: MaterialSet, draw: (b: Structure) => void) {
  const b = new Structure(materials);
  draw(b);
  return b.build();
}

function drawCanopy(materials: MaterialSet, { height, overhang }: Values) {
  const canopy = drawn(materials, b => roof(b, Number(height), Number(overhang)));
  canopy.name = 'canopy';
  return canopy;
}

const whole: Draw = (materials, v) => {
  let openings: Door[] = [];
  const fixed = drawn(materials, b => {
    floor(b, dimensions.width, dimensions.depth, dimensions.floorThickness);
    openings = walls(b, Number(v.height), Number(v.doorWidth));
  });
  return { fixed, canopy: drawCanopy(materials, v), openings };
};

const parts: Record<PartId, Draw> = {
  floor: (materials, v) => ({ fixed: drawn(materials, b => floor(b, Number(v.width), Number(v.depth), Number(v.thickness))) }),
  roof: (materials, v) => ({ canopy: drawCanopy(materials, v) }),
  facade(materials, v) {
    const half = Number(v.width) / 2;
    const gap = Number(v.doorWidth) / 2;
    return {
      fixed: drawn(materials, b => facade(b, { axis: 'x', fixed: 0, from: -half, to: half, openings: v.doorway ? [[-gap, gap]] : [] }, Number(v.height))),
    };
  },
  'sliding-door': (_, v) => ({ openings: [doorway('open', [0, 0, 0], [0, 1], Number(v.doorWidth), Number(v.height))] }),
};

/** The Bridge's origin is the center of its finished floor. */
export function factory(def: Definition, part?: 'sliding-door'): (options?: Values) => Automatic;
export function factory(def: Definition, part: Exclude<PartId, 'sliding-door'>): (options?: Values) => Visual;
export function factory(def: Definition, part?: PartId) {
  const draw = part ? parts[part] : whole;
  return (options: Values = {}) => {
    let visitors: readonly Vec3[] = [];
    // The host's, set on the model below. The doors are built again when they are resized, and it stays.
    let onMove: Automatic['onMove'];
    const model = visualModel(def, options, rebuild, v => {
      const state = createState();
      const materials = createMaterials(state);
      const { fixed, canopy, openings } = draw(materials, v);
      const doors = openings && createSlidingDoors(openings, {
        glass: materials.glass, sill: materials.steelGray, nightLights: state.nightLights,
      });
      const group = new Group();
      for (const drawing of [canopy, fixed, doors?.group]) if (drawing) group.add(drawing);
      const sensors = doors?.panels.map(panel => ({ id: panel.def.id, update: doorSensor(panel, doors.group) })) ?? [];
      return {
        group,
        update(dt, values) {
          updateState(state, dt, values);
          if (canopy) canopy.visible = values.roof !== false;
          for (const door of sensors) door.update(dt, Number(values[door.id]), visitors, onMove);
        },
        dispose() {
          doors?.dispose();
          disposeGeometry(group);
          materials.dispose();
        },
      };
    });
    if (part && part !== 'sliding-door') return model;
    return {
      ...model,
      setVisitors(positions: readonly Vec3[]) { visitors = positions.map(([x, y, z]) => [x, y, z]); },
      get onMove() { return onMove; },
      set onMove(handler) { onMove = handler; },
    };
  };
}

/** The Bridge makes finishes of its own, or takes the host's. */
export type BridgeOptions = {
  /** Middle of the finished floor. */
  origin?: Vec3;
} & ({ finishes?: undefined; into?: undefined } | {
  finishes: MaterialSet;
  /** Collects the shell. Without it the shell is in `group`, one mesh per finish. */
  into?: Fittings;
});

/** The fixed shell for a host. The host hangs the doors with `createSlidingDoors`, because it decides when they move. */
export function createBridge({ finishes, origin, into }: BridgeOptions = {}) {
  const materials = finishes ?? createMaterials(createState(), { altitude: 0 });
  const own = new Fittings();
  buildBridge(new Structure(materials, into ?? own), origin);
  const group = own.build('bridge');
  return { group, dispose: disposal(group, finishes ? [] : [materials]) };
}
