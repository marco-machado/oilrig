import { beforeAll, describe, expect, it } from 'vitest';
import { AUTO_DOOR, DIMS, DRONE_EXTENT, PLAYER, type Vec3, droneSolids, findPlace, getLayout } from '@oilrig/shared';
import { AGENT_DT, Agent, type TaskResult } from '../../apps/server/src/agents/agent.ts';
import { NavigationMesh } from '../../apps/server/src/agents/navmesh.ts';
import type { World } from '../../apps/server/src/world/world.ts';
import { makeWorld } from './helpers.ts';

// AI agents plan routes on a navmesh generated from the colliders, and then walk them with
// the same character motor people use. These tests run that whole loop in simulated time.

let world: World;
let nav: NavigationMesh;

beforeAll(async () => {
  world = await makeWorld();
  nav = await NavigationMesh.build(world.sw);
});

const place = (id: string) => findPlace(id).position;
// The Bridge is one place, at its middle; its two ends are walked to by position.
const EAST_END: Vec3 = [3, DIMS.BRIDGE.floor, -6];
const WEST_END: Vec3 = [-15, DIMS.BRIDGE.floor, -9];

function spawn(at: Vec3, name = 'Walker') {
  return new Agent(world, nav, world.addAgent(name, at, 0), 'test-key');
}

/** Steps the simulation until the task settles (or a generous time limit passes). */
async function settle(a: Agent, task: Promise<TaskResult>, maxSeconds = 120) {
  let result: TaskResult | null = null;
  void task.then((r) => (result = r));
  for (let i = 0; i < maxSeconds / AGENT_DT && !result; i++) {
    a.step(AGENT_DT);
    if (i % 30 === 0) await Promise.resolve();
  }
  await Promise.resolve();
  return result as TaskResult | null;
}

