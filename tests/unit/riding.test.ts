import { beforeAll, describe, expect, it } from 'vitest';
import { DIMS, type ServerMessage, type Vec3, droneBodyBoxes, exitSpots } from '@oilrig/shared';
import { AGENT_DT, type Agent } from '../../apps/server/src/agents/agent.ts';
import { AgentManager } from '../../apps/server/src/agents/manager.ts';
import { EventLog } from '../../apps/server/src/api/events.ts';
import type { Action } from '../../apps/server/src/api/schemas.ts';
import { ApiService } from '../../apps/server/src/api/service.ts';
import type { World } from '../../apps/server/src/world/world.ts';
import { makeWorld, who } from './helpers.ts';

// Agents use the drone the way people do, through the API's interact: they sit in a passenger
// seat, go wherever the drone goes, and climb out beside it. These tests drive the real world,
// navmesh and motor through ApiService, stepping the agents as the server's loop does.

const KEY = 'riding-test-key';
const PAD = DIMS.DRONE.pad;

let world: World;
let agents: AgentManager;
let service: ApiService;

beforeAll(async () => {
  world = await makeWorld({ drone: { startLanded: true } });
  agents = await AgentManager.create(world);
  service = new ApiService(world, agents, new EventLog(world));
});

/** One step of the server's loop. */
function tick() {
  agents.step(AGENT_DT);
}

/** Runs an action through the API while the loop runs, until it answers. */
async function act(a: Agent, action: Action) {
  let answered = false;
  const r = service.act(KEY, a.id, action).finally(() => (answered = true));
  r.catch(() => undefined); // a refusal is awaited by the caller, after the loop
  for (let i = 0; i < 120 / AGENT_DT && !answered; i++) {
    tick();
    if (i % 3 === 0) await new Promise((r) => setImmediate(r));
  }
  return r;
}

/** A person in a browser, as the world sees their socket. */
function person(name: string) {
  const conn = { send: (_m: ServerMessage) => undefined, sendRaw: () => true, close: () => undefined };
  const p = world.join(conn, who(name));
  return { conn, p };
}

const flat = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[2] - q[2]);
const actionsOf = (a: Agent, id: string) => service.perception(KEY, a.id).visible.find((o) => o.id === id)?.actions;

