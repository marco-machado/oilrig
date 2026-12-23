import type { Definition, Parameters } from '@oilrig/model-api';

const version = '0.1.0';
const levels = {
  night: { type: 'range', label: 'Night lighting', min: 0, max: 1, step: 0.01, initial: 1 },
  brightness: { type: 'range', label: 'Brightness', min: 0, max: 4, step: 0.01, initial: 1 },
  spill: { type: 'toggle', label: 'Cast light', initial: true },
} satisfies Parameters;
const aim = {
  heading: { type: 'range', label: 'Aim', unit: '°', min: -180, max: 180, step: 1, initial: 0 },
  depression: { type: 'range', label: 'Downward angle', unit: '°', min: 0, max: 90, step: 1, initial: 12 },
} satisfies Parameters;
const blink = {
  blinkRate: { type: 'range', label: 'Flashes per second', unit: ' Hz', min: 0, max: 3, step: 0.1, initial: 0.5 },
} satisfies Parameters;

export const fixtures = {
  'bollard-lamp': 'Bollard lamp',
  'helipad-edge-light': 'Helipad edge light',
  floodlight: 'Floodlight',
  downlight: 'Downlight',
  'bulkhead-lamp': 'Bulkhead lamp',
  'obstruction-light': 'Obstruction light',
};
export type Fixture = keyof typeof fixtures;

export function fixtureDefinition(id: Fixture): Definition {
  const extra = id === 'floodlight' ? aim : id === 'obstruction-light' ? blink : {};
  return { id, version, parameters: { ...levels, ...extra } };
}

export const definition: Definition = {
  id: 'lighting', version,
  parameters: {
    fixture: {
      type: 'select', label: 'Fixture', initial: 'bollard-lamp',
      options: Object.entries(fixtures).map(([value, label]) => ({ value, label })),
    },
    ...levels, ...aim, ...blink,
  },
};
