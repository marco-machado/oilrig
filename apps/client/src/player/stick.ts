/** Radius of the on-screen sticks, in CSS pixels. */
export const STICK_RADIUS = 56;
/** Fraction of the radius around the centre that does nothing, so a resting thumb stands still. */
export const STICK_DEAD_ZONE = 0.14;
/** Pushing ahead this many radii from the centre starts a run. */
export const STICK_RUN_AT = 1.43;
/** The run goes on with the thumb eased back, until it is this close to the centre (radii). */
export const STICK_RUN_UNTIL = 0.5;
/** The flight stick's own dead zones: wider across than along, so a climb does not turn. */
const CLIMB_DEAD_ZONE = 0.16;
const TURN_DEAD_ZONE = 0.2;

export interface StickState {
  /** -1..1, forward positive. */
  forward: number;
  /** -1..1, right positive. */
  right: number;
  /** Where to draw the knob, in CSS pixels from the centre (never outside the ring). */
  knobX: number;
  knobY: number;
}

/**
 * The on-screen stick: a drag of (dx, dy) CSS pixels from where the thumb went down (screen
 * axes, y down) as movement input. Past the dead zone the speed grows evenly to full at the
 * ring. A run is always at full speed, wherever the thumb is (see `staysRunning`).
 */
export function stickVector(dx: number, dy: number, running = false, radius = STICK_RADIUS): StickState {
  const d = Math.hypot(dx, dy);
  const raw = d / radius;
  if (!(raw > STICK_DEAD_ZONE)) return { forward: 0, right: 0, knobX: dx, knobY: dy };
  const amount = running ? 1 : Math.min(1, (raw - STICK_DEAD_ZONE) / (1 - STICK_DEAD_ZONE));
  const ux = dx / d;
  const uy = dy / d;
  const reach = Math.min(d, radius);
  // "+ 0" turns a -0 from the multiplication into 0.
  return { forward: -uy * amount + 0, right: ux * amount + 0, knobX: ux * reach, knobY: uy * reach };
}

/** Whether the stick runs with the thumb here: a push well past the ring ahead starts it, and it holds until the thumb comes back. */
export function staysRunning(dx: number, dy: number, running: boolean, radius = STICK_RADIUS): boolean {
  const raw = Math.hypot(dx, dy) / radius;
  if (raw < STICK_RUN_UNTIL) return false;
  return running || (raw >= STICK_RUN_AT && dy < 0 && Math.abs(dx) < -dy * 1.4);
}

/** The drone's stick under the right thumb: -1..1 of climb (up) and of turn (right), both at once. */
export function flightStick(dx: number, dy: number, radius = STICK_RADIUS): { climb: number; turn: number } {
  const axis = (v: number, dead: number) => Math.sign(v) * Math.min(1, Math.max(0, (Math.abs(v) / radius - dead) / (1 - dead))) + 0;
  const turn = axis(dx, TURN_DEAD_ZONE);
  // Squared: small corrections of the heading need a light touch.
  return { climb: axis(-dy, CLIMB_DEAD_ZONE), turn: turn * Math.abs(turn) + 0 };
}
