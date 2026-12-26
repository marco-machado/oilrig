import type { Definition } from '@oilrig/model-api';
import { definition as manta } from '@oilrig/manta/definition';
import { definition as or04 } from '@oilrig/or-04/definition';
import { definition as rescue } from '@oilrig/rescue-vtol/definition';
import { definition as platform } from '@oilrig/platform/definition';
import { definition as particles } from '@oilrig/particle-effects/definition';
import { characters } from './characters.ts';
import { createMantaModel, createOr04Model, createRescueModel } from './aircraft.ts';
import { createParticleEffectsModel } from './environment.ts';
import { createPlatformModel } from './world.ts';
import type { StudioModel } from './model.ts';

export interface Entry extends Definition {
  label: string;
  title: string;
  code: string;
  shortTitle?: string;
  fallback?: Record<string, string>;
  views: string[];
  create: () => StudioModel;
}

/** The first entry opens by default. */
export const catalog: Entry[] = [
  { ...manta, label: 'Manta', title: 'Manta', code: 'TWO SEATS',
    views: ['aircraft', 'cabin', 'pilot', 'passenger', 'seating', 'cutaway', 'aft'], create: createMantaModel },
  { ...or04, label: 'OR-04', title: 'OR-04 air taxi', code: 'ARCHIVE · FOUR SEATS', shortTitle: 'OR-04',
    fallback: { passenger: 'pilot', aft: 'aircraft' }, views: ['aircraft', 'cabin', 'pilot', 'seating', 'cutaway'], create: createOr04Model },
  { ...rescue, label: 'Rescue VTOL', title: 'Heavy Rescue VTOL', code: 'CONCEPT · SAR',
    views: ['aircraft', 'front', 'profile', 'top', 'rear'], create: createRescueModel },
  ...characters,
  { ...platform, label: 'Platform', title: 'Offshore platform', code: 'WORLD · STRUCTURE', shortTitle: 'Platform',
    views: ['platform', 'front', 'top', 'elevator', 'jacket'], create: createPlatformModel },
  { ...particles, label: 'Rain and spray', title: 'Rain and rotor spray', code: 'ENVIRONMENT · PARTICLES', shortTitle: 'Rain and spray',
    views: ['effects', 'rain', 'splashes', 'spray'], create: createParticleEffectsModel },
];
