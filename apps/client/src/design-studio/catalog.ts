import { agents } from './agents/index.ts';
import type { Object3D, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { createMantaModel, createOr04Model } from './aircraft.ts';

export interface StudioModel {
  group: Object3D;
  // Position the camera and return an orbit target, or null for a fixed eye.
  frame(view: string, camera: PerspectiveCamera): Vector3 | null;
  reference?(view: string): { src: string; title: string };
  variant?(value: string): void;
  pose?(time: number, movement: number, travelTime: number): void;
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

/** The first entry is what opens: the aircraft the game flies. The OR-04 is the one it replaced. */
export const catalog: Entry[] = [
  { id: 'manta', label: 'Manta', title: 'Manta', code: 'IN GAME · TWO SEATS',
    views: ['aircraft', 'cabin', 'pilot', 'passenger', 'seating', 'cutaway', 'aft'], create: createMantaModel },
  { id: 'or-04', label: 'OR-04', title: 'OR-04 air taxi', code: 'ARCHIVE · FOUR SEATS', shortTitle: 'OR-04',
    fallback: { passenger: 'pilot', aft: 'aircraft' }, views: ['aircraft', 'cabin', 'pilot', 'seating', 'cutaway'], create: createOr04Model },
  ...agents,
];
