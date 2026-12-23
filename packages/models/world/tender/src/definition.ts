import type { Definition } from '@oilrig/model-api';

const meters = (label: string, min: number, max: number, initial = 0) =>
  ({ type: 'range' as const, label, unit: ' m', min, max, initial, step: 0.01 });
const degrees = (label: string) =>
  ({ type: 'range' as const, label, unit: '°', min: -45, max: 45, initial: 0, step: 0.1 });

export const definition: Definition = {
  id: 'tender', version: '0.1.0',
  parameters: {
    length: meters('Hull length', 4, 9, 5.6),
    beam: meters('Hull beam', 1.4, 3, 1.8),
    freeboard: meters('Freeboard', 0.35, 1, 0.55),
    wetness: { type: 'range', label: 'Wetness', min: 0, max: 1, initial: 0, step: 0.01 },
    heave: meters('Heave', -15, 15), surgeX: meters('Surge X', -3, 3), surgeZ: meters('Surge Z', -3, 3),
    pitch: degrees('Pitch'), roll: degrees('Roll'), yaw: degrees('Yaw'),
    cameraDistance: meters('Camera distance', 0, 10000, 10),
  },
};
