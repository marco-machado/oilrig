import { Structure, rectsOverlap, subtractRects, type Rect } from '@oilrig/geometry/structure';
import type { Vec3 } from '@oilrig/geometry';
import {
  GANGWAY,
  DECK,
  ELEVATOR,
  GIRDER,
  HELIPAD,
  JACKET_LEVELS,
  LANDING,
  LEG_RADIUS,
  LEG_TOP,
  LEGS,
  LOWER,
  NORTH_STAIR,
  PILE_TOP,
  RAIL_HEIGHT,
  SECONDARY_COLUMN_INSET,
  TERRACE,
  TOWER,
  TOWER_X1,
} from './dimensions.ts';

const sign = (v: number) => (v < 0 ? -1 : 1);
const seabed = -30;

/** Jacket: legs, piles, secondary columns and underwater bracing. */
function jacket(b: Structure) {
  for (const [x, z] of LEGS) {
    b.tube('leg', [x, PILE_TOP, z], [x, LEG_TOP, z], LEG_RADIUS, 'steelYellow');
    b.tube('pile-sleeve', [x, seabed - 1, z], [x, PILE_TOP + 0.6, z], LEG_RADIUS + 0.25, 'steelDark');
    const sx = x - sign(x) * SECONDARY_COLUMN_INSET;
    b.tube('column', [sx, -27, z], [sx, LOWER.top - 0.45, z], 0.6, 'steelYellow');
    b.tube('pile-sleeve', [sx, seabed - 1, z], [sx, -26.4, z], 0.78, 'steelDark');
  }
  const corner = (i: number, y: number): Vec3 => [LEGS[i][0], y, LEGS[i][1]];
  // faces: 0-1 north, 2-3 south, 0-2 west, 1-3 east
  const faces = [
    [0, 1],
    [2, 3],
    [0, 2],
    [1, 3],
  ] as const;
  for (const y of JACKET_LEVELS) {
    for (const [i, j] of faces) b.tube('horizontal-brace', corner(i, y), corner(j, y), 0.45);
  }
  // plan diagonals at the middle level
  b.tube('plan-brace', corner(0, -14), corner(3, -14), 0.35);
  b.tube('plan-brace', corner(1, -14), corner(2, -14), 0.35);
  // X bracing on every face between consecutive levels
  for (let l = 0; l < JACKET_LEVELS.length - 1; l++) {
    const yu = JACKET_LEVELS[l];
    const yl = JACKET_LEVELS[l + 1];
    for (const [i, j] of faces) {
      b.tube('x-brace', corner(i, yu), corner(j, yl), 0.4);
      b.tube('x-brace', corner(j, yu), corner(i, yl), 0.4);
    }
  }
  // Knee braces from the legs out to the deck edges (pass under the walkway).
  for (const [x, z] of LEGS) {
    b.tube('deck-strut', [x, 6, z], [sign(x) * (DECK.x1 - 0.2), LEG_TOP, z], 0.32);
    b.tube('deck-strut', [x, 6, z], [x, LEG_TOP, sign(z) * (DECK.z1 - 0.2)], 0.32);
  }
}

