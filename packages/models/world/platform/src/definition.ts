import type { Definition, Parameter, Parameters } from '@oilrig/model-api';
import { ELEVATOR } from './dimensions.ts';

export * as dimensions from './dimensions.ts';
export { buildPlatform, type PlatformBuilder, type PlatformSection } from './rig.ts';

const toggle = (label: string, initial = true): Parameter => ({ type: 'toggle', label, initial });
const range = (label: string, initial: number, min = 0, max = 1, step = 0.01): Parameter =>
  ({ type: 'range', label, min, max, step, initial });
const wetness = range('Wetness', 0);
const night = range('Night lighting', 0);
const doors = range('Door opening', 0);
const lift: Parameters = {
  night, doors,
  carHeight: range('Car floor (m)', ELEVATOR.stops[0], ...ELEVATOR.stops),
  calling: { type: 'select', label: 'Call button', initial: 'none', options: [
    { value: 'none', label: 'None' }, { value: 'landing', label: 'Boat landing' }, { value: 'deck', label: 'Main deck' },
  ] },
};

export const definition: Definition = {
  id: 'platform', version: '0.1.0',
  parameters: {
    wetness, ...lift,
    jacket: toggle('Jacket'), truss: toggle('Trusses'), deck: toggle('Main deck'),
    terrace: toggle('Terrace'), walkway: toggle('Lower walkway'), stairs: toggle('North stair'),
    tower: toggle('Stair tower'), landing: toggle('Boat landing'), railings: toggle('Railings'),
    helipad: toggle('Helipad'), net: toggle('Safety nets'), gangways: toggle('Gangways'), elevator: toggle('Elevator'),
  },
};

const parts = {
  jacket: { wetness }, truss: { wetness }, deck: { wetness }, terrace: { wetness }, walkway: { wetness },
  'stair-tower': { wetness }, 'boat-landing': { wetness }, 'elevator-shaft': { wetness },
  helipad: { wetness }, 'safety-net': { wetness },
  stairs: {
    wetness, width: range('Width (m)', 1.2, 0.6, 4), rise: range('Rise (m)', 4, 0.2, 8),
    run: range('Run (m)', 5.4, 0.5, 15), risers: range('Steps', 21, 1, 50, 1), railings: toggle('Railings'),
  },
  railings: {
    wetness, length: range('Length (m)', 4, 0.2, 50), height: range('Height (m)', 1.1, 0.4, 2),
    rise: range('Rise (m)', 0, 0, 8), glass: toggle('Level glass guard'),
  },
  gangway: { wetness, variant: { type: 'select', label: 'Connection', initial: 'helipad',
    options: [{ value: 'helipad', label: 'Helipad' }, { value: 'elevator', label: 'Elevator' }] } },
  elevator: { wetness, ...lift },
  'elevator-car': { night, traveling: toggle('Traveling', false) },
  'elevator-doors': { doors },
  'elevator-button': { lit: toggle('Lit', false) },
} satisfies Record<string, Parameters>;

export type PartId = keyof typeof parts;
export function partDefinition(part: PartId): Definition {
  return { id: 'platform-' + part, version: definition.version, parameters: parts[part] };
}
