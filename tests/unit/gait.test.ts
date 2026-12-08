import { expect, it } from 'vitest';
import { DIMS, PLAYER, getLayout, stairCoordinate, stairFlights, type Vec3 } from '@oilrig/shared';
import { Gait } from '../../apps/client/src/player/gait.ts';
import { idle, motor, world } from './helpers.ts';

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
  gait.advance(PLAYER.runSpeed, 1 / 60);
  gait.advance(PLAYER.walkSpeed, 1 / 60);
  expect(gait.movingWeight).toBe(1);
  gait.advance(PLAYER.walkSpeed / 2, 1 / 60);
  expect(gait.movingWeight).toBeGreaterThan(0.9);
  gait.advance(PLAYER.walkSpeed / 2, 0.1);
  expect(gait.movingWeight).toBe(0.5);
  for (let i = 0; i < 12; i++) gait.advance(0.2, 1 / 60);
  expect(gait.movingWeight).toBeLessThan(0.05);
  gait.advance(0, 0.1);
  expect(gait.movingWeight).toBe(0);
  gait.advance(PLAYER.runSpeed, 1 / 60);
  gait.reset();
  expect(gait.movingWeight).toBe(0);
});

it('holds the pose through a brief speed dip and resumes on the same foot', () => {
  for (const fps of [30, 60, 120, 144]) {
    const gait = new Gait();
    const reference = new Gait();
    const dt = 1 / fps;
    for (let i = 0; i < 4 * fps; i++) {
      if (i % 19 === 18) {
        expect(gait.advance(0.016, dt)).toBe(false);
        expect(gait.motion).toBe('walk');
        expect(gait.movingWeight).toBe(1);
      } else {
        expect(gait.advance(PLAYER.walkSpeed, dt)).toBe(reference.advance(PLAYER.walkSpeed, dt));
      }
      expect(gait.phase).toBe(reference.phase);
    }
  }
});

it('can retrace a stride across the loop seam without exchanging feet', () => {
  for (const speed of [PLAYER.walkSpeed, PLAYER.runSpeed]) {
    const gait = new Gait();
    const contacts: number[] = [];
    for (let i = 0; i < 360; i++) {
      if (gait.advance(speed, 1 / 120, Math.PI)) contacts.push(Math.floor(gait.phase));
      expect(Number.isFinite(gait.time(speed === PLAYER.runSpeed ? 'run' : 'walk'))).toBe(true);
    }
    // The initial half-step reaches the reverse running plant before the loop seam.
    expect(contacts.slice(0, 5)).toEqual(speed === PLAYER.runSpeed ? [0, 3, 2, 1, 0] : [3, 2, 1, 0, 3]);
    for (let i = 0; i < 360; i++) gait.advance(speed, 1 / 120);
    expect(gait.phase).toBeCloseTo(0.5, 6);
  }
});

it('keeps the legs facing the same way through sideways jitter and a reversal', () => {
  const gait = new Gait();
  for (let i = 0; i < 60; i++) gait.advance(PLAYER.walkSpeed, 1 / 60, Math.PI / 2 + (i % 2 ? 0.01 : -0.01));
  expect(gait.strideYaw).toBeCloseTo(Math.PI / 2, 2);
  const before = gait.phase;
  gait.advance(PLAYER.walkSpeed, 1 / 60, -Math.PI / 2);
  expect(gait.strideYaw).toBeCloseTo(Math.PI / 2, 2);
  expect(gait.phase).toBeLessThan(before);
  gait.reset();
  expect(gait.strideYaw).toBe(0);
});

