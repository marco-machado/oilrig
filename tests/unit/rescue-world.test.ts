import { expect, it, vi } from 'vitest';
import { DIMS, DRONE_EXTENT, PAD_YAW, droneSolids, exitSpots, skidsSupported, type ServerMessage } from '@oilrig/shared';
import { makeWorld, who } from './helpers.ts';

// Exercise a second deployment in a separate Vitest module graph.
vi.mock('../../packages/shared/src/layout/aircraft.json', () => ({
  default: { format: 1, version: '0.1.0', model: 'rescue-vtol', parameters: {} },
}));

it('uses Rescue contacts, collisions and two synchronized seats in a shared world', async () => {
  const d = DIMS.DRONE;
  expect(d.model).toBe('rescue-vtol');
  expect(d.landing).toHaveLength(3);
  expect(DRONE_EXTENT.halfSpan).toBeCloseTo(5.64);
  const world = await makeWorld({ drone: { startLanded: true } });
  expect(skidsSupported(world.sw, d.pad, PAD_YAW)).toBe(true);
  expect(droneSolids(d.pad, PAD_YAW)[0]).toMatchObject({ shape: 'box', half: [1.94, 1.6, 6] });
  const received: ServerMessage[] = [];
  const join = (name: string) => {
    const conn = { send: (m: ServerMessage) => received.push(m), sendRaw: (json: string) => !!received.push(JSON.parse(json)), close: () => {} };
    const player = world.join(conn, who(name));
    player.pose = { ...player.pose, p: [42, 20, 6.3] };
    world.handle(conn, player, { type: 'board' });
    return { conn, player };
  };
  const pilot = join('Pilot');
  const rider = join('Rider');
  expect(world.crew.seats).toEqual([pilot.player.info.id, rider.player.info.id]);
  expect(received.filter(m => m.type === 'drone').at(-1)?.crew).toEqual(world.crew.seats);
  expect(world.drone.state.phase).toBe('piloted');
  const pose = { position: d.pad, yaw: PAD_YAW };
  world.handle(rider.conn, rider.player, { type: 'unboard', p: exitSpots(pose, 1)[0] });
  world.handle(pilot.conn, pilot.player, { type: 'unboard', p: exitSpots(pose, 0)[0] });
  expect(world.crew.seats).toEqual([null, null]);
  expect(world.drone.state.phase).toBe('landed');
});
