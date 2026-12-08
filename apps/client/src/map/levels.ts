import { DIMS, type PlaceDef } from '@oilrig/shared/layout/index.ts';

/** The platform map's levels, top first. Shared by the 3D model, the flat plan and the page. */
export const levels = [
  { name: 'Main deck', minY: DIMS.DECK.top, ceiling: 25, center: [9, 13, 0], width: 104 },
  { name: 'Lower walkway', minY: DIMS.LOWER.top, ceiling: 17.65, center: [0, 11, 0], width: 84 },
  { name: 'Landing', minY: -Infinity, ceiling: 5, center: [-15.8, 2, 21], width: 30 },
];
export type Level = typeof levels[number];

/** The level a place is drawn on: the highest whose floor it stands on or above. */
export const levelOf = (place: PlaceDef) => levels.find(level => place.position[1] >= level.minY)!;

/** Callout endpoints in a 1000 × 670 frame, and a shorter name where one is needed. The other end follows the world position. */
export const labels: Record<string, [number, number, string?]> = {
  bedroom: [105, 206], kitchen: [544, 155], 'living-room': [175, 108],
  terrace: [570, 442], firepit: [171, 523], 'east-terrace': [678, 344],
  helipad: [762, 78], 'north-stair-top': [368, 54, 'North stair'],
  'elevator-deck': [425, 607, 'Elevator'], 'elevator-landing': [496, 105, 'Elevator'],
  'walkway-north': [300, 75, 'North walkway'], 'walkway-south': [692, 553, 'South walkway'],
  'walkway-east': [865, 221, 'East walkway'], 'walkway-west': [105, 365, 'West walkway'],
  'tower-top': [308, 609, 'Stair tower'], 'boat-landing': [246, 517],
};
