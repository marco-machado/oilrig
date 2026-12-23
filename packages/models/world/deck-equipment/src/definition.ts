import type { Definition, Parameters } from '@oilrig/model-api';

const version = '0.1.0';
const meters = (label: string, initial: number, min: number, max: number) =>
  ({ type: 'range' as const, label, unit: ' m', min, max, initial, step: 0.01 });
const wetness = { type: 'range', label: 'Wetness', min: 0, max: 1, step: 0.01, initial: 0 } as const;

const equipment = {
  windsock: {
    mastHeight: meters('Mast height', 4.5, 2.5, 10),
    windSpeed: { type: 'range', label: 'Wind speed', unit: ' m/s', min: 0, max: 30, step: 0.1, initial: 5 },
    windDirection: { type: 'range', label: 'Wind direction', unit: '°', min: 0, max: 360, step: 1, initial: 90 },
    wetness,
  },
  'boarding-ladder': {
    width: meters('Ladder width', 0.6, 0.3, 1.5), height: meters('Ladder height', 3.8, 0.6, 12),
    spacing: meters('Rung spacing', 0.3, 0.15, 0.45), wetness,
  },
  'dock-fender': {
    length: meters('Fender length', 1.8, 0.3, 4), radius: meters('Fender radius', 0.26, 0.05, 0.8),
  },
  'mooring-line': {
    startX: meters('Start X', 0, -100, 100), startY: meters('Start Y', 0.75, -100, 100), startZ: meters('Start Z', 0, -100, 100),
    endX: meters('End X', 2, -100, 100), endY: meters('End Y', 3.15, -100, 100), endZ: meters('End Z', 0, -100, 100),
    sag: { type: 'range', label: 'Sag fraction', min: 0, max: 0.25, step: 0.0001, initial: 0.0375 },
  },
} satisfies Record<string, Parameters>;
export type Equipment = keyof typeof equipment;

export function equipmentDefinition(id: Equipment): Definition {
  return { id, version, parameters: equipment[id] };
}

export const definition: Definition = {
  id: 'deck-equipment', version,
  parameters: {
    kind: {
      type: 'select', label: 'Equipment', initial: 'windsock',
      options: [
        { value: 'windsock', label: 'Windsock' },
        { value: 'boarding-ladder', label: 'Boarding ladder' },
        { value: 'dock-fender', label: 'Dock fender' },
        { value: 'mooring-line', label: 'Mooring line' },
      ],
    },
    ...equipment.windsock, ...equipment['boarding-ladder'], ...equipment['dock-fender'], ...equipment['mooring-line'],
  },
};
