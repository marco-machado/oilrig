import { describe, expect, it } from 'vitest';
import { AUTO_DOOR, type DoorDef, type ServerMessage, type Vec3, findPlace, getLayout } from '@oilrig/shared';
import type { World } from '../../apps/server/src/world/world.ts';
import { makeWorld, who } from './helpers.ts';

// The sliding doors are automatic: a sensor over each doorway opens it for whoever comes near,
// from either side, and lets it shut once nobody has been near for a moment. These tests stand
// people around the real world's doors and move its clock by hand.

const doors = getLayout().doors;

/** A spot `across` metres out from a door (negative: inside) and `along` metres along it, at its floor. */
function at(d: DoorDef, across: number, along = 0): Vec3 {
  const [ox, oz] = d.outward;
  return [d.center[0] + ox * across + oz * along, d.center[1] - d.size[1] / 2, d.center[2] + oz * across - ox * along];
}

function person(world: World, name: string) {
  const got: ServerMessage[] = [];
  const conn = {
    send: (m: ServerMessage) => got.push(m),
    sendRaw(json: string) {
      got.push(JSON.parse(json));
      return true;
    },
    close: () => undefined,
  };
  const p = world.join(conn, who(name));
  return {
    p,
    got,
    stand(pos: Vec3) {
      p.pose = { ...p.pose, p: pos, t: Date.now() };
    },
  };
}

describe('automatic doors', () => {
  it('open for whoever comes near, from either side, stay open while they stand there and shut after they have gone', async () => {
    const world = await makeWorld();
    const walker = person(world, 'Walker');
    let t = 1_000_000;
    for (const d of doors) {
      for (const side of [1, -1]) {
        const label = `${d.id} from ${side > 0 ? 'outside' : 'inside'}`;
        walker.stand(at(d, side * (AUTO_DOOR.approach + 1)));
        world.updateDoors((t += 100));
        expect(world.doorStates()[d.id], label).toBe(false);
        expect(world.sw.isDoorOpen(d.id), label).toBe(false);
        // Coming up to it: open, for everyone.
        walker.got.length = 0;
        walker.stand(at(d, side * (AUTO_DOOR.approach - 0.2)));
        world.updateDoors((t += 100));
        expect(world.doorStates()[d.id], label).toBe(true);
        expect(world.sw.isDoorOpen(d.id), label).toBe(true);
        expect(walker.got).toContainEqual({ type: 'door', id: d.id, open: true, by: walker.p.info.id });
        // Standing in the doorway, however long.
        walker.stand(at(d, 0));
        world.updateDoors((t += 60_000));
        expect(world.doorStates()[d.id], label).toBe(true);
        // Through and away: it waits a moment, then shuts.
        walker.stand(at(d, -side * (AUTO_DOOR.approach + 1)));
        world.updateDoors((t += AUTO_DOOR.holdMs - 100));
        expect(world.doorStates()[d.id], label).toBe(true);
        world.updateDoors((t += 200));
        expect(world.doorStates()[d.id], label).toBe(false);
        expect(world.sw.isDoorOpen(d.id), label).toBe(false);
        expect(walker.got).toContainEqual({ type: 'door', id: d.id, open: false, by: '' });
      }
    }
    world.stop();
  });

  it('see only who is at the doorway: not someone past its end, nor on another level', async () => {
    const world = await makeWorld();
    const walker = person(world, 'Passer-by');
    let t = 2_000_000;
    for (const d of doors) {
      const half = Math.max(d.size[0], d.size[2]) / 2;
      const [x, y, z] = at(d, 1);
      for (const spot of [at(d, 1, half + AUTO_DOOR.beside + 0.5), at(d, 1, -(half + AUTO_DOOR.beside + 0.5)), [x, y + 6, z] as Vec3, [x, y - 6, z] as Vec3]) {
        walker.stand(spot);
        world.updateDoors((t += 100));
        expect(world.doorStates()[d.id], `${d.id} at ${spot.map((v) => v.toFixed(1))}`).toBe(false);
      }
    }
    world.stop();
  });

  it('never shut on anyone: closing one by hand is refused while its sensor sees someone', async () => {
    const world = await makeWorld();
    const inDoorway = person(world, 'In the doorway');
    const hurried = person(world, 'In a hurry');
    const d = doors[0];
    const t = 3_000_000;
    inDoorway.stand(at(d, 0.4));
    hurried.stand(at(d, AUTO_DOOR.approach + 0.6)); // within arm's reach of the API, beyond the sensor
    world.updateDoors(t);
    expect(world.doorStates()[d.id]).toBe(true);
    expect(world.setDoor(hurried.p, d.id, false, t + 100)).toMatchObject({ ok: false, code: 'held-open' });
    expect(world.sw.isDoorOpen(d.id)).toBe(true);
    // With the doorway clear it can be shut at once, without waiting for the sensor.
    inDoorway.stand(findPlace('helipad').position);
    expect(world.setDoor(hurried.p, d.id, false, t + 200)).toEqual({ ok: true, changed: true });
    expect(world.sw.isDoorOpen(d.id)).toBe(false);
    world.stop();
  });

  it('opened by hand from beyond the sensor, a door shuts again by itself', async () => {
    const world = await makeWorld();
    const someone = person(world, 'Reaching');
    const d = doors[0];
    const t = 4_000_000;
    someone.stand(at(d, AUTO_DOOR.approach + 0.6));
    world.updateDoors(t);
    expect(world.doorStates()[d.id]).toBe(false);
    expect(world.setDoor(someone.p, d.id, true, t)).toEqual({ ok: true, changed: true });
    world.updateDoors(t + AUTO_DOOR.holdMs - 100);
    expect(world.doorStates()[d.id]).toBe(true);
    world.updateDoors(t + AUTO_DOOR.holdMs + 100);
    expect(world.doorStates()[d.id]).toBe(false);
    world.stop();
  });
});
