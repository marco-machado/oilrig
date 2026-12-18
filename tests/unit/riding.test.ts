import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DIMS, type ServerMessage, type Vec3, droneSolids, elevatorPose, exitSpots, inCar, inDoorway } from '@oilrig/shared';
import { AGENT_DT, type Agent, headingOf } from '../../apps/server/src/agents/agent.ts';
import { AgentManager } from '../../apps/server/src/agents/manager.ts';
import { EventLog } from '../../apps/server/src/api/events.ts';
import type { Action } from '../../apps/server/src/api/schemas.ts';
import { type ActionOutcome, ApiService } from '../../apps/server/src/api/service.ts';
import type { World } from '../../apps/server/src/world/world.ts';
import { makeWorld, who } from './helpers.ts';

// Agents ride the drone and the elevator the way people do, through the API's interact: they sit
// in the passenger seat of the drone, go wherever it goes and climb out beside it; they call the
// elevator, step in, press its button and are carried with its floor. These tests drive the real
// world, navmesh and motor through ApiService, stepping the agents as the server's loop does.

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

/** Runs an action through the API while the loop runs (`frame` at a time), until it answers. */
async function act(a: Agent, action: Action, opts: { wait?: boolean; timeoutMs?: number } = {}, frame = tick) {
  let answered = false;
  const r = service.act(KEY, a.id, action, opts).finally(() => (answered = true));
  r.catch(() => undefined); // a refusal is awaited by the caller, after the loop
  for (let i = 0; i < 7200 && !answered; i++) {
    frame();
    if (i % 2 === 0) await new Promise((r) => setImmediate(r));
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

  it('sits in the passenger seat, never the pilot’s, and goes where a person flies the drone', async () => {
    const a = agents.spawn(KEY, 'Rider', 'helipad');
    let pilot: ReturnType<typeof person> | null = null;
    try {
      await act(a, { type: 'turn', face: 'drone' });
      expect(actionsOf(a, 'drone')).toEqual(['board']);
      // Turned away from where the parked drone points, it sits down facing the way its cabin
      // does, as browsers draw it.
      const parked = Math.round(headingOf(world.dronePose().yaw));
      const away = (parked + 120) % 360;
      expect((await act(a, { type: 'turn', heading: away })).avatar.heading).toBe(away);

      const boarded = await act(a, { type: 'interact', target: 'drone' });
      expect(boarded.status).toBe('boarded');
      expect(boarded.avatar.body).toEqual({ kind: 'seated', seat: 1 });
      expect(boarded.avatar.heading).toBe(parked);
      expect(world.crew.seats).toEqual([null, a.id]);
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
      expect(world.crew.seats).toEqual([pilot.p.info.id, a.id]);
      expect(world.drone.state.phase).toBe('piloted');
      // The server limits travel by elapsed time. Space the three pilot
      // snapshots out to allow for spin-up, a five-metre climb, a turn and a landing.
      const start = Date.now();
      vi.useFakeTimers({ toFake: ['Date'], now: start });
      const up: Vec3 = [PAD[0], PAD[1] + 5, PAD[2]];
      vi.setSystemTime(start + 8_000);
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
      // Its view turns with the drone: what it faces, and the field of view look reports from.
      expect(seen.self.heading).toBe(Math.round(headingOf(0.3)));
      vi.setSystemTime(start + 12_000);
      world.handle(pilot.conn, pilot.p, { type: 'drone', p: up, v: [0, 0, 0], yaw: 1.3, pitch: 0, roll: 0, rotor: 1, grounded: false });
      tick();
      expect(service.status(KEY, a.id).heading).toBe(Math.round(headingOf(1.3)));
      expect(service.perception(KEY, a.id).self.heading).toBe(Math.round(headingOf(1.3)));

      // Not in the air.
      await expect(act(a, { type: 'interact', target: 'drone' })).rejects.toMatchObject({ code: 'airborne' });
      expect(world.crew.seatOf(a.id)).toBe(1);

      // Back on the pad, turned half round from where it took off, it climbs out beside its
      // seat as the drone now stands, onto the deck: not back where it climbed in.
      const yaw = 0.3 + Math.PI;
      vi.setSystemTime(start + 20_000);
      world.handle(pilot.conn, pilot.p, { type: 'drone', p: [...PAD], v: [0, 0, 0], yaw, pitch: 0, roll: 0, rotor: 0.4, grounded: true });
      expect(world.droneGrounded).toBe(true);
      const left = await act(a, { type: 'interact', target: 'drone' });
      expect(left.status).toBe('left');
      expect(left.avatar.body).toEqual({ kind: 'walking' });
      expect(left.avatar.heading).toBe(Math.round(headingOf(yaw))); // facing the way the cabin did
      expect(world.crew.seatOf(a.id)).toBeNull();
      const out = a.position;
      expect(flat(left.avatar.position, out)).toBeLessThan(0.05);
      const beside = exitSpots({ position: [...PAD], yaw }, 1);
      expect(Math.min(...beside.map((c) => flat(out, c)))).toBeLessThan(0.7);
      // Clear of everything solid of it: the hull, and the fans beside it.
      for (const solid of droneSolids([...PAD], yaw)) {
        expect(flat(out, solid.center)).toBeGreaterThan(solid.shape === 'box' ? Math.min(solid.half[0], solid.half[2]) : solid.radius);
      }
      expect(Math.abs(out[1] - PAD[1])).toBeLessThan(0.1);
      for (let i = 0; i < 60; i++) tick();
      expect(flat(a.position, out)).toBeLessThan(0.05); // stands there, on the deck
      expect(a.position[1]).toBeCloseTo(PAD[1], 1);
      world.handle(pilot.conn, pilot.p, { type: 'unboard', p: [PAD[0] - 5, PAD[1], PAD[2] + 2] });
      expect(world.drone.state.phase).toBe('landed');
    } finally {
      vi.useRealTimers();
      if (pilot) world.disconnect(pilot.p, pilot.conn);
      agents.remove(a);
    }
  });

  it('move_to drone ends beside the hull, parked or with someone at the controls on the pad, and boards from there', async () => {
    /** Whether `p` stands within the cabin's footprint, the drone standing as it does now. */
    const inCabin = (p: Vec3) => {
      const d = world.dronePose();
      const cabin = droneSolids(d.position, d.yaw)[0];
      if (cabin.shape !== 'box') throw new Error('the hull comes first, as a box');
      const dx = p[0] - cabin.center[0];
      const dz = p[2] - cabin.center[2];
      const c = Math.cos(d.yaw);
      const s = Math.sin(d.yaw);
      return Math.abs(dx * c - dz * s) < cabin.half[0] && Math.abs(dx * s + dz * c) < cabin.half[2];
    };
    const a = agents.spawn(KEY, 'Boarder', 'helipad');
    let pilot: ReturnType<typeof person> | null = null;
    try {
      expect(world.drone.state.phase).toBe('landed');
      expect((await act(a, { type: 'move_to', object: 'drone' })).status).toBe('arrived');
      expect(inCabin(a.position)).toBe(false);
      expect((await act(a, { type: 'interact', target: 'drone' })).status).toBe('boarded');
      expect((await act(a, { type: 'interact', target: 'drone' })).status).toBe('left');

      // Someone sits at the controls on the pad: the drone is no longer an obstacle on the
      // navmesh, but it stands there all the same.
      pilot = person('Holder');
      pilot.p.pose = { ...pilot.p.pose, p: [PAD[0] - 5, PAD[1], PAD[2] + 2], t: Date.now() };
      world.handle(pilot.conn, pilot.p, { type: 'board' });
      expect(world.drone.state.phase).toBe('piloted');
      expect(world.droneGrounded).toBe(true);
      const moved = await act(a, { type: 'move_to', object: 'drone' });
      expect(moved.status).toBe('arrived');
      expect(inCabin(a.position)).toBe(false);
      expect(flat(a.position, world.dronePose().position)).toBeLessThan(6);
      const boarded = await act(a, { type: 'interact', target: 'drone' });
      expect(boarded).toMatchObject({ status: 'boarded', avatar: { body: { kind: 'seated', seat: 1 } } });
      await act(a, { type: 'interact', target: 'drone' });
      world.handle(pilot.conn, pilot.p, { type: 'unboard', p: [PAD[0] - 5, PAD[1], PAD[2] + 2] });
      expect(world.drone.state.phase).toBe('landed');
    } finally {
      if (pilot) world.disconnect(pilot.p, pilot.conn);
      agents.remove(a);
    }
  });
});