/** Lower beam-level walkway ring, its framing and the truss up to the main deck. */
function lowerLevel(b: Structure) {
  const { outer, inner, top } = LOWER;
  const beamTop = top - 0.05;
  // Grating ring.
  b.slab('walkway', outer, [inner], top, 0.05, 'grating');
  // Ring edge beams.
  const edge = (r: Rect, d: number) => {
    const y = beamTop - d / 2;
    b.beam('walkway-edge', [r.x0, y, r.z0], [r.x1, y, r.z0], d, 0.25);
    b.beam('walkway-edge', [r.x0, y, r.z1], [r.x1, y, r.z1], d, 0.25);
    b.beam('walkway-edge', [r.x0, y, r.z0], [r.x0, y, r.z1], d, 0.25);
    b.beam('walkway-edge', [r.x1, y, r.z0], [r.x1, y, r.z1], d, 0.25);
  };
  edge(outer, 0.4);
  edge(inner, 0.4);
  // Outriggers across the walkway, tied back to the leg-line beams.
  for (let x = -24; x <= 24; x += 4) {
    b.beam('outrigger', [x, beamTop - 0.15, outer.z0], [x, beamTop - 0.15, -13], 0.3, 0.2);
    b.beam('outrigger', [x, beamTop - 0.15, 13], [x, beamTop - 0.15, outer.z1], 0.3, 0.2);
  }
  for (let z = -12; z <= 12; z += 4) {
    b.beam('outrigger', [outer.x0, beamTop - 0.15, z], [-21, beamTop - 0.15, z], 0.3, 0.2);
    b.beam('outrigger', [21, beamTop - 0.15, z], [outer.x1, beamTop - 0.15, z], 0.3, 0.2);
  }
  // Hangers from the main deck down to the walkway outer edge.
  const hang = (x: number, z: number) => b.tube('hanger', [x, beamTop - 0.4, z], [x, LEG_TOP, z], 0.14);
  for (let x = -26; x <= 26; x += 6.5) {
    hang(x, outer.z0);
    if (x < TOWER.x0 - 0.5 || x > TOWER_X1 + 0.5) hang(x, outer.z1);
  }
  for (let z = -12.5; z <= 12.5; z += 6.25) {
    hang(outer.x0, z);
    hang(outer.x1, z);
  }
  // Rails: outer ring with a gap at the stair tower, and the inner ring.
  const y = top;
  b.rail('walkway-rail', [
    [TOWER.x0 + TOWER.landing, y, outer.z1],
    [outer.x1, y, outer.z1],
    [outer.x1, y, outer.z0],
    [outer.x0, y, outer.z0],
    [outer.x0, y, outer.z1],
    [TOWER.x0, y, outer.z1],
  ]);
  b.rail('walkway-rail', [
    [inner.x0, y, inner.z0],
    [inner.x1, y, inner.z0],
    [inner.x1, y, inner.z1],
    [inner.x0, y, inner.z1],
    [inner.x0, y, inner.z0],
  ]);
}

function truss(b: Structure) {
  const beamTop = LOWER.top - 0.05;
  // Leg-line beams (truss bottom chords).
  for (const z of [-13, 13]) b.beam('lower-beam', [-21, beamTop - 0.4, z], [21, beamTop - 0.4, z], 0.8, 0.4);
  for (const x of [-21, 21]) b.beam('lower-beam', [x, beamTop - 0.4, -13], [x, beamTop - 0.4, 13], 0.8, 0.4);
  // Warren trusses between the lower beams and the deck girders on the leg lines.
  const yb = beamTop;
  const yt = LEG_TOP;
  const xs = [-21, -14, -7, 0, 7, 14, 21];
  for (const z of [-13, 13]) {
    xs.forEach((x, i) => {
      if (Math.abs(x) !== 21) b.tube('truss-post', [x, yb, z], [x, yt, z], 0.22);
      if (i < xs.length - 1) {
        const up = i % 2 === 0;
        b.tube('truss-diagonal', [x, up ? yb : yt, z], [xs[i + 1], up ? yt : yb, z], 0.2);
      }
    });
  }
  const zs = [-13, -6.5, 0, 6.5, 13];
  for (const x of [-21, 21]) {
    zs.forEach((z, i) => {
      if (Math.abs(z) !== 13) b.tube('truss-post', [x, yb, z], [x, yt, z], 0.22);
      if (i < zs.length - 1) {
        const up = i % 2 === 0;
        b.tube('truss-diagonal', [x, up ? yb : yt, z], [x, up ? yt : yb, zs[i + 1]], 0.2);
      }
    });
  }
}