it('preserves the takeoff stride through flight and compresses on landing', () => {
  const gait = new Gait();
  const dt = 1 / 60;
  const sample = { p: [0, 0, 0] as const, speed: PLAYER.runSpeed, angle: 0, grounded: false, vy: 0 };
  for (let i = 0; i < 25; i++) gait.advance(PLAYER.runSpeed, dt);
  const phase = gait.phase;
  for (let i = 0; i < 39; i++) {
    expect(gait.move(dt, { ...sample, vy: PLAYER.jumpSpeed - i * PLAYER.gravity * dt })).toBe(false);
    expect(gait.phase).toBe(phase);
  }
  expect(gait.descent).toBeGreaterThan(0.9);
  gait.move(dt, { ...sample, grounded: true });
  expect(gait.airTime).toBe(0);
  expect(gait.compression).toBeGreaterThan(0.2);
  expect(gait.phase).toBeGreaterThan(phase);
  for (let i = 0; i < 20; i++) gait.move(dt, { ...sample, grounded: true });
  expect(gait.compression).toBe(0);
  gait.move(dt, { ...sample, vy: -14 });
  gait.reset();
  gait.move(dt, { ...sample, grounded: true });
  expect(gait.compression).toBe(0);
});

it('limits the hip turn through both backward diagonals and filters isolated sprint dips', () => {
  for (const fps of [30, 60, 90, 120, 144]) {
    for (const side of [-1, 1]) {
      const gait = new Gait();
      const dt = 1 / fps;
      for (let i = 0; i < fps; i++) gait.advance(PLAYER.runSpeed, dt, side * Math.PI / 2);
      for (let i = 0; i < fps; i++) {
        const before = gait.strideYaw;
        gait.advance(i === 5 ? 1.2 : PLAYER.runSpeed, dt, side * 3 * Math.PI / 4);
        expect(Math.abs(gait.strideYaw - before)).toBeLessThanOrEqual(9 * dt + 1e-6);
        expect(gait.motion).toBe('run');
      }
      expect(gait.strideYaw).toBeCloseTo(-side * Math.PI / 4, 2);
      for (let i = 0; i < fps / 10; i++) gait.advance(PLAYER.walkSpeed, dt);
      expect(gait.motion).toBe('walk');
    }
  }
});

const flights = stairFlights(getLayout());
const north = flights.find(s => s.bottom[0] === DIMS.NORTH_STAIR.xBottom)!;

it('blends bob and foot targets through stair approaches and opposite tower flights', () => {
  const dt = 1 / 240;
  const gait = new Gait(flights);
  function sample(p: Vec3) {
    gait.move(dt, { p, speed: 1, angle: 0, vy: 0, grounded: true });
    return { bob: gait.bob, weight: gait.stairWeight };
  }
  for (const end of [-2, north.risers + 2]) {
    gait.reset();
    const y = north.bottom[1] + (end < 0 ? 0 : north.risers * north.rise);
    const x = north.bottom[0] + north.going * end;
    for (let i = 90; i > 1; i--) sample([x - i * dt, y, north.bottom[2]]);
    const before = sample([x - dt, y, north.bottom[2]]);
    const after = sample([x + dt, y, north.bottom[2]]);
    expect(Math.abs(after.bob - before.bob)).toBeLessThan(0.1);
    expect(Math.abs(after.weight - before.weight)).toBeLessThan(0.03);
  }
  const { x0, landing, run, laneA, laneB, top, bottom, flights: count } = DIMS.TOWER;
  const x = x0 + landing + run + 0.12;
  const y = top - (top - bottom) / count;
  gait.reset();
  for (let z = laneA[1] - 0.1; z < laneB[0] + 0.1; z += dt) {
    expect(sample([x, y, z]).weight).toBeLessThan(0.2);
  }
});