describe('an agent in the elevator', () => {
  const { stops, x0, x1, z0, z1 } = DIMS.ELEVATOR;
  /** The car's floor and the watched agent's feet, each frame the agent stood in the car. */
  let riding: Array<[number, number]> = [];
  let watched: Agent | null = null;

  // A clock of its own: the car's timeline runs on server time, and a ride takes a while.
  beforeAll(() => void vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() }));
  afterAll(() => void vi.useRealTimers());

  /** 50 ms of the server's loop: due timers, then the car, then the agents' steps. */
  function frame() {
    vi.advanceTimersByTime(50);
    world.updateElevator(Date.now());
    for (let i = 0; i < 3; i++) agents.step(AGENT_DT);
    const carY = world.sw.elevatorCarY;
    if (watched && inCar(carY, watched.position)) riding.push([carY, watched.position[1]]);
  }
  const run = (a: Agent, action: Action, opts: { wait?: boolean; timeoutMs?: number } = {}) => act(a, action, opts, frame);
  const car = () => elevatorPose(world.elevator.state, Date.now());

  /** Calls the car to `stop` and runs the loop until it stands there with its doors open (at once if it already does). */
  function carAt(stop: 0 | 1) {
    world.elevator.call(stop, Date.now());
    for (let i = 0; i < 1200 && !(car().stop === stop && car().phase === 'open'); i++) frame();
    expect(car()).toMatchObject({ stop, phase: 'open' });
  }

  /** All the way from one stop to the other, the agent's feet stayed on the moving floor. */
  function expectCarried(from: number, to: number) {
    const lo = Math.min(stops[from], stops[to]);
    const hi = Math.max(stops[from], stops[to]);
    const between = riding.filter(([y]) => y > lo + 0.5 && y < hi - 0.5);
    expect(between.length).toBeGreaterThan(100); // a frame every 50 ms of an 11 s trip
    expect(Math.max(...riding.map(([carY, y]) => Math.abs(y - carY)))).toBeLessThan(0.1);
    const heights = between.map(([, y]) => y);
    expect(heights).toEqual([...heights].sort((p, q) => (from < to ? p - q : q - p)));
  }

  it('refuses what a person could not do there: the car’s button from outside, a call button out of reach, a walk into the empty shaft', async () => {
    const a = agents.spawn(KEY, 'Shaftwatcher', 'elevator-landing');
    try {
      expect(car()).toMatchObject({ stop: 1, phase: 'open' }); // up at the main deck
      await expect(run(a, { type: 'interact', target: 'lift-car' })).rejects.toMatchObject({ code: 'not-in-car', status: 409 });
      await expect(run(a, { type: 'interact', target: 'lift-call-1' })).rejects.toMatchObject({ code: 'too-far', status: 422 });

      // move_to the car does not wait for it, nor head into the shaft: it says what to press.
      const start = a.position;
      const blocked = await run(a, { type: 'move_to', object: 'lift-car' });
      expect(blocked.status).toBe('blocked');
      expect(blocked.message).toMatch(/main deck.*lift-call-0/);
      expect(flat(a.position, start)).toBeLessThan(0.05);

      // Sent into the shaft by its coordinates, it stops at the closed gate, on the landing.
      const shaft = await run(a, { type: 'move_to', position: [(x0 + x1) / 2, stops[0], (z0 + z1) / 2] });
      expect(['blocked', 'nearest']).toContain(shaft.status);
      expect(a.position[2]).toBeLessThan(z0);
      expect(a.position[1]).toBeCloseTo(stops[0], 1);
      expect(car()).toMatchObject({ stop: 1, phase: 'open' });
    } finally {
      agents.remove(a);
    }
  });

  it('rides down to the boat landing and back up, carried by the car’s floor, and walks out at each end', async () => {
    const a = agents.spawn(KEY, 'Liftrider', 'elevator-deck');
    watched = a;
    try {
      await run(a, { type: 'turn', face: 'lift-call-1' });
      expect(service.perception(KEY, a.id).visible.find((o) => o.id === 'lift-call-1')).toMatchObject({
        kind: 'elevator-button',
        actions: ['press'],
        state: 'at the main deck, doors open',
      });
      // Already here: pressing says so at once.
      const t0 = Date.now();
      expect(await run(a, { type: 'interact', target: 'lift-call-1' })).toMatchObject({ status: 'here', message: expect.stringMatching(/here at the main deck/) });
      expect(Date.now() - t0).toBeLessThan(200);

      expect((await run(a, { type: 'move_to', object: 'lift-car' })).status).toBe('arrived');
      expect(inCar(stops[1], a.position)).toBe(true);
      expect(actionsOf(a, 'lift-car')).toEqual(['press']);

      riding = [];
      const down = await run(a, { type: 'interact', target: 'lift-car' });
      expect(down).toMatchObject({ status: 'here', message: expect.stringMatching(/at the boat landing, doors open/) });
      expect(car()).toMatchObject({ stop: 0, phase: 'open' });
      expect(a.position[1]).toBeCloseTo(stops[0], 1);
      expectCarried(1, 0);
      const landed = await run(a, { type: 'move_to', place: 'boat-landing' });
      expect(landed.status).toBe('arrived');
      expect(a.position[1]).toBeCloseTo(stops[0], 1);

      // The car waits there with its doors open: back in, and up.
      expect((await run(a, { type: 'move_to', object: 'lift-car' })).status).toBe('arrived');
      riding = [];
      expect((await run(a, { type: 'interact', target: 'lift-car' })).status).toBe('here');
      expect(a.position[1]).toBeCloseTo(stops[1], 1);
      expectCarried(0, 1);
      expect((await run(a, { type: 'move_to', place: 'elevator-deck' })).status).toBe('arrived');
      expect(a.position[1]).toBeCloseTo(stops[1], 1);
    } finally {
      watched = null;
      agents.remove(a);
    }
  });

  it('a call button brings the car: the answer comes when its doors stand open there, or says it is still coming', async () => {
    const a = agents.spawn(KEY, 'Caller', 'elevator-landing');
    try {
      expect(car().stop).toBe(1);
      const t0 = Date.now();
      const called = await run(a, { type: 'interact', target: 'lift-call-0' }, { wait: false });
      expect(called.status).toBe('moving');
      const eta = Number(/about (\d+) s/.exec(called.message)?.[1]);
      expect(eta).toBeGreaterThan(10); // the doors, 17 m of shaft, the doors

      const short = await run(a, { type: 'interact', target: 'lift-call-0' }, { timeoutMs: 2000 });
      expect(short).toMatchObject({ status: 'moving', message: expect.stringMatching(/still on its way to the boat landing/) });
      expect(car().stop).not.toBe(0);

      const came = await run(a, { type: 'interact', target: 'lift-call-0' });
      expect(came).toMatchObject({ status: 'here', message: expect.stringMatching(/here at the boat landing, doors open/) });
      expect(car()).toMatchObject({ stop: 0, phase: 'open' });
      expect(Math.abs((Date.now() - t0) / 1000 - eta)).toBeLessThan(1.5);
    } finally {
      agents.remove(a);
    }
  });

  describe('move_to with elevator', () => {
    /** Long enough for a walk to the button, a call to the other stop, the ride and a walk out. */
    const long = { timeoutMs: 300_000 };
    /** Whether the watched agent stood in the car in any frame since `riding` was emptied. */
    const wasInCar = () => riding.length > 0;
    afterAll(() => void (watched = null));

    it('rides down from the main deck to the boat landing, calling the car up first, and back up again', async () => {
      carAt(0);
      const a = agents.spawn(KEY, 'Commuter', 'terrace');
      watched = a;
      try {
        riding = [];
        const down = await run(a, { type: 'move_to', place: 'boat-landing', elevator: true }, long);
        expect(down.status).toBe('arrived');
        expect(down.message).toMatch(/by the elevator/);
        expect(a.position[1]).toBeCloseTo(stops[0], 1);
        expectCarried(1, 0);

        riding = [];
        const up = await run(a, { type: 'move_to', place: 'terrace', elevator: true }, long);
        expect(up).toMatchObject({ status: 'arrived', message: expect.stringMatching(/by the elevator/) });
        expect(Math.abs(a.position[1] - stops[1])).toBeLessThan(0.3); // the terrace, a step above the stop
        expectCarried(0, 1);
      } finally {
        agents.remove(a);
      }
    });

    it('with elevator, a target on its own level is a plain walk; without it, the way down is the stairs', async () => {
      const a = agents.spawn(KEY, 'Stairwalker', 'terrace');
      watched = a;
      try {
        riding = [];
        const same = await run(a, { type: 'move_to', place: 'elevator-deck', elevator: true }, long);
        expect(same).toMatchObject({ status: 'arrived', message: 'Arrived at Elevator (main deck).' });
        expect(wasInCar()).toBe(false);

        const down = await run(a, { type: 'move_to', place: 'boat-landing' }, long);
        expect(down).toMatchObject({ status: 'arrived', message: expect.not.stringMatching(/elevator/) });
        expect(a.position[1]).toBeCloseTo(stops[0], 1);
        expect(wasInCar()).toBe(false);
      } finally {
        agents.remove(a);
      }
    });

    it('stopped on the way, it stands in the car; move_to with elevator again finishes the trip', async () => {
      const a = agents.spawn(KEY, 'Hesitant', 'elevator-landing');
      watched = a;
      try {
        const going = await run(a, { type: 'move_to', place: 'terrace', elevator: true }, { wait: false });
        expect(going.status).toBe('moving');
        // Past the call button and into the car, and on the way up.
        const carried = () => car().phase === 'travel' && inCar(world.sw.elevatorCarY, a.position);
        for (let i = 0; i < 3600 && !carried(); i++) frame();
        expect(carried()).toBe(true);
        expect(service.status(KEY, a.id).task).toBe('move_to');
        await run(a, { type: 'stop' });
        expect(a.previousResult).toMatchObject({ task: 'move_to', status: 'interrupted' });
        expect(inCar(world.sw.elevatorCarY, a.position)).toBe(true);
        expect(service.status(KEY, a.id).task).toBeNull();

        const on = await run(a, { type: 'move_to', place: 'terrace', elevator: true }, long);
        expect(on).toMatchObject({ status: 'arrived', message: expect.stringMatching(/by the elevator/) });
        expect(Math.abs(a.position[1] - stops[1])).toBeLessThan(0.3);
      } finally {
        agents.remove(a);
      }
    });
  });

  it('a call that another call takes over answers not-coming as soon as it is dropped, not after the wait', async () => {
    carAt(1);
    const a = agents.spawn(KEY, 'Jilted', 'elevator-landing');
    const b = agents.spawn(KEY, 'Interloper', 'elevator-deck');
    try {
      // As the doors close at the main deck to come down, someone there calls the car back: it
      // reopens there, and the call from the boat landing is dropped.
      let called = false;
      const meddle = () => {
        frame();
        if (!called && car().stop === 1 && car().phase === 'closing') {
          called = true;
          expect(world.callElevator(b.player, 1, Date.now()).ok).toBe(true);
        }
      };
      const t0 = Date.now();
      const r = await act(a, { type: 'interact', target: 'lift-call-0' }, { timeoutMs: 60_000 }, meddle);
      expect(called).toBe(true);
      expect(r).toMatchObject({ status: 'not-coming', message: expect.stringMatching(/again.*lift-call-0/) });
      expect(Date.now() - t0).toBeLessThan(DIMS.ELEVATOR.dwellMs + DIMS.ELEVATOR.doorMs + 500);
      expect(car().stop).toBe(1);

      // Dropped while the car stands open there, before it sets off, which nobody is told of:
      // the answer comes when the car would have set off.
      let dropped = false;
      const meddleOpen = () => {
        frame();
        if (!dropped && car().phase === 'open' && world.elevator.pending === 0) {
          dropped = true;
          expect(world.callElevator(b.player, 1, Date.now()).ok).toBe(true);
        }
      };
      const t1 = Date.now();
      const again = await act(a, { type: 'interact', target: 'lift-call-0' }, { timeoutMs: 60_000 }, meddleOpen);
      expect(dropped).toBe(true);
      expect(again.status).toBe('not-coming');
      expect(Date.now() - t1).toBeLessThan(DIMS.ELEVATOR.dwellMs + DIMS.ELEVATOR.doorMs + 500);
    } finally {
      agents.remove(a);
      agents.remove(b);
    }
  });

  it('a call dropped while someone holds the doors open past the dwell answers not-coming within a second or so, not at the deadline', async () => {
    carAt(1);
    const a = agents.spawn(KEY, 'Patient', 'elevator-landing');
    const b = agents.spawn(KEY, 'Presser', 'elevator-deck');
    const keeper = person('Doorkeeper');
    try {
      // Someone stands in the main deck's doorway: the car stays there with its doors open.
      const { door } = DIMS.ELEVATOR;
      keeper.p.pose = { ...keeper.p.pose, p: [(door.x0 + door.x1) / 2, stops[1], z0], t: Date.now() };
      expect(inDoorway(1, keeper.p.pose.p)).toBe(true);
      const t0 = Date.now();
      let pressed = 0;
      const meddle = () => {
        frame();
        // Well past the dwell, someone presses the button at the main deck, where the car stands:
        // the call from the boat landing is dropped, and nothing about the car is announced.
        if (!pressed && Date.now() - t0 > DIMS.ELEVATOR.dwellMs + 2000) {
          expect(car()).toMatchObject({ stop: 1, phase: 'open' });
          expect(world.elevator.pending).toBe(0);
          pressed = Date.now();
          expect(world.callElevator(b.player, 1, pressed).ok).toBe(true);
          expect(world.elevator.pending).toBeNull();
        }
      };
      const r = await act(a, { type: 'interact', target: 'lift-call-0' }, { timeoutMs: 60_000 }, meddle);
      expect(pressed).toBeGreaterThan(0);
      expect(r.status).toBe('not-coming');
      expect(Date.now() - pressed).toBeLessThan(1500);
    } finally {
      world.disconnect(keeper.p, keeper.conn);
      agents.remove(a);
      agents.remove(b);
    }
  });

  it('a move_to that is blocked stops the move under way: the avatar stands still, and that move ends interrupted', async () => {
    carAt(0);
    const a = agents.spawn(KEY, 'Changer', 'elevator-deck');
    try {
      let first: ActionOutcome | null = null;
      void service.act(KEY, a.id, { type: 'move_to', place: 'helipad' }).then((r) => (first = r));
      for (let i = 0; i < 20; i++) frame();
      expect(a.currentTask).toBe('move_to');
      // The car is down at the boat landing: a move into it is blocked at once.
      const blocked = await run(a, { type: 'move_to', object: 'lift-car' });
      expect(blocked).toMatchObject({ status: 'blocked', avatar: { task: null } });
      // It comes to rest within a step or so, where a walk goes on for metres.
      const at = a.position;
      for (let i = 0; i < 60; i++) frame();
      await new Promise((r) => setImmediate(r));
      expect(flat(a.position, at)).toBeLessThan(0.2);
      expect(first).toMatchObject({ status: 'interrupted', message: 'Interrupted by a new command.' });
    } finally {
      agents.remove(a);
    }
  });
});
