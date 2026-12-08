import type { LayoutBuilder } from './builder.ts';
import { TENDER, TERRACE } from './dims.ts';

// Furniture for the terrace (the pavilion is left empty). Positions
// keep the walking routes clear (doorways and the terrace crossings); the
// walkability tests walk all of them with the furniture in place.

const DECK = TERRACE.top;
const NORTH = Math.PI; // front facing -z
const EAST = Math.PI / 2; // front facing +x
const WEST = -Math.PI / 2; // front facing -x

export function buildFurniture(b: LayoutBuilder) {
  // ---- Terrace: firepit lounge (three outdoor sofas).
  const fx = -9;
  const fz = 11.6;
  b.furniture.push({ id: 'firepit', kind: 'firepit', name: 'Firepit', position: [fx, DECK, fz], size: [1.3, 0.42, 1.3], rotationY: 0 });
  b.tube('firepit', [fx, DECK, fz], [fx, DECK + 0.42, fz], 0.65, 'steelGrey', { collide: true, render: false, surface: 'stone', object: 'firepit' });
  const lounge: Array<[string, string, number, number, number, number]> = [
    // Each sofa's front is 1.15 from the fire's edge (fire radius 0.65, sofa depth 0.9).
    ['lounge-sofa-south', 'Lounge sofa (south)', fx, fz + 2.25, NORTH, 2.6],
    ['lounge-sofa-west', 'Lounge sofa (west)', fx - 2.25, fz, EAST, 2.2],
    ['lounge-sofa-east', 'Lounge sofa (east)', fx + 2.25, fz, WEST, 2.2],
  ];
  for (const [id, name, x, z, rot, w] of lounge) {
    b.addFurniture(
      { id, kind: 'outdoor-sofa', name, position: [x, DECK, z], size: [w, 0.75, 0.9], rotationY: rot },
      [
        [0, 0, w, 0.9, 0, 0.4],
        [0, -0.34, w, 0.22, 0.4, 0.75],
      ],
      'soft',
    );
  }

  // ---- The tender moored at the boat landing.
  b.vessel({
    id: 'tender',
    kind: 'boat',
    name: 'Tender',
    position: [TENDER.x, 0, TENDER.z],
    size: [TENDER.length, TENDER.beam, TENDER.freeboard],
    rotationY: EAST,
  });
}
