import { agents } from './agents/index.ts';
import { createMantaModel, createOr04Model, createRescueModel } from './aircraft.ts';
import type { StudioModel } from './model.ts';

export interface Entry {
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
  { id: 'rescue-vtol', label: 'Rescue VTOL', title: 'Heavy Rescue VTOL', code: 'CONCEPT · SAR',
    views: ['aircraft', 'front', 'profile', 'top', 'rear'], create: createRescueModel },
  ...agents,
];
