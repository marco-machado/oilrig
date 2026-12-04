import { expect, it } from 'vitest';
import { PLAYER } from '@oilrig/shared';
import { Gait } from '../../apps/client/src/player/gait.ts';

for (const [motion, speed, frames] of [
  ['walk', PLAYER.walkSpeed, [23, 37, 50, 9]],
  ['run', PLAYER.runSpeed, [23, 30, 7.5, 15]],
] as const) {
  it(`fires each ${motion} footstep at the corresponding contact across loop boundaries`, () => {
    const gait = new Gait();
    const hits: number[] = [];
    for (let i = 0; i < 6 * 120; i++) {
      if (gait.advance(speed, 1 / 120)) hits.push(gait.time(motion) * 24);
    }
    expect(hits).toHaveLength(motion === 'walk' ? 15 : 22);
    for (const [i, hit] of hits.entries()) {
      const contact = frames[i % frames.length];
      expect(hit).toBeGreaterThanOrEqual(contact - 1e-6);
      expect(hit).toBeLessThan(contact + 0.55);
    }
  });

  it(`keeps the ${motion} pose and audio together at different render rates`, () => {
    const simulate = (fps: number) => {
      const gait = new Gait();
      let hits = 0;
      for (let i = 0; i < 5 * fps; i++) if (gait.advance(speed, 1 / fps)) hits++;
      return { hits, time: gait.time(motion) };
    };
    const reference = simulate(120);
    for (const fps of [10, 30, 60, 144]) {
      const result = simulate(fps);
      expect(result.hits).toBe(reference.hits);
      expect(result.time).toBeCloseTo(reference.time, 6);
    }
  });
}

it('keeps the supporting leg when changing pace and stops when blocked', () => {
  const gait = new Gait();
  gait.advance(PLAYER.walkSpeed, 0.1);
  const phase = gait.phase;
  expect(gait.advance(PLAYER.runSpeed, 0.01)).toBe(false);
  expect(gait.phase).toBeGreaterThan(phase);
  expect(gait.advance(3, 0.01)).toBe(false);
  expect(gait.motion).toBe('run');
  for (let i = 0; i < 30; i++) expect(gait.advance(0, 1 / 30)).toBe(false);
  expect(gait.motion).toBe('idle');
  expect(gait.advance(PLAYER.walkSpeed, 0.01)).toBe(false);
  gait.reset();
  expect(gait.motion).toBe('idle');
});

it('settles into idle as speed falls, including a reset mid-stride', () => {
  const gait = new Gait();
  const weights = [PLAYER.runSpeed, PLAYER.walkSpeed, PLAYER.walkSpeed / 2, 0.2, 0].map(speed => {
    gait.advance(speed, 1 / 60);
    return gait.movingWeight;
  });
  expect(weights.slice(0, 3)).toEqual([1, 1, 0.5]);
  expect(weights[3]).toBeLessThan(0.05);
  expect(weights[4]).toBe(0);
  gait.advance(PLAYER.runSpeed, 1 / 60);
  gait.reset();
  expect(gait.movingWeight).toBe(0);
});
