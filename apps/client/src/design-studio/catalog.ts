import type { Object3D, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { createDroneModel, createMantaModel } from './aircraft.ts';

export interface StudioModel {
  group: Object3D;
  // Position the camera and return an orbit target, or null for a fixed eye.
  frame(view: string, camera: PerspectiveCamera): Vector3 | null;
  reference?(view: string): { src: string; title: string };
  variant?(value: string): void;
  animate?(dt: number, speed: number): void;
  update?(exposure: number, night: boolean): void;
  inspect?: object;
}

interface Entry {
  id: string;
  label: string;
  title: string;
  code: string;
  shortTitle?: string;
  fallback?: Record<string, string>;
  views: string[];
  create: () => StudioModel;
}

export const catalog: Entry[] = [
  { id: 'drone', label: 'Drone', title: 'Passenger drone', code: 'OR-04', shortTitle: 'OR-04', fallback: { passenger: 'pilot' },
    views: ['aircraft', 'cabin', 'pilot', 'seating', 'cutaway'], create: createDroneModel },
  { id: 'manta', label: 'Manta', title: 'Manta', code: 'TWO SEATS',
    views: ['aircraft', 'cabin', 'pilot', 'passenger', 'seating', 'cutaway', 'aft'], create: createMantaModel },
];
