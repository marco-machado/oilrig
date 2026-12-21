// Button positions on a browser's standard gamepad. Masks let us keep one
// snapshot per slot even when the browser updates Gamepad objects in place.
export const Pad = {
  A: 1, B: 2, X: 4, Y: 8, LB: 16, RB: 32,
  View: 1 << 8, Menu: 1 << 9, LS: 1 << 10, RS: 1 << 11,
  Up: 1 << 12, Down: 1 << 13, Left: 1 << 14, Right: 1 << 15,
};

export function stick(x: number, y: number, deadzone = 0.15) {
  const length = Math.hypot(x, y);
  if (length <= deadzone) return { x: 0, y: 0 };
  const scale = (Math.min(length, 1) - deadzone) / ((1 - deadzone) * length);
  return { x: x * scale, y: y * scale };
}

const trigger = (value: number) => Math.max(0, (value - 0.1) / 0.9);

function read(p: Gamepad) {
  const [x = 0, y = 0, rx = 0, ry = 0] = p.axes;
  const move = stick(x, y);
  const look = stick(rx, ry);
  const lt = trigger(p.buttons[6]?.value ?? 0);
  const rt = trigger(p.buttons[7]?.value ?? 0);
  let held = 0;
  for (let i = 0; i < 16; i++) if (p.buttons[i]?.pressed) held |= 1 << i;
  const neutral = !(held || move.x || move.y || look.x || look.y || lt || rt);
  return { id: p.id, held, move, look, steer: stick(rx, 0).x, lt, rt, neutral };
}

type Sample = ReturnType<typeof read>;
export type PadDirection = 'up' | 'down' | 'left' | 'right';

function direction({ held, move }: Sample): PadDirection | null {
  if (held & Pad.Up) return 'up';
  if (held & Pad.Down) return 'down';
  if (held & Pad.Left) return 'left';
  if (held & Pad.Right) return 'right';
  if (Math.max(Math.abs(move.x), Math.abs(move.y)) < 0.45) return null;
  if (Math.abs(move.x) > Math.abs(move.y)) return move.x > 0 ? 'right' : 'left';
  return move.y > 0 ? 'down' : 'up';
}

/** One poll per rendered frame, including while joined controls are idle. */
export class GamepadInput {
  private readonly slots = new Map<number, Sample>();
  // A reconnect must be neutral even before it can operate menus. Leaving
  // the tablet only suppresses gameplay, so Menu still works with a stick held.
  private readonly reconnecting = new Set<number>();
  private readonly blocked = new Set<number>();
  private index = -1;
  private previous: PadDirection | null = null;
  private repeatAt = 0;
  private sprint = false;
  state: Sample | null = null;
  pressed = 0;
  active = false;
  direction: PadDirection | null = null;

  get playing() {
    return this.blocked.has(this.index) ? null : this.state;
  }

  get running() {
    return this.sprint || !!(this.playing && this.playing.held & Pad.LB);
  }

  /** A held menu selection must never become a jump, takeoff or turn. */
  blockPlay() {
    for (const [index, state] of this.slots) if (!state.neutral) this.blocked.add(index);
    this.sprint = false;
  }

  disconnect(index: number) {
    this.slots.delete(index);
    this.reconnecting.add(index);
    this.blocked.delete(index);
    if (index === this.index) {
      this.index = -1;
      this.state = null;
      this.previous = null;
      this.sprint = false;
    }
  }

  reset() {
    for (const index of this.slots.keys()) this.disconnect(index);
    this.direction = null;
    this.pressed = 0;
    this.active = false;
  }

  poll(pads: (Gamepad | null)[], now: number) {
    this.pressed = 0;
    this.active = false;
    this.direction = null;
    for (const index of this.slots.keys()) {
      const p = pads[index];
      if (!p?.connected || p.mapping !== 'standard' || p.id !== this.slots.get(index)?.id) this.disconnect(index);
    }
    for (const p of pads) {
      if (!p?.connected || p.mapping !== 'standard') continue;
      const next = read(p);
      if (this.reconnecting.has(p.index)) {
        if (!next.neutral) continue;
        this.reconnecting.delete(p.index);
      }
      if (next.neutral) this.blocked.delete(p.index);
      const prev = this.slots.get(p.index);
      this.slots.set(p.index, next);
      const pressed = next.held & ~(prev?.held ?? 0);
      const activity = (!next.neutral && (!prev || prev.neutral)) ||
        (prev && (Math.hypot(next.move.x - prev.move.x, next.move.y - prev.move.y) > 0.12 ||
          Math.hypot(next.look.x - prev.look.x, next.look.y - prev.look.y) > 0.12 ||
          next.rt - prev.rt > 0.12 || next.lt - prev.lt > 0.12));
      if (pressed || (activity && !next.neutral)) {
        if (this.index !== p.index) {
          this.previous = null;
          this.sprint = false;
        }
        this.index = p.index;
        this.active = true;
        this.pressed = pressed;
      }
    }
    this.state = this.slots.get(this.index) ?? null;
    const state = this.state;
    if (!state) return;
    if (!state.move.x && !state.move.y) this.sprint = false;
    else if (this.playing && this.pressed & Pad.LS) this.sprint = true;
    const next = direction(state);
    if (next && (next !== this.previous || now >= this.repeatAt)) {
      this.direction = next;
      this.repeatAt = now + (next === this.previous ? 125 : 380);
    }
    this.previous = next;
  }
}