it.each(['up', 'down'])('changes stride at a plant when accelerating and braking %s the stairs', async direction => {
  const sw = await world({});
  const up = direction === 'up';
  const m = motor(sw, up ? [-4.35, 16.05, -18.3] : [3.7, 20.05, -18.3]);
  const gait = new Gait(sw.stairs);
  const dt = 1 / 120;
  const changes: number[] = [];
  const cues: boolean[] = [];
  for (let i = 0; i < 1400; i++) {
    const before = m.state.position;
    const coordinate = stairCoordinate(north, before[0], before[2]);
    const u = up ? coordinate : north.risers - coordinate;
    if (u >= 19) break;
    m.step({ ...idle(up ? -Math.PI / 2 : Math.PI / 2), forward: 1, run: u >= 4 && u < 12 }, dt);
    const { position: p, grounded, velocity } = m.state;
    const speed = Math.hypot(p[0] - before[0], p[2] - before[2]) / dt;
    const stride = gait.stairStride;
    const { lower, support, upper } = gait.stairStep;
    const hit = gait.move(dt, { p, grounded, speed, angle: 0, vy: velocity[1] });
    if (u < 2) continue;
    if (gait.stairStride !== stride) {
      expect(hit).toBe(true);
      // Both feet retain their endpoint at the transfer, even when the
      // incoming and outgoing steps have different lengths.
      expect(gait.stairStep.support).toBe(up ? upper : lower);
      expect(up ? gait.stairStep.lower : gait.stairStep.upper).toBe(support);
      changes.push(gait.stairStride);
    }
    if (hit) {
      expect(gait.bob).toBeLessThan(-0.85);
      expect(gait.motion).toBe(gait.stairStride === 2 ? 'run' : 'walk');
      cues.push(gait.stepLeft);
    }
    if (u > 8 && u < 11) expect(gait.stairStride).toBe(2);
    if (u > 16) expect(gait.stairStride).toBe(1);
  }
  expect(changes).toEqual([2, 1]);
  for (let i = 1; i < cues.length; i++) expect(cues[i]).not.toBe(cues[i - 1]);
  m.dispose();
});

it('reports ground immediately on teleport and refuses a mid-air jump', async () => {
  const sw = await world({});
  const m = motor(sw, getLayout().spawn.position);
  const gait = new Gait(sw.stairs);
  m.teleport(getLayout().respawn.position);
  const s = m.state;
  expect(s.grounded).toBe(true);
  gait.move(1 / 240, { p: s.position, grounded: s.grounded, speed: 0, angle: 0, vy: 0 });
  expect(gait.airTime).toBe(0);
  m.teleport([15, 22, -3]);
  expect(m.state.grounded).toBe(false);
  m.step({ ...idle(0), jump: true }, 1 / 120);
  expect(m.state.velocity[1]).toBeLessThan(0);
  m.dispose();
});

it('uses the level stride and footstep clock across the top of the north stair', async () => {
  const sw = await world({});
  const m = motor(sw, [DIMS.NORTH_STAIR.xTop + 0.18, 20.02, -19.6]);
  const gait = new Gait(sw.stairs);
  const level = new Gait();
  const dt = 1 / 120;
  let contacts = 0;
  for (let i = 0; i < 180; i++) {
    const before = m.state.position;
    m.step({ ...idle(Math.PI), forward: 1 }, dt);
    const { position: p, grounded, velocity } = m.state;
    const speed = Math.hypot(p[0] - before[0], p[2] - before[2]) / dt;
    const sample = { p, grounded, speed, angle: 0, vy: velocity[1] };
    const hit = gait.move(dt, sample);
    expect(hit).toBe(level.move(dt, sample));
    if (p[2] < DIMS.NORTH_STAIR.z0 || p[2] > DIMS.NORTH_STAIR.z1) continue;
    expect(gait.stairWeight).toBeCloseTo(0);
    expect(gait.bob).toBeCloseTo(level.bob);
    if (hit) contacts++;
  }
  expect(contacts).toBeGreaterThan(0);
  m.dispose();
});

it('recognizes the motor’s two-tread sprint as running on every flight', () => {
  for (const stair of flights) {
    const gait = new Gait(flights);
    const speed = stair.going * 8.5;
    for (let i = 0; i < 60; i++) {
      const u = 1 + i * 8.5 / 60;
      const p: Vec3 = [
        stair.bottom[0] + stair.ux * stair.going * u,
        stair.bottom[1] + stair.rise * u,
        stair.bottom[2] + stair.uz * stair.going * u,
      ];
      const hit = gait.move(1 / 60, { p, grounded: true, speed, angle: 0, vy: 0 });
      if (hit) expect(gait.motion).toBe('run');
    }
    expect(gait.motion).toBe('run');
  }
});
