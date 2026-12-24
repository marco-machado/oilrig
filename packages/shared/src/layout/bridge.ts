import { type BridgePart, buildBridge as drawBridge, type DoorId } from '@oilrig/bridge/definition';
import type { LayoutBuilder } from './builder.ts';
import { BRIDGE, TERRACE } from './dims.ts';
import type { Rect, Surface } from './types.ts';

/** What each part of the shell is to the simulation. */
const PHYSICS: Record<BridgePart, { collide?: boolean; surface?: Surface }> = {
  'bridge-floor': { surface: 'stone' },
  roof: {},
  fascia: { collide: false },
  'roof-column': { collide: true },
  'glass-wall': { surface: 'stone' },
  mullion: { collide: false },
  'glazing-channel': { collide: false },
};

/** Stable ids of the doors, in the order everyone lists them. */
const DOORS: Array<[DoorId, string, string]> = [
  ['southWest', 'door-south-1', 'South sliding door (west)'],
  ['southEast', 'door-south-2', 'South sliding door (east)'],
  ['north', 'door-north', 'North sliding door'],
  ['east', 'door-east', 'East sliding door'],
  ['west', 'door-west', 'West sliding door'],
];

export function buildBridge(b: LayoutBuilder) {
  const P = BRIDGE;
  const ceiling = P.floor + P.height;
  const o = P.overhang;
  const doors = drawBridge({
    box: (kind, center, size, finish) => void b.box(kind, center, size, finish, PHYSICS[kind]),
    tube: (kind, from, to, radius, finish) => b.tube(kind, from, to, radius, finish, PHYSICS[kind]),
  }, [(P.x0 + P.x1) / 2, P.floor, (P.z0 + P.z1) / 2]);
  for (const [door, id, name] of DOORS) {
    const { center, size, openOffset, outward } = doors[door];
    b.door({ id, name, center, size, openOffset, outward });
  }

  // Recessed downlights.
  for (let x = P.x0 + 2; x < P.x1; x += 4) {
    for (const z of [-9.5, -5, -0.5]) {
      b.light('downlight', [x, ceiling - 0.05, z], 0xffd2a0, 14, 7.5, true, { aim: [0, -1, 0], cone: 0.62 });
    }
  }

  // Corten planters with grass beds.
  const planters: Rect[] = [
    { x0: 9.5, x1: 20.5, z0: -13.8, z1: -12.8 },
    { x0: -27.6, x1: -26.6, z0: -11, z1: 1 },
    { x0: -17, x1: -15, z0: 8, z1: 10 },
    { x0: -3, x1: -1, z0: 10.5, z1: 12.5 },
    { x0: 13, x1: 15, z0: 8, z1: 10 },
    { x0: 25.4, x1: 26.4, z0: -12, z1: -4 },
    { x0: 25.4, x1: 26.4, z0: 4, z1: 12 },
  ];
  const ph = 0.6;
  for (const r of planters) {
    b.boxMinMax('planter', [r.x0, TERRACE.top, r.z0], [r.x1, TERRACE.top + ph, r.z1], 'corten', { surface: 'metal' });
    b.prop('grass', [(r.x0 + r.x1) / 2, TERRACE.top + ph - 0.04, (r.z0 + r.z1) / 2], {
      size: [r.x1 - r.x0 - 0.12, 0, r.z1 - r.z0 - 0.12],
    });
  }

  // Bollard lamps along the terrace.
  const bollards: Array<[number, number]> = [
    [-24, 15],
    [-12, 15],
    [0, 15],
    [12, 15],
    [24, 15],
    [-27, 4],
    [-27, -13.8],
    [9, -13.3],
    [21, -13.3],
    [9, 4],
    [26, -2.5],
    [26, 2.5],
  ];
  for (const [x, z] of bollards) {
    b.prop('bollard', [x, TERRACE.top, z]);
    b.light('deckLamp', [x, TERRACE.top + 0.75, z], 0xffcf96, 5, 5);
  }
  // Obstruction light on the roof corner.
  b.light('obstruction', [P.x1 + o - 0.3, ceiling + P.roofThickness + 0.3, P.z0 - o + 0.3], 0xff2010, 4, 6);

  // Zones.
  b.zone('bridge', 'indoor', [P.x0, P.floor - 0.2, P.z0], [P.x1, ceiling, P.z1]);
}