describe('agent navigation', () => {
  it('walks from the terrace to every named place and to both ends of the Bridge, stairs and tower included', async () => {
    const a = spawn(place('terrace'));
    const ends = [
      { id: 'bridge (east end)', name: 'the east end of the Bridge', position: EAST_END },
      { id: 'bridge (west end)', name: 'the west end of the Bridge', position: WEST_END },
    ];
    for (const p of [...getLayout().places, ...ends]) {
      a.teleport(place('terrace'));
      const r = await settle(a, a.moveTo(p.position, p.name));
      expect(r?.status, `to ${p.id}: ${r?.message}`).toBe('arrived');
      const [x, y, z] = a.position;
      expect(Math.hypot(x - p.position[0], z - p.position[2]), p.id).toBeLessThan(0.6);
      expect(Math.abs(y - p.position[1]), p.id).toBeLessThan(0.3);
    }
    a.dispose();
  });

  it('the sliding doors open for it on its way, and shut once it has gone', async () => {
    const closed = () => getLayout().doors.every((d) => !world.sw.isDoorOpen(d.id));
    world.updateDoors(Date.now() + 60_000);
    expect(closed()).toBe(true);
    const a = spawn(place('terrace'));
    const r = await settle(a, a.moveTo(WEST_END, 'the west end of the Bridge'));
    expect(r?.status).toBe('arrived');
    expect(r?.doorsOpened.length).toBeGreaterThan(0);
    for (const id of r!.doorsOpened) expect(getLayout().doors.some((d) => d.id === id)).toBe(true);
    a.dispose();
    world.removeAgent(a.player);
    world.updateDoors(Date.now() + 120_000);
    expect(closed()).toBe(true);
  });

  it('credits a door opened on the last step of a walk only to that walk', async () => {
    const door = world.layout.doors.find((d) => d.id === 'door-south-1')!;
    const [x, y, z] = door.center;
    world.updateDoors(Date.now() + AUTO_DOOR.holdMs);
    // One millimetre outside the sensor, facing the door.
    const a = spawn([x, y - door.size[1] / 2, z + AUTO_DOOR.approach + 0.001]);
    try {
      expect(world.sw.isDoorOpen(door.id)).toBe(false);
      const walk = await settle(a, a.walk({ forward: 1, right: 0, seconds: AGENT_DT }));
      const turn = await settle(a, a.turnTo(Math.PI / 2));
      expect(world.sw.isDoorOpen(door.id)).toBe(true);
      expect(walk?.doorsOpened).toEqual([door.id]);
      expect(turn?.doorsOpened).toEqual([]);
    } finally {
      a.dispose();
      world.removeAgent(a.player);
      world.updateDoors(Date.now() + AUTO_DOOR.holdMs);
    }
  });

  it('keeps routes clear of furniture by at least the body radius', () => {
    const { R, world: physics, info } = world.sw;
    const body = new R.Capsule((PLAYER.height - 2 * PLAYER.radius) / 2 - 0.1, PLAYER.radius - 0.02);
    const furniture = (c: { handle: number }) => !!info.get(c.handle)?.object && info.get(c.handle)!.kind !== 'door';
    const routes: Array<[string, Vec3, string, Vec3]> = [
      ['bridge', place('bridge'), 'its east end', EAST_END],
      ['bridge', place('bridge'), 'its west end', WEST_END],
      ['firepit', place('firepit'), 'east-terrace', place('east-terrace')],
      ["the Bridge's west end", WEST_END, 'east-terrace', place('east-terrace')],
    ];
    for (const [from, start, to, end] of routes) {
      const path = nav.path(start, end);
      expect(path?.complete, `${from} → ${to}`).toBe(true);
      const pts = path!.points;
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]];
        const n = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.2);
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          const p = { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t + PLAYER.height / 2 + 0.05, z: a[2] + (b[2] - a[2]) * t };
          const hit = physics.intersectionWithShape(p, { x: 0, y: 0, z: 0, w: 1 }, body, undefined, undefined, undefined, undefined, furniture);
          expect(hit ? info.get(hit.handle)?.object : null, `${from} → ${to} at ${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBeNull();
        }
      }
    }
  });

  it('walks up to the parked drone and stops beside it, clear of its hull and its fans', async () => {
    const stand = { position: [...DIMS.DRONE.pad] as Vec3, yaw: 0 };
    world.sw.setDrone(stand);
    nav.setDrone(stand);
    try {
      const a = spawn(place('terrace'), 'Spotter');
      const r = await settle(a, a.moveTo(place('helipad'), 'Helipad'));
      expect(r?.status).toBe('nearest');
      const [x, , z] = a.position;
      // Outside every solid part of it by a body's width, and as near as the fans let anyone get.
      for (const solid of droneSolids(stand.position, 0)) {
        const dx = Math.abs(x - solid.center[0]);
        const dz = Math.abs(z - solid.center[2]);
        if (solid.shape === 'box') expect(dx > solid.half[0] + PLAYER.radius - 0.02 || dz > solid.half[2] + PLAYER.radius - 0.02).toBe(true);
        else expect(Math.hypot(dx, dz)).toBeGreaterThan(solid.radius + PLAYER.radius - 0.02);
      }
      expect(Math.hypot(x - 42, z)).toBeLessThan(DRONE_EXTENT.reach);
      // And from there it walks on round the drone to the far side of the pad.
      const far = await settle(a, a.moveTo([50, 20, 0], 'the far side'));
      expect(far?.status).toBe('arrived');
      a.dispose();
      world.removeAgent(a.player);
    } finally {
      world.sw.setDrone(null);
      nav.setDrone(null);
    }
  });

  it("asked to stand on the Bridge's roof, it gets as close as it can and stays on the deck", async () => {
    const a = spawn(place('terrace'), 'Climber');
    const r = await settle(a, a.moveTo([-8, 23.72, -5], 'the roof'));
    expect(['nearest', 'unreachable']).toContain(r?.status);
    expect(a.position[1]).toBeLessThan(20.5);
    expect(a.position[1]).toBeGreaterThan(19.9);
    a.dispose();
    world.removeAgent(a.player);
  });

  it('walking straight off the helipad edge is stopped by the net stop', async () => {
    const a = spawn(place('helipad'), 'Edge');
    await settle(a, a.turnTo(-Math.PI / 2)); // face east
    const r = await settle(a, a.walk({ forward: 1, right: 0, distance: 25, run: true }));
    expect(r?.status).toBe('blocked');
    expect(a.position[1]).toBeGreaterThan(19.5);
    expect(a.position[0]).toBeLessThan(54);
    a.dispose();
    world.removeAgent(a.player);
  });
});
