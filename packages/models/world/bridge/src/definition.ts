import type { Definition, Parameter, Parameters } from '@oilrig/model-api';
import { dimensions } from './shell.ts';

export {
  AUTO_DOOR, type BridgeBuilder, type BridgeFinish, type BridgePart, buildBridge, dimensions, type Door, type DoorId, inDoorSensor,
} from './shell.ts';

const range = (label: string, initial: number, min = 0, max = 1): Parameter =>
  ({ type: 'range', label, min, max, step: 0.01, initial });
const height = range('Ceiling height (m)', dimensions.height, 2.4, 5);
// Columns are inset 0.4 m from the edge. Leave clearance for the moving panels and handles.
const overhang = range('Roof overhang (m)', dimensions.overhang, 0.8, 4);
const doorWidth = range('Door width (m)', dimensions.doorWidth, 1, 3);
const night = range('Header lighting', 0);
const wetness = range('Wetness', 0);
const door = { height, doorWidth, night, wetness };

export const definition: Definition = {
  id: 'bridge', version: '0.1.0',
  parameters: {
    ...door, overhang,
    roof: { type: 'toggle', label: 'Show roof', initial: true },
    southWest: range('South door (west)', 0), southEast: range('South door (east)', 0),
    north: range('North door', 0), west: range('West door', 0), east: range('East door', 0),
  },
};

const parts = {
  floor: {
    width: range('Width (m)', dimensions.width, 1, 60), depth: range('Depth (m)', dimensions.depth, 1, 40),
    thickness: range('Thickness (m)', dimensions.floorThickness, 0.05, 1),
  },
  roof: { height, overhang },
  facade: {
    height, width: range('Width (m)', 14, 4, 60), doorWidth,
    doorway: { type: 'toggle', label: 'Door opening', initial: true },
  },
  'sliding-door': { ...door, open: range('Opening', 0) },
} satisfies Record<string, Parameters>;

export type PartId = keyof typeof parts;
export function partDefinition(part: PartId): Definition {
  return { id: 'bridge-' + part, version: definition.version, parameters: parts[part] };
}
