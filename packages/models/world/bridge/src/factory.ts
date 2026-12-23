import { Group } from 'three/webgpu';
import type { Definition, Values } from '@oilrig/model-api';
import type { Vec3 } from '@oilrig/geometry';
import { createMaterials, createState, disposeTree, updateState, visualModel } from '@oilrig/geometry/finishes';
import { Structure } from '@oilrig/geometry/structure';
import { doorway, facade, roof, walls } from './shell.ts';
import { type Door, type DoorMove, slidingDoor } from './panels.ts';
import type { PartId } from './definition.ts';

const dimensions = ['height', 'doorWidth', 'width', 'depth', 'thickness', 'overhang', 'doorway'];

type Visual = ReturnType<typeof visualModel>;
type Automatic = Visual & {
  /** Feet in model-local meters. Supply an empty list after the last visitor leaves. */
  setVisitors(positions: readonly Vec3[]): void;
  /** Fires once when travel starts or reverses, before this frame advances the panel. */
  onMove?: (event: DoorMove) => void;
};

/** The Bridge's origin is the center of its finished floor. */
export function factory(def: Definition, part?: 'sliding-door'): (options?: Values) => Automatic;
export function factory(def: Definition, part: Exclude<PartId, 'sliding-door'>): (options?: Values) => Visual;
export function factory(def: Definition, part?: PartId) {
  return (options: Values = {}) => {
    let visitors: readonly Vec3[] = [];
    let automatic: Automatic | undefined;
    const model = visualModel(def, options, dimensions, v => {
      const state = createState();
      const materials = createMaterials(state);
      const height = Number(v.height);
      const dw = Number(v.doorWidth);
      const group = new Group();
      const structure = new Structure();
      const canopy = new Group();
      let openings: Door[] = [];
      if (!part || part === 'floor') {
        const thickness = Number(v.thickness ?? 0.22);
        structure.box('bridge-floor', [0, -thickness / 2, 0], [Number(v.width ?? 32), thickness, Number(v.depth ?? 14)], 'concrete');
      }
      if (!part || part === 'roof') {
        const frame = new Structure();
        roof(frame, height, Number(v.overhang));
        canopy.name = 'canopy';
        canopy.add(frame.build(materials));
        group.add(canopy);
      }
      if (!part) openings = walls(structure, height, dw);
      if (part === 'facade') {
        const half = Number(v.width) / 2;
        facade(structure, { axis: 'x', fixed: 0, from: -half, to: half,
          openings: v.doorway ? [[-dw / 2, dw / 2]] : [] }, height);
      }
      if (part === 'sliding-door') openings = [doorway('open', 0, 0, [0, 1], dw, height)];
      group.add(structure.build(materials));
      const doors = openings.map(d => slidingDoor(d, materials, state));
      for (const door of doors) group.add(door.group);
      return {
        group,
        update(dt, values) {
          updateState(state, dt, values);
          canopy.visible = values.roof !== false;
          for (const door of doors) door.update(dt, Number(values[door.group.name]), visitors, automatic?.onMove);
        },
        dispose: () => disposeTree(group),
      };
    });
    function setVisitors(positions: readonly Vec3[]) {
      visitors = positions.map(([x, y, z]) => [x, y, z]);
    }
    if (part && part !== 'sliding-door') return model;
    automatic = { ...model, setVisitors };
    return automatic;
  };
}
