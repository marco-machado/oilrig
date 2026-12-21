import { describe, expect, it } from 'vitest';
import { GamepadInput, Pad, stick } from '../../apps/client/src/player/gamepad.ts';

function pad(index = 0, held = 0, axes = [0, 0, 0, 0], rt = 0) {
  const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: !!(held & (1 << i)), touched: false, value: i === 7 ? rt : 0 }));
  return { index, held, connected: true, id: 'Pad ' + index, mapping: 'standard', axes, buttons } as unknown as Gamepad;
}

describe('controller input', () => {
  it('rescales a circular deadzone continuously, including diagonals', () => {
    expect(stick(0.15, 0)).toEqual({ x: 0, y: 0 });
    expect(stick(0.151, 0).x).toBeCloseTo(0.001 / 0.85, 6);
    expect(stick(0.14, 0.14).y).toBeGreaterThan(0);
    expect(stick(-1, 1).x).toBeCloseTo(-Math.SQRT1_2);
    expect(stick(0, -1).y).toBe(-1);
  });

  it('filters resting triggers and keeps full travel', () => {
    const input = new GamepadInput();
    input.poll([pad(0, 0, [], 0.06)], 0);
    expect(input.active).toBe(false);
    input.poll([pad(0, 0, [], 0.55)], 1);
    expect(input.playing?.rt).toBeCloseTo(0.5);
    input.poll([pad(0, 0, [], 1)], 2);
    expect(input.playing?.rt).toBe(1);
  });

  it('uses the last active standard controller and ignores drift and unknown mappings', () => {
    const input = new GamepadInput();
    const p1 = pad(0, 0, [0.1, -0.1]);
    const p2 = pad(1, 0, [0.7, 0]);
    input.poll([p1, p2, { ...pad(2, Pad.A), mapping: '' }], 0);
    expect(input.playing?.move.x).toBeCloseTo(0.55 / 0.85);
    input.poll([pad(0, Pad.X), p2], 1);
    expect(input.pressed).toBe(Pad.X);
    input.poll([p1, p2], 2);
    expect(input.playing?.move.x).toBe(0);
    input.poll([p1, pad(1, Pad.Y)], 3);
    expect(input.pressed).toBe(Pad.Y);
  });

  it('disconnect and focus loss require neutral before reconnecting held controls', () => {
    const input = new GamepadInput();
    const held = pad(0, Pad.X | Pad.LS, [1, 0]);
    for (const reset of [() => input.poll([], 10), () => input.reset()]) {
      input.poll([pad()], 0);
      input.poll([held], 1);
      expect(input.running).toBe(true);
      reset();
      input.poll([held], 11);
      expect(input.playing).toBeNull();
      expect(input.pressed).toBe(0);
      input.poll([pad()], 12);
      input.poll([pad(0, Pad.X)], 13);
      expect(input.pressed).toBe(Pad.X);
      expect(input.running).toBe(false);
    }
  });

  it('clicking LS sprints until centered, holding LB only lasts while pressed', () => {
    const input = new GamepadInput();
    const run = (button: number, x = 0.7) => {
      input.poll([pad(0, button, [x, 0])], 0);
      return input.running;
    };
    expect([run(Pad.LS), run(0), run(0, 0.1), run(0), run(Pad.LB), run(0)]).toEqual([true, true, false, false, true, false]);
  });

  it('repeats directions, never buttons, and suppresses gameplay through release', () => {
    const input = new GamepadInput();
    const held = pad(0, Pad.A, [0, -1]);
    input.poll([held], 0);
    expect(input.direction).toBe('up');
    input.blockPlay();
    input.poll([held], 200);
    expect(input.direction).toBeNull();
    input.poll([held], 400);
    expect(input.direction).toBe('up');
    expect(input.pressed).toBe(0);
    expect(input.playing).toBeNull();
    input.poll([pad(0, 0, [], 0.8)], 401);
    expect(input.playing).toBeNull();
    input.poll([pad()], 402);
    input.poll([held], 403);
    expect(input.playing?.move.y).toBe(-1);
    expect(input.pressed).toBe(Pad.A);
  });
});

it('requires release on each controller that was held when leaving a menu', () => {
  const input = new GamepadInput();
  const moving = pad(0, 0, [0.8, 0]);
  input.poll([moving, pad(1, Pad.Menu)], 0);
  input.blockPlay();
  input.poll([moving, pad(1)], 10);
  input.poll([pad(0, Pad.X, [0.8, 0]), pad(1)], 20);
  expect(input.playing).toBeNull();
  input.poll([pad(0), pad(1)], 30);
  input.poll([moving, pad(1)], 40);
  expect(input.playing?.move.x).toBeGreaterThan(0);
});
