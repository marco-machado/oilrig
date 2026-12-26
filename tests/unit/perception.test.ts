import { beforeAll, describe, expect, it } from 'vitest';
import { adjustClock, DIMS, type Vec3 } from '@oilrig/shared';
import { type PerceptionContext, Sight, perceivables, perceive, timeReport } from '../../apps/server/src/agents/perception.ts';
import type { World } from '../../apps/server/src/world/world.ts';
import { makeWorld } from './helpers.ts';

// Perception is computed, not rendered: field of view plus Rapier ray casts against the
// colliders. These cases pin down what blocks sight (walls) and what does not (clear
// glass), and that bearings point the right way.

let world: World;
let ctx: PerceptionContext;

beforeAll(async () => {
  world = await makeWorld();
  ctx = { world, sight: new Sight(world), objects: perceivables(world.layout) };
});

// Yaw convention: 0 faces north (-z), +π/2 faces west, -π/2 faces east, π faces south.
const NORTH = 0;
const WEST = Math.PI / 2;
const EAST = -Math.PI / 2;
const SOUTH = Math.PI;

function look(position: Vec3, yaw: number) {
  return perceive(ctx, { id: 'viewer', position, yaw }, { name: 'Viewer', task: null, surface: null, body: { kind: 'walking' } });
}
const ids = (p: ReturnType<typeof look>) => p.visible.map((o) => o.id);

describe('perception', () => {
  it("sees right through the Bridge's clear glass: the closed south door, and the north door beyond it", () => {
    const p = look([-6.5, 20.05, 4.5], NORTH);
    const door = p.visible.find((o) => o.id === 'door-south-1');
    expect(door?.state).toBe('closed');
    expect(ids(p)).toContain('door-north');
  });

  it('reports only what is within the field of view; turning around reveals what was behind', () => {
    const at: Vec3 = [-9, 20.05, 8.6]; // between the terrace and the firepit lounge
    const facingNorth = ids(look(at, NORTH));
    const facingSouth = ids(look(at, SOUTH));
    expect(facingNorth).not.toContain('firepit');
    expect(facingNorth).toContain('door-south-1');
    expect(facingSouth).toContain('firepit');
    expect(facingSouth).not.toContain('door-south-1');
  });

  it('gives distance, bearing and direction of other avatars, and whether they can be seen', () => {
    const east = world.addAgent('East', [5, 20.05, 8], 0);
    try {
      const p = look([0, 20.05, 8], NORTH);
      const e = p.avatars.find((a) => a.name === 'East')!;
      expect(e.distance).toBeCloseTo(5, 1);
      expect(e.bearing).toBe(90);
      expect(e.direction).toBe('right');
      expect(e.visible).toBe(false); // directly to the side: outside a 120° field of view
      const turned = look([0, 20.05, 8], EAST).avatars.find((a) => a.name === 'East')!;
      expect(turned.bearing).toBe(0);
      expect(turned.direction).toBe('ahead');
      expect(turned.visible).toBe(true);
    } finally {
      world.removeAgent(east);
    }
  });

  it('gives the hour and the clock time of the same moment, up to midnight and past it', () => {
    const clock = world.clock;
    const now = Date.now();
    const at = (hour: number) => {
      world.clock = adjustClock(clock, now, { hour, rate: 0 });
      const { hour: reported, local } = timeReport(world, now);
      return [reported, local];
    };
    try {
      // The last 18 seconds of a day are nearer to 24 than to 23.99.
      expect(at(23.996)).toEqual([23.99, '23:59']);
      expect(at(0)).toEqual([0, '00:00']);
      expect(at(12)).toEqual([12, '12:00']);
      // Every hundredth of an hour, which a clock set to it can miss by a fraction of a millisecond.
      for (let i = 0; i < 2400; i++) {
        const minute = Math.floor((i * 60) / 100);
        const local = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
        expect(at(i / 100)).toEqual([i / 100, local]);
      }
    } finally {
      world.clock = clock;
    }
  });

  it('knows where it is: zone, nearest named area, time and weather in physical ranges', () => {
    const p = look([-6, 20.12, -5], NORTH);
    expect(p.self.zone).toBe('bridge');
    expect(p.self.area).toEqual({ id: 'bridge', name: 'The Bridge', distance: 0 });
    expect(p.self.facing).toBe('N');
    const out = look([42, 20, 0], WEST);
    expect(out.self.zone).toBe('helipad');
    expect(out.time.hour).toBeGreaterThanOrEqual(0);
    expect(out.time.hour).toBeLessThan(24);
    expect(['day', 'twilight', 'night']).toContain(out.time.daylight);
    expect(out.weather.windSpeedMs).toBeGreaterThanOrEqual(0);
    expect(out.weather.windFromDeg).toBeGreaterThanOrEqual(0);
    expect(out.weather.windFromDeg).toBeLessThan(360);
  });

  it('is in the Bridge anywhere inside it, also at the west end, too far from the place for the nearest-place rule', () => {
    const west = look([-23, 20.12, -11], NORTH);
    expect(west.self.zone).toBe('bridge');
    expect(west.self.area).toMatchObject({ id: 'bridge', name: 'The Bridge' });
    expect(west.self.area!.distance).toBeGreaterThan(15);
    // Just outside the west wall the nearest-place rule applies as before: nothing is within 15 m.
    const outside = look([-25.5, 20.05, -11], NORTH);
    expect(outside.self.zone).toBeNull();
    expect(outside.self.area).toBeNull();
    // And beside a place outside, that place is still the area.
    expect(look([-6, 20.05, 6], NORTH).self.area?.id).toBe('terrace');
  });

  it('sees the parked drone from the gangway, but not from inside the Bridge looking away', () => {
    const pad: Vec3 = [...DIMS.DRONE.pad];
    const away = world.drone.state;
    world.drone.state = { ...away, phase: 'landed', t0: Date.now(), until: Date.now() + 60_000, from: pad, padYaw: 0 };
    world.sw.setDrone({ position: pad, yaw: 0 });
    try {
      const fromGangway = look([30.5, 20, 0], EAST);
      expect(ids(fromGangway)).toContain('drone');
      expect(fromGangway.drone?.phase).toBe('landed');
      expect(fromGangway.drone?.pilot).toBeNull();
      const inside = look([-6, 20.12, -5], WEST);
      expect(inside.drone?.visible).toBe(false);
    } finally {
      world.sw.setDrone(null);
      world.drone.state = away;
    }
  });
});
