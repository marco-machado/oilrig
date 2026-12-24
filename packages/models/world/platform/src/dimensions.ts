export interface Rect { x0: number; x1: number; z0: number; z1: number }

export const SEABED = -30;
export const BRIDGE_FOOTPRINT = { x0: -24, x1: 8, z0: -12, z1: 2 } as const;
/** Glass band above level guardrails, included in their collision height. */
export const RAIL_GUARD = 0.3;

export const DECK = { x0: -30, x1: 30, z0: -20, z1: 20, top: 20, thickness: 0.1 } as const;
export const GIRDER = { depth: 1.0, width: 0.5 } as const;
export const LEGS: ReadonlyArray<readonly [number, number]> = [
  [-21, -13],
  [21, -13],
  [-21, 13],
  [21, 13],
];
export const LEG_RADIUS = 1.25;
export const LEG_TOP = 18.9;
export const PILE_TOP = -21;
export const JACKET_LEVELS = [-2, -14, -27] as const;
export const SECONDARY_COLUMN_INSET = 3.5;

export const LOWER = {
  top: 16,
  outer: { x0: -26, x1: 26, z0: -19, z1: 18 } as Rect,
  inner: { x0: -23, x1: 23, z0: -14.8, z1: 15 } as Rect,
} as const;

export const TERRACE = { x0: -28, x1: 27, z0: -14.5, z1: 16, top: 20.05 } as const;

export const NORTH_STAIR = {
  xTop: 2.2,
  xBottom: -3.2,
  z0: -18.9,
  z1: -17.7,
  opening: { x0: -3.5, x1: 2.2, z0: -18.9, z1: -17.7 } as Rect,
} as const;

export const HELIPAD = { x0: 32, x1: 52, z0: -10, z1: 10, top: 20, net: 1.5 } as const;
export const GANGWAY = { x0: 30, x1: 32, z0: -3, z1: 3 } as const;

export const TOWER = {
  x0: -20,
  landing: 1.2,
  run: 3.51,
  laneA: [18.1, 19.3] as const,
  laneB: [19.4, 20.6] as const,
  top: 16,
  bottom: 3,
  flights: 5,
} as const;
export const TOWER_X1 = TOWER.x0 + TOWER.landing * 2 + TOWER.run;

export const LANDING = { x0: -22, x1: -9.6, z0: 18, z1: 23, top: 3 } as const;

export const RAIL_HEIGHT = 1.1;
/**
 * Panoramic glass elevator on the south side, from the boat landing up to the main deck.
 * The shaft stands on the landing; its door faces north at both stops.
 */
export const ELEVATOR = {
  x0: -13.8,
  x1: -10.8,
  z0: 20.4,
  z1: 22.6,
  /** Floor height of each stop: the boat landing, the main deck. */
  stops: [3, 20] as const,
  /**
   * The doorway. Four leaves, two a side, slide out of it into the pockets between the doorway
   * and the shaft's corners, so each pocket is at least a quarter of the doorway wide.
   */
  door: { x0: -13.3, x1: -11.3, height: 2.2 },
  /** How far the door portal (pilasters, header, the leaves' tracks) stands out from the north face. */
  portal: 0.18,
  head: 23.1,
} as const;
