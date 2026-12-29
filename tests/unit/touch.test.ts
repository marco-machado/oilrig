import { describe, expect, it } from 'vitest';
import { flightStick, STICK_DEAD_ZONE, STICK_RADIUS, STICK_RUN_AT, STICK_RUN_UNTIL, staysRunning, stickVector } from '../../apps/client/src/player/stick.ts';
import { dialAt } from '../../apps/client/src/ui/touchDials.ts';

describe('on-screen stick', () => {
  it('stands still while the thumb rests inside the dead zone', () => {
    const s = stickVector(STICK_RADIUS * STICK_DEAD_ZONE * 0.7, -STICK_RADIUS * STICK_DEAD_ZONE * 0.7);
    expect(s.forward).toBe(0);
    expect(s.right).toBe(0);
  });

  it('walks forward when dragged up the screen and right when dragged right', () => {
    const up = stickVector(0, -STICK_RADIUS);
    expect(up.forward).toBeCloseTo(1);
    expect(up.right).toBeCloseTo(0);
    const right = stickVector(STICK_RADIUS, 0);
    expect(right.right).toBeCloseTo(1);
    expect(right.forward).toBeCloseTo(0);
    const back = stickVector(0, STICK_RADIUS);
    expect(back.forward).toBeCloseTo(-1);
  });

  it('grows evenly from nothing at the dead zone to full at the ring', () => {
    let last = 0;
    for (let d = STICK_RADIUS * STICK_DEAD_ZONE; d <= STICK_RADIUS; d += 2) {
      const f = stickVector(0, -d).forward;
      expect(f).toBeGreaterThanOrEqual(last);
      last = f;
    }
    expect(stickVector(0, -STICK_RADIUS * (STICK_DEAD_ZONE + 0.001)).forward).toBeLessThan(0.01);
    expect(last).toBeGreaterThan(0.95);
  });

  it('never asks for more than full speed, in any direction and at any distance', () => {
    for (let a = 0; a < Math.PI * 2; a += 0.2) {
      for (const d of [10, 40, 56, 90, 400]) {
        const s = stickVector(Math.cos(a) * d, Math.sin(a) * d);
        expect(Math.hypot(s.forward, s.right)).toBeLessThanOrEqual(1 + 1e-9);
        expect(Math.hypot(s.knobX, s.knobY)).toBeLessThanOrEqual(STICK_RADIUS + 1e-9);
      }
    }
  });

  it('runs once pushed ahead well past the ring, and goes on with the thumb eased back', () => {
    const at = (radii: number, running = false) => staysRunning(0, -STICK_RADIUS * radii, running);
    expect(at(1.1)).toBe(false);
    expect(at(STICK_RUN_AT + 0.01)).toBe(true);
    expect(at(STICK_RUN_UNTIL + 0.1, true)).toBe(true);
    expect(at(STICK_RUN_UNTIL - 0.1, true)).toBe(false);
    // Only ahead: a thumb far out to the side or behind walks.
    expect(staysRunning(STICK_RADIUS * 2, 0, false)).toBe(false);
    expect(staysRunning(0, STICK_RADIUS * 2, false)).toBe(false);
  });

  it('runs at full speed wherever the thumb is', () => {
    const s = stickVector(0, -STICK_RADIUS * 0.6, true);
    expect(s.forward).toBeCloseTo(1);
    expect(stickVector(0, -STICK_RADIUS * 0.6).forward).toBeLessThan(0.6);
  });
});

describe("the drone's stick", () => {
  it('climbs and turns at once', () => {
    const s = flightStick(STICK_RADIUS, -STICK_RADIUS);
    expect(s.climb).toBeCloseTo(1);
    expect(s.turn).toBeCloseTo(1);
    const back = flightStick(-STICK_RADIUS, STICK_RADIUS);
    expect(back.climb).toBeCloseTo(-1);
    expect(back.turn).toBeCloseTo(-1);
  });

  it('keeps a climb straight when the thumb drifts a little to the side', () => {
    expect(flightStick(STICK_RADIUS * 0.18, -STICK_RADIUS)).toEqual({ climb: 1, turn: 0 });
    expect(flightStick(STICK_RADIUS, STICK_RADIUS * 0.1).climb).toBe(0);
  });

  it('turns gently near the middle and never past full', () => {
    expect(flightStick(STICK_RADIUS * 0.5, 0).turn).toBeLessThan(0.2);
    expect(flightStick(STICK_RADIUS * 5, -STICK_RADIUS * 5)).toEqual({ climb: 1, turn: 1 });
  });
});

describe("the right thumb's dial", () => {
  /** A point at a distance and an angle (degrees, clockwise from the right) from the middle. */
  const at = (r: number, deg: number) => dialAt(r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180));

  it('finds each key in its own place', () => {
    expect([179, 214, 249, 284].map((a) => at(104, a))).toEqual(['use', 'view', 'photo', 'home']);
    // Just either side of an edge between two keys.
    expect([at(104, 196), at(104, 198)]).toEqual(['use', 'view']);
  });

  it('is the stick in the middle, and nothing beside the keys', () => {
    expect(at(0, 0)).toBe('hub');
    expect(at(70, 214)).toBe('hub');
    expect(at(150, 214)).toBeNull();
    expect(at(104, 30)).toBeNull();
    expect(at(104, 120)).toBeNull();
  });
});
