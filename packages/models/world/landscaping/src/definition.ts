import type { Definition, Parameters } from '@oilrig/model-api';

const version = '0.1.0';
const extent = {
  width: { type: 'range', label: 'Width', unit: ' m', min: 0.3, max: 12, step: 0.01, initial: 2 },
  depth: { type: 'range', label: 'Depth', unit: ' m', min: 0.3, max: 12, step: 0.01, initial: 2 },
  wetness: { type: 'range', label: 'Wetness', min: 0, max: 1, step: 0.01, initial: 0 },
} satisfies Parameters;
const planter = {
  height: { type: 'range', label: 'Planter height', unit: ' m', min: 0.15, max: 2, step: 0.01, initial: 0.6 },
} satisfies Parameters;
const grass = {
  density: { type: 'range', label: 'Density', unit: ' blades/m²', min: 10, max: 480, step: 1, initial: 340 },
  seed: { type: 'range', label: 'Seed', min: 0, max: 65535, step: 1, initial: 1000 },
  windSpeed: { type: 'range', label: 'Wind speed', unit: ' m/s', min: 0, max: 30, step: 0.1, initial: 5 },
  windDirection: { type: 'range', label: 'Wind direction', unit: '°', min: 0, max: 360, step: 1, initial: 0 },
} satisfies Parameters;

export const definition: Definition = { id: 'landscaping', version, parameters: { ...extent, ...planter, ...grass } };
export const planterDefinition: Definition = { id: 'planter', version, parameters: { ...extent, ...planter } };
export const grassDefinition: Definition = { id: 'grass', version, parameters: { ...extent, ...grass } };