/** Main deck girders, beams and the uncovered grating around the terrace. */
function mainDeck(b: Structure) {
  const deckRect: Rect = { x0: DECK.x0, x1: DECK.x1, z0: DECK.z0, z1: DECK.z1 };
  const terrace: Rect = { x0: TERRACE.x0, x1: TERRACE.x1, z0: TERRACE.z0, z1: TERRACE.z1 };
  b.slab('deck', deckRect, [terrace, NORTH_STAIR.opening], DECK.top, DECK.thickness, 'grating');

  const gy = DECK.top - DECK.thickness - GIRDER.depth / 2;
  for (const z of [-13, 13]) b.beam('girder', [DECK.x0, gy, z], [DECK.x1, gy, z], GIRDER.depth, GIRDER.width);
  for (const x of [-21, 21]) b.beam('girder', [x, gy, DECK.z0], [x, gy, DECK.z1], GIRDER.depth, GIRDER.width);
  const ey = DECK.top - DECK.thickness - 0.3;
  b.beam('edge-beam', [DECK.x0, ey, DECK.z0], [DECK.x1, ey, DECK.z0], 0.6, 0.3);
  b.beam('edge-beam', [DECK.x0, ey, DECK.z1], [DECK.x1, ey, DECK.z1], 0.6, 0.3);
  b.beam('edge-beam', [DECK.x0, ey, DECK.z0], [DECK.x0, ey, DECK.z1], 0.6, 0.3);
  b.beam('edge-beam', [DECK.x1, ey, DECK.z0], [DECK.x1, ey, DECK.z1], 0.6, 0.3);
  // Secondary beams run north-south and stop short of the deck openings.
  const holes: Rect[] = [NORTH_STAIR.opening];
  for (let x = DECK.x0 + 3; x < DECK.x1; x += 3) {
    if (Math.abs(Math.abs(x) - 21) < 0.5) continue;
    const strip: Rect = { x0: x - 0.15, x1: x + 0.15, z0: DECK.z0, z1: DECK.z1 };
    const blocking = holes.filter((h) => rectsOverlap(strip, h));
    for (const seg of subtractRects(strip, blocking)) {
      b.beam('deck-beam', [x, ey, seg.z0], [x, ey, seg.z1], 0.6, 0.25);
    }
  }
  // Perimeter rail with openings on the east edge for the helipad gangway and on the south
  // edge for the elevator (as wide as its shaft).
  const y = DECK.top;
  b.rail('deck-rail', [
    [DECK.x1, y, GANGWAY.z1],
    [DECK.x1, y, DECK.z1],
    [ELEVATOR.x1, y, DECK.z1],
  ]);
  b.rail('deck-rail', [
    [ELEVATOR.x0, y, DECK.z1],
    [DECK.x0, y, DECK.z1],
    [DECK.x0, y, DECK.z0],
    [DECK.x1, y, DECK.z0],
    [DECK.x1, y, GANGWAY.z0],
  ]);
}

/** Stair from the main deck down to the north walkway. */
function northStair(b: Structure) {
  const zc = (NORTH_STAIR.z0 + NORTH_STAIR.z1) / 2;
  const w = NORTH_STAIR.z1 - NORTH_STAIR.z0;
  b.stair('stair', [NORTH_STAIR.xBottom, LOWER.top, zc], [NORTH_STAIR.xTop, DECK.top, zc], w, 21);
  const { x0, x1, z0, z1 } = NORTH_STAIR.opening;
  // Visible rails: around the opening on the deck, and along both stair sides.
  b.rail('opening-rail', [[x1, DECK.top, z1], [x0, DECK.top, z1], [x0, DECK.top, z0], [x1, DECK.top, z0]], { glass: false });
  for (const z of [z0 + 0.05, z1 - 0.05]) {
    b.rail('stair-rail', [[NORTH_STAIR.xBottom, LOWER.top, z], [NORTH_STAIR.xTop, DECK.top, z]], { glass: false });
  }
}

/** Switchback stair tower from the walkway down to the boat landing. */
function stairTower(b: Structure) {
  const { x0, landing, run, laneA, laneB, top, bottom, flights } = TOWER;
  const drop = (top - bottom) / flights;
  const xa = x0 + landing; // west end of the flights
  const xb = xa + run; // east end of the flights
  const zA = (laneA[0] + laneA[1]) / 2;
  const zB = (laneB[0] + laneB[1]) / 2;
  const width = laneA[1] - laneA[0];
  for (let i = 0; i < flights; i++) {
    const yTop = top - drop * i;
    const yBot = yTop - drop;
    if (i % 2 === 0) {
      b.stair('tower-stair', [xb, yBot, zA], [xa, yTop, zA], width, 14);
    } else {
      b.stair('tower-stair', [xa, yBot, zB], [xb, yTop, zB], width, 14);
    }
    // Landing at the far end of this flight (the last one is the boat landing).
    if (i < flights - 1) {
      const lx0 = i % 2 === 0 ? xb : x0;
      b.boxMinMax('tower-landing', [lx0, yBot - 0.1, laneA[0]], [lx0 + landing, yBot, laneB[1]], 'grating');
    }
  }
  // Top landing joins the walkway.
  b.boxMinMax('tower-landing', [x0, top - 0.1, LOWER.outer.z1 - 0.05], [xa, top, laneB[1]], 'grating');
  // Frame posts and visible rails.
  for (const x of [x0, xa, xb, TOWER_X1]) {
    for (const z of [laneA[0], laneB[1]]) b.tube('tower-post', [x, bottom, z], [x, top + 1.2, z], 0.1);
  }
  for (let i = 0; i < flights; i++) {
    const yTop = top - drop * i;
    const yBot = yTop - drop;
    const lane = i % 2 === 0 ? laneA : laneB;
    const [xs, xe] = i % 2 === 0 ? [xb, xa] : [xa, xb];
    for (const z of [lane[0] + 0.04, lane[1] - 0.04]) {
      b.rail('tower-rail', [[xs, yBot, z], [xe, yTop, z]], { glass: false });
    }
  }
  for (let i = 0; i <= flights; i++) {
    const y = top - drop * i;
    const atWest = i % 2 === 0;
    const lx = atWest ? x0 : TOWER_X1;
    if (i === flights) break;
    b.rail('tower-rail', [[lx, y, laneA[0] + (i === 0 ? 0 : 0.04)], [lx, y, laneB[1] - 0.04]], { glass: false });
    b.rail('tower-rail', [[atWest ? x0 : xb, y, laneB[1] - 0.04], [atWest ? xa : TOWER_X1, y, laneB[1] - 0.04]], {
      glass: false,
    });
  }
}