describe('an agent in the drone', () => {
  it('frees its seat when the agent leaves the world', async () => {
    const a = agents.spawn(KEY, 'Leaver', 'helipad');
    await act(a, { type: 'interact', target: 'drone' });
    expect(world.crew.count).toBe(1);
    agents.remove(a);
    expect(world.crew.count).toBe(0);
  });

  it('look lists what interact does on a door, the default first', async () => {
    const a = agents.spawn(KEY, 'Looker', 'terrace');
    try {
      await act(a, { type: 'turn', face: 'door-south-1' });
      expect(actionsOf(a, 'door-south-1')).toEqual(['toggle', 'open', 'close']);
      // Furniture is seen, but not operated.
      const sofa = service.perception(KEY, a.id).visible.find((o) => o.kind !== 'door' && o.id !== 'drone');
      expect(sofa).toBeDefined();
      expect(sofa?.actions).toBeUndefined();
    } finally {
      agents.remove(a);
    }
  });
  // Last: a failure in mid-flight leaves the drone in the air, flying itself home.
  it('sits in a passenger seat, never the pilot’s, and goes where a person flies the drone', async () => {
    const a = agents.spawn(KEY, 'Rider', 'helipad');
    let pilot: ReturnType<typeof person> | null = null;
    try {
      await act(a, { type: 'turn', face: 'drone' });
      expect(actionsOf(a, 'drone')).toEqual(['board']);

      const boarded = await act(a, { type: 'interact', target: 'drone' });
      expect(boarded.status).toBe('boarded');
      expect(boarded.avatar.body).toEqual({ kind: 'seated', seat: 1 });
      expect(world.crew.seats).toEqual([null, a.id, null, null]);
      expect(world.drone.state.phase).toBe('landed');
      expect(actionsOf(a, 'drone')).toEqual(['leave']);
      expect(service.perception(KEY, a.id).self.body).toEqual({ kind: 'seated', seat: 1 });
      // Board again: already seated, it only takes leave.
      await expect(act(a, { type: 'interact', target: 'drone', action: 'board' })).rejects.toMatchObject({ code: 'not-accepted' });

      // Seated, it cannot walk anywhere.
      for (const action of [{ type: 'move_to', place: 'terrace' }, { type: 'walk', distance: 2 }, { type: 'turn', degrees: 90 }] as const) {
        await expect(act(a, action), action.type).rejects.toMatchObject({ code: 'seated', message: expect.stringMatching(/Leave the drone first/) });
      }

      // A person takes the pilot's seat and lifts off with the agent aboard.
      pilot = person('Flyer');
      pilot.p.pose = { ...pilot.p.pose, p: [PAD[0] - 5, PAD[1], PAD[2] + 2], t: Date.now() };
      world.handle(pilot.conn, pilot.p, { type: 'board' });
      expect(world.crew.seats).toEqual([pilot.p.info.id, a.id, null, null]);
      expect(world.drone.state.phase).toBe('piloted');
      const up: Vec3 = [PAD[0], PAD[1] + 5, PAD[2]];
      world.handle(pilot.conn, pilot.p, { type: 'drone', p: up, v: [0, 0, 0], yaw: 0.3, pitch: 0, roll: 0, rotor: 1, grounded: false });
      tick();
      const [, y] = a.player.pose.p;
      expect(flat(a.player.pose.p, up)).toBeLessThan(1.5); // in the cabin…
      expect(y).toBeGreaterThan(up[1]);
      expect(y).toBeLessThan(up[1] + DIMS.DRONE.body.roof); // …5 m up with it
      expect(service.status(KEY, a.id).position[1]).toBeCloseTo(y, 1);
      // It still looks around from its seat, the drone it sits in included.
      const seen = service.perception(KEY, a.id);
      expect(seen.visible.find((o) => o.id === 'drone')?.actions).toEqual(['leave']);
      expect(seen.visible.length).toBeGreaterThan(1);
      expect(seen.drone).toMatchObject({ phase: 'piloted', passengers: 1 });

      // Not in the air.
      await expect(act(a, { type: 'interact', target: 'drone' })).rejects.toMatchObject({ code: 'airborne' });
      expect(world.crew.seatOf(a.id)).toBe(1);

      // Back on the pad, turned half round from where it took off, it climbs out beside its
      // seat as the drone now stands, onto the deck: not back where it climbed in.
      const yaw = 0.3 + Math.PI;
      world.handle(pilot.conn, pilot.p, { type: 'drone', p: [...PAD], v: [0, 0, 0], yaw, pitch: 0, roll: 0, rotor: 0.4, grounded: true });
      const left = await act(a, { type: 'interact', target: 'drone' });
      expect(left.status).toBe('left');
      expect(left.avatar.body).toEqual({ kind: 'walking' });
      expect(world.crew.seatOf(a.id)).toBeNull();
      const out = a.position;
      expect(flat(left.avatar.position, out)).toBeLessThan(0.05);
      const beside = exitSpots({ position: [...PAD], yaw }, 1);
      expect(Math.min(...beside.map((c) => flat(out, c)))).toBeLessThan(0.7);
      const cabin = droneBodyBoxes([...PAD], yaw)[0];
      expect(flat(out, cabin.center)).toBeGreaterThan(Math.min(cabin.half[0], cabin.half[2]));
      expect(Math.abs(out[1] - PAD[1])).toBeLessThan(0.1);
      for (let i = 0; i < 60; i++) tick();
      expect(flat(a.position, out)).toBeLessThan(0.05); // stands there, on the deck
      expect(a.position[1]).toBeCloseTo(PAD[1], 1);
      world.handle(pilot.conn, pilot.p, { type: 'unboard', p: [PAD[0] - 5, PAD[1], PAD[2] + 2] });
      expect(world.drone.state.phase).toBe('landed');
    } finally {
      if (pilot) world.disconnect(pilot.p, pilot.conn);
      agents.remove(a);
    }
  });
});
