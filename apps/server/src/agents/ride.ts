import { DIMS, type ElevatorPose, type Vec3 } from '@oilrig/shared';

// A move_to that rides the elevator between the boat landing and the main deck: the stages
// of the ride, and the pure helpers that place them. Agent steps through the stages.

export type Stop = 0 | 1;

/**
 * to-button: walking to the call button at `from`. calling: standing there, asking for the car.
 * boarding: walking into the car standing open at `from`. riding: standing in the car, asking
 * for `to`. leaving: walking out at `to` to the move's target.
 */
export type RideStage = 'to-button' | 'calling' | 'boarding' | 'riding' | 'leaving';

export interface Ride {
  from: Stop;
  to: Stop;
  stage: RideStage;
  /** The agent's clock (ms) when the stage began. */
  since: number;
  /** The agent's clock (ms) when it last asked for the car. */
  called: number;
}

/** How long an agent waits for the car to stand open where it wants it, at the button or inside, before it gives up. */
export const RIDE_WAIT_MS = 90_000;
/** How often it asks again while it waits: the car's controller keeps one call at a time, so another may replace it. */
export const CALL_EVERY_MS = 1000;

/** The stop whose floor is nearer a height. */
export function nearestStop(y: number): Stop {
  const { stops } = DIMS.ELEVATOR;
  return Math.abs(y - stops[0]) < Math.abs(y - stops[1]) ? 0 : 1;
}

/** Where to stand in the car with its floor at `y`: the middle, a step back from the doors. */
export function carPoint(y: number): Vec3 {
  const { x0, x1, z0, z1 } = DIMS.ELEVATOR;
  return [(x0 + x1) / 2, y, (z0 + z1) / 2 + 0.2];
}

/** Whether the car stands at `stop` with its doors open or opening, so one can walk in or out. */
export function standsOpen(car: ElevatorPose, stop: Stop): boolean {
  return car.stop === stop && (car.phase === 'open' || car.phase === 'opening');
}

export function stopName(stop: Stop) {
  return DIMS.ELEVATOR.stopNames[stop].toLowerCase();
}