/** Boat landing at the waterline. */
function waterline(b: Structure) {
  const L = LANDING;
  // The elevator shaft stands in a cut-out: the car's floor comes down level with the grating,
  // so the grating does not run on under it.
  const shaft: Rect = { x0: ELEVATOR.x0, x1: ELEVATOR.x1, z0: ELEVATOR.z0, z1: ELEVATOR.z1 };
  b.slab('boat-landing', { x0: L.x0, x1: L.x1, z0: L.z0, z1: L.z1 }, [shaft], L.top, 0.15, 'grating');
  b.beam('landing-beam', [L.x0, L.top - 0.45, L.z1], [L.x1, L.top - 0.45, L.z1], 0.6, 0.3);
  b.beam('landing-beam', [L.x0, L.top - 0.45, L.z0], [L.x1, L.top - 0.45, L.z0], 0.6, 0.3);
  b.rail('landing-rail', [
    [L.x1, L.top, L.z0],
    [L.x0, L.top, L.z0],
    [L.x0, L.top, L.z1],
    [L.x1, L.top, L.z1],
    [L.x1, L.top, L.z0],
  ]);
  // Support piles and ties back to the south-west leg.
  for (const [x, z] of [
    [L.x0 + 0.5, L.z1 - 0.5],
    [L.x1 - 0.5, L.z1 - 0.5],
    [L.x0 + 0.5, L.z0 + 0.5],
    [L.x1 - 0.5, L.z0 + 0.5],
  ] as const) {
    b.tube('landing-pile', [x, seabed - 1, z], [x, L.top - 0.15, z], 0.45);
  }
  b.tube('landing-tie', [LEGS[2][0], L.top - 0.5, LEGS[2][1]], [L.x0 + 0.5, L.top - 0.5, L.z0 + 0.5], 0.3);
  b.tube('landing-tie', [LEGS[2][0], L.top - 0.5, LEGS[2][1]], [L.x1 - 0.5, L.top - 0.5, L.z0 + 0.5], 0.3);
}

