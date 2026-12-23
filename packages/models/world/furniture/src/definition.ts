import type { Definition, Parameters } from '@oilrig/model-api';

const version = '0.1.0';
const sofa = {
  width: { type: 'range', label: 'Sofa width', unit: ' m', min: 1.2, max: 4, step: 0.01, initial: 2.6 },
  depth: { type: 'range', label: 'Sofa depth', unit: ' m', min: 0.65, max: 1.2, step: 0.01, initial: 0.9 },
  upholstery: { type: 'color', label: 'Upholstery', initial: '#e2ddd2' },
  wetness: { type: 'range', label: 'Wetness', min: 0, max: 1, step: 0.01, initial: 0 },
} satisfies Parameters;
const fire = {
  diameter: { type: 'range', label: 'Firepit diameter', unit: ' m', min: 0.6, max: 2.4, step: 0.01, initial: 1.3 },
  intensity: { type: 'range', label: 'Fire intensity', min: 0, max: 2, step: 0.01, initial: 1 },
  night: { type: 'range', label: 'Night lighting', min: 0, max: 1, step: 0.01, initial: 0 },
} satisfies Parameters;
const pit = {
  ...fire,
  height: { type: 'range', label: 'Firepit height', unit: ' m', min: 0.15, max: 0.8, step: 0.01, initial: 0.42 },
} satisfies Parameters;

export const definition: Definition = { id: 'furniture', version, parameters: { ...sofa, ...pit } };
export const sofaDefinition: Definition = { id: 'sofa', version, parameters: sofa };
export const firepitDefinition: Definition = { id: 'firepit', version, parameters: pit };
export const fireDefinition: Definition = { id: 'fire', version, parameters: fire };
