import { activeAircraft } from './aircraft.ts';
import { dimensions as bridge } from '@oilrig/bridge/definition';
import { dimensions } from '@oilrig/platform/definition';

export const {
  DECK, GIRDER, LEGS, LEG_RADIUS, LEG_TOP, PILE_TOP, JACKET_LEVELS, SECONDARY_COLUMN_INSET,
  LOWER, TERRACE, NORTH_STAIR, HELIPAD, GANGWAY, TOWER, TOWER_X1, LANDING, RAIL_HEIGHT, RAIL_GUARD,
} = dimensions;

export const BRIDGE = {
  ...dimensions.BRIDGE_FOOTPRINT,
  floor: TERRACE.top + bridge.step,
  height: bridge.height,
  roofThickness: bridge.roofThickness,
  overhang: bridge.overhang,
} as const;

/** The deployed aircraft, in body coordinates. The host supplies its pad and altitude limits. */
export const DRONE = {
  ...activeAircraft,
  pad: [(HELIPAD.x0 + HELIPAD.x1) / 2, HELIPAD.top, (HELIPAD.z0 + HELIPAD.z1) / 2] as const,
  /** Lowest the skids may go over open water: clear of the swell and its spray. Over a floor that takes both runners it lands. */
  minSeaAltitude: 10,
  maxAltitude: 600,
} as const;

export const ELEVATOR = {
  ...dimensions.ELEVATOR,
  stopNames: ['Boat landing', 'Main deck'] as const,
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