/** Glass elevator shaft standing on the boat landing, reaching up past the main deck edge. */
function elevator(b: Structure) {
  const E = ELEVATOR;
  const [low, high] = E.stops;
  const top = E.head - 0.35;
  const t = 0.03;
  const dh = E.door.height;
  const glass = (min: Vec3, max: Vec3) => b.boxMinMax('elevator-shaft', min, max, 'glassThin');
  glass([E.x0 - t, low, E.z0], [E.x0 + t, top, E.z1]);
  glass([E.x1 - t, low, E.z0], [E.x1 + t, top, E.z1]);
  glass([E.x0, low, E.z1 - t], [E.x1, top, E.z1 + t]);
  // North face: door openings at both stops.
  glass([E.x0, low, E.z0 - t], [E.door.x0, top, E.z0 + t]);
  glass([E.door.x1, low, E.z0 - t], [E.x1, top, E.z0 + t]);
  glass([E.door.x0, low + dh, E.z0 - t], [E.door.x1, high, E.z0 + t]);
  glass([E.door.x0, high + dh, E.z0 - t], [E.door.x1, top, E.z0 + t]);
  // The pit under the car, in the landing's cut-out: dark like the frame, so that with the car
  // away it reads as the bottom of the shaft (rusting steel there looked like a pool).
  b.boxMinMax('elevator-pit', [E.x0, low - 0.45, E.z0], [E.x1, low - 0.35, E.z1], 'mullion');
  for (const [x0, x1, z0, z1] of [
    [E.x0, E.x1, E.z0 - 0.04, E.z0 + 0.04],
    [E.x0, E.x1, E.z1 - 0.04, E.z1 + 0.04],
    [E.x0 - 0.04, E.x0 + 0.04, E.z0, E.z1],
    [E.x1 - 0.04, E.x1 + 0.04, E.z0, E.z1],
  ] as const) {
    b.boxMinMax('elevator-pit', [x0, low - 0.45, z0], [x1, low - 0.012, z1], 'mullion');
  }
  // Head with the machinery, corner posts and frame rings. The rings are spaced so that one
  // runs at the head of each door, where the north side's is the portal's header.
  b.boxMinMax('elevator-head', [E.x0 - 0.12, top, E.z0 - 0.12], [E.x1 + 0.12, E.head, E.z1 + 0.12], 'mullion');
  for (const x of [E.x0, E.x1]) for (const z of [E.z0, E.z1]) b.tube('elevator-post', [x, low - 0.45, z], [x, top, z], 0.075, 'mullion');
  const rings = 6;
  for (let k = 0; k <= rings; k++) {
    const yy = low + dh + ((high - low) * k) / rings;
    const h = 0.08;
    if (k > 0 && k < rings) b.boxMinMax('elevator-frame', [E.x0 - 0.06, yy, E.z0 - 0.06], [E.x1 + 0.06, yy + h, E.z0 + 0.06], 'mullion');
    b.boxMinMax('elevator-frame', [E.x0 - 0.06, yy, E.z1 - 0.06], [E.x1 + 0.06, yy + h, E.z1 + 0.06], 'mullion');
    b.boxMinMax('elevator-frame', [E.x0 - 0.06, yy, E.z0], [E.x0 + 0.06, yy + h, E.z1], 'mullion');
    b.boxMinMax('elevator-frame', [E.x1 - 0.06, yy, E.z0], [E.x1 + 0.06, yy + h, E.z1], 'mullion');
  }
  // Door portals at both stops: a pilaster at each corner, a header over them and a sill. The
  // leaves (drawn by the elevator assembly) slide between the pilasters, in front of the glass.
  const pz = E.z0 - E.portal;
  for (const sy of E.stops) {
    b.boxMinMax('elevator-frame', [E.x0 - 0.09, sy, pz], [E.x0 + 0.05, sy + dh, E.z0], 'mullion');
    b.boxMinMax('elevator-frame', [E.x1 - 0.05, sy, pz], [E.x1 + 0.09, sy + dh, E.z0], 'mullion');
    b.boxMinMax('elevator-frame', [E.x0 - 0.09, sy + dh, pz], [E.x1 + 0.09, sy + dh + 0.24, E.z0 + 0.06], 'mullion');
    b.boxMinMax('elevator-sill', [E.x0 + 0.05, sy - 0.03, pz], [E.x1 - 0.05, sy + 0.006, E.z0 - 0.005], 'steelGray');
  }
}

function topGangway(b: Structure) {
  const E = ELEVATOR;
  const high = E.stops[1];
  const pz = E.z0 - E.portal;
  // Gangway from the deck edge to the top door, as wide as the shaft, with a cheek plate at each
  // side from the end of the deck rail to the portal.
  b.boxMinMax('elevator-gangway', [E.x0, high - 0.1, DECK.z1 - 0.15], [E.x1, high, E.z0], 'grating');
  for (const x of [E.x0, E.x1]) {
    b.boxMinMax('elevator-cheek', [x - 0.02, high, DECK.z1 - 0.03], [x + 0.02, high + RAIL_HEIGHT, pz], 'mullion');
  }
  // Brackets tying the shaft back to the deck edge beam.
  for (const x of [E.x0 + 0.1, E.x1 - 0.1]) b.beam('elevator-bracket', [x, high - 0.45, DECK.z1 - 0.2], [x, high - 0.45, E.z0], 0.3, 0.2, 'steelDark');
}

