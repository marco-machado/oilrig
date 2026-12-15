import type { Definition, XYZ } from '@oilrig/model-api';
import { OR04 } from './dims.ts';

export { OR04 };

export interface DronePose {
  position: XYZ;
  velocity: XYZ;
  yaw: number;
  pitch: number;
  roll: number;
  rotor: number;
}

export const definition: Definition = {
  id: 'or-04', version: '0.1.0',
  parameters: {
    design: { type: 'select', label: 'Cabin', initial: 'pearl', options: [
      { value: 'original', label: 'Original' }, { value: 'pearl', label: 'Pearl' },
    ] },
    rotorRpm: { type: 'range', label: 'Rotor speed', min: 0, max: OR04.rotorHz * 60, step: 1, initial: 0, unit: ' rpm' },
  },
};
