import type { Rect } from './types.ts';

// All key dimensions in one place. Proportions follow the reference image,
// with the main deck enlarged to 60 x 40 m.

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

export const PAVILION = {
  x0: -24,
  x1: 8,
  z0: -12,
  z1: 2,
  floor: 20.12,
  height: 3.2,
  roofThickness: 0.4,
  overhang: 2,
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
 * Colliding rails block this far above the handrail, so a jump plus an auto-step can't clear
 * them. The client draws the band as a glass strip with a slim cap.
 */
export const RAIL_GUARD = 0.3;

/**
 * The platform's passenger drone, the Manta: a two-seat electric multicopter, a glazed pod
 * between two pairs of ducted fans carried level with its shoulders (9.2 m across the fans,
 * 6.7 m of hull). This is the one description of the airframe: the colliders, the flight model,
 * the meshes and the tests all derive from it.
 * Body frame: x right, y up from the skids, z towards the tail (nose at -z).
 */
export const DRONE = {
  pad: [42, 20, 0] as const,
  /**
   * The fans on the right side, front then rear: hub centre and the radius the blades sweep.
   * The left side mirrors them in x. They stand at chest height, so nobody walks under them:
   * a parked drone is walked around.
   */
  fans: [
    { x: 3.0, y: 1.46, z: -1.3, radius: 1.325 },
    { x: 3.185, y: 1.46, z: 1.605, radius: 1.32 },
  ] as ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number; readonly radius: number }>,
  /** The ring round each fan: how far it stands out beyond the blades, and its height above and below their plane. */
  fanRim: { width: 0.112, height: 0.134 } as const,
  blades: 4,
  /** Revolutions per second the fans are drawn turning at, at hover rpm. */
  rotorHz: 4.14,
  /** Hull: nose and tail tips along z, widest half-width, roof and keel heights above the skids, the cabin floor. */
  body: { nose: -3.32, tail: 3.34, halfWidth: 1.18, roof: 2.22, belly: 0.4, floor: 0.611 } as const,
  /**
   * The two runners it stands on: how far each is from the centre line, and the ends (z) of the
   * flat patch it bears on. The hull reaches 1.6 m beyond them at each end and 0.4 m to each side.
   */
  skids: { x: 0.802, front: -1.7, back: 1.6 } as const,
  /** Nobody may stand this close to the pad centre while it lands: its fans reach 5 m out. */
  clearRadius: 7,
  /** Seats in the body frame (cushion top): the pilot on the left, the passenger on the right. */
  seats: [
    [-0.455, 0.97, -0.69],
    [0.455, 0.97, -0.69],
  ] as ReadonlyArray<readonly [number, number, number]>,
  /** Eye height above the seat cushion. */
  seatedEye: 0.78,
  /** Resting view pitch when boarding, in radians below the horizon. */
  boardingPitch: -0.08,
  /** Hips above the feet of a seated avatar (its root sits this far below the cushion). */
  seatedHips: 0.87,
  /** Flight envelope (pilot input). */
  maxSpeed: 30,
  maxClimb: 7,
  maxDescent: 5,
  maxYawRate: 1.5,
  /** Lowest the skids may go over open water: clear of the swell and its spray. Over a floor that takes both runners it lands. */
  minSeaAltitude: 10,
  maxAltitude: 600,
} as const;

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
  stopNames: ['Boat landing', 'Main deck'] as const,
  /**
   * The doorway. Four leaves, two a side, slide out of it into the pockets between the doorway
   * and the shaft's corners, so each pocket is at least a quarter of the doorway wide.
   */
  door: { x0: -13.3, x1: -11.3, height: 2.2 },
  /** How far the door portal (pilasters, header, the leaves' tracks) stands out from the north face. */
  portal: 0.18,
  head: 23.1,
  speed: 2.0,
  accel: 0.8,
  doorMs: 1600,
  /** Doors stay open at least this long after arriving. */
  dwellMs: 3000,
} as const;

/**
 * The tender moored along the south edge of the boat landing, its tube against the fenders.
 * Beam is the hull's; the inflatable tube adds 0.29 a side (2.38 overall). Freeboard is the
 * height of the hull side amidships, under the tube (whose top is 0.29 higher).
 */
export const TENDER = { x: -15.5, z: 24.8, length: 5.6, beam: 1.8, freeboard: 0.55 } as const;