function padGangway(b: Structure) {
  b.boxMinMax('gangway', [GANGWAY.x0, DECK.top - 0.1, GANGWAY.z0], [GANGWAY.x1, DECK.top, GANGWAY.z1], 'grating');
  b.rail('gangway-rail', [[GANGWAY.x0, DECK.top, GANGWAY.z0], [GANGWAY.x1, DECK.top, GANGWAY.z0]]);
  b.rail('gangway-rail', [[GANGWAY.x0, DECK.top, GANGWAY.z1], [GANGWAY.x1, DECK.top, GANGWAY.z1]]);
}

/** East cantilever and landing surface. */
function helipad(b: Structure) {
  const H = HELIPAD;
  b.boxMinMax('helideck', [H.x0, H.top - 0.25, H.z0], [H.x1, H.top, H.z1], 'helideck');
  const by = H.top - 0.25 - 0.4;
  for (const z of [-10, -5, 0, 5, 10]) b.beam('helideck-beam', [21, by, z], [H.x1, by, z], 0.8, 0.35);
  for (let x = H.x0; x <= H.x1; x += 5) b.beam('helideck-beam', [x, by, H.z0], [x, by, H.z1], 0.8, 0.3);
  for (const [lx, lz] of LEGS.filter(([x]) => x > 0)) {
    const zt = sign(lz) * 9.5;
    b.tube('helideck-strut', [lx, 4, lz], [40, by - 0.3, zt], 0.35);
    b.tube('helideck-strut', [lx, 4, lz], [50, by - 0.3, zt], 0.3);
  }
}

function safetyNet(b: Structure) {
  const H = HELIPAD;
  // Safety nets (walkable shelf) with an outer stop.
  const n = H.net;
  const ny = H.top - 0.08;
  const shelves: Rect[] = [
    { x0: H.x0, x1: H.x1, z0: H.z0 - n, z1: H.z0 },
    { x0: H.x0, x1: H.x1, z0: H.z1, z1: H.z1 + n },
    { x0: H.x1, x1: H.x1 + n, z0: H.z0 - n, z1: H.z1 + n },
    { x0: H.x0 - n, x1: H.x0, z0: H.z0 - n, z1: GANGWAY.z0 },
    { x0: H.x0 - n, x1: H.x0, z0: GANGWAY.z1, z1: H.z1 + n },
  ];
  for (const r of shelves) b.boxMinMax('safety-net', [r.x0, ny - 0.04, r.z0], [r.x1, ny, r.z1], 'net');
  const ox0 = H.x0 - n;
  const ox1 = H.x1 + n;
  const oz0 = H.z0 - n;
  const oz1 = H.z1 + n;
  const stop = 1.2;
  // The stop is drawn as a rail round the net's outer edge, as high as it blocks.
  b.rail('net-rail', [[ox0, ny, GANGWAY.z0], [ox0, ny, oz0], [ox1, ny, oz0], [ox1, ny, oz1], [ox0, ny, oz1], [ox0, ny, GANGWAY.z1]], { height: stop, glass: false });
  // Net frame tubes.
  b.tube('net-frame', [ox0, ny, oz0], [ox1, ny, oz0], 0.04, 'steelGray');
  b.tube('net-frame', [ox0, ny, oz1], [ox1, ny, oz1], 0.04, 'steelGray');
  b.tube('net-frame', [ox1, ny, oz0], [ox1, ny, oz1], 0.04, 'steelGray');
  b.tube('net-frame', [ox0, ny, oz0], [ox0, ny, GANGWAY.z0], 0.04, 'steelGray');
  b.tube('net-frame', [ox0, ny, GANGWAY.z1], [ox0, ny, oz1], 0.04, 'steelGray');
}

/** Cutout for the separate Bridge floor, expressed in platform coordinates. */
function terrace(b: Structure) {
  b.slab('terrace', TERRACE, [{ x0: -24, x1: 8, z0: -12, z1: 2 }], TERRACE.top, 0.15, 'teak');
}

export const drawings = {
  jacket, truss, deck: mainDeck, terrace, walkway: lowerLevel, stairs: northStair,
  'stair-tower': stairTower, 'boat-landing': waterline, 'elevator-shaft': elevator,
  helipad, 'safety-net': safetyNet, padGangway, topGangway,
};
