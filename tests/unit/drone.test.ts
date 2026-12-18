import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  DIMS,
  MANTA_COMFORT_CONFIG as comfort,
  DRONE_SAFE_Y,
  DRONE_TIMING,
  type DronePhase,
  type DroneRecall,
  DroneAutopilot,
  DroneFlight,
  DroneFlyMsg,
  DRONE_EXTENT,
  DRONE_FANS,
  DroneScheduler,
  type ServerMessage,
  PAD_YAW,
  PLAYER,
  type StaticWorld,
  type Vec3,
  droneClearPath,
  dronePose,
  droneSolids,
  exitSpots,
  skidsSupported,
} from '@oilrig/shared';
import { makeWorld, motor, walk, world as staticWorld, who } from './helpers.ts';

// The drone is a schedule plus a pure pose function when nobody flies it, and a flight model
// run by the pilot's browser when someone does. These tests fly it in simulated time and check
// what an observer would notice: where it lands, that it never jumps, dips into the deck or
// skims the sea, that it waits for a clear pad, that it is solid while parked (hull and fans:
// the fans stand at chest height, so it is walked around), and that people can board it, fly
// it, land it somewhere else and climb out.

const PAD = DIMS.DRONE.pad;
const STEP = 100;

function fly(sched: DroneScheduler, from: number, ms: number, each?: (now: number) => void) {
  const phases: DronePhase[] = [sched.state.phase];
  for (let now = from; now <= from + ms; now += STEP) {
    sched.update(now);
    if (phases[phases.length - 1] !== sched.state.phase) phases.push(sched.state.phase);
    each?.(now);
  }
  return phases;
}

const opts = { intervalMs: 10 * 60_000, stayMs: 2 * 60_000, firstArrivalMs: 1000, seed: 1 };

/** A fake browser connection that records what the server sends. */
function connection() {
  const got: ServerMessage[] = [];
  return {
    got,
    conn: {
      send: (m: ServerMessage) => got.push(m),
      sendRaw(json: string) {
        got.push(JSON.parse(json));
        return true;
      },
      close: () => undefined,
    },
    last<T extends ServerMessage['type']>(type: T) {
      return [...got].reverse().find((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
    },
  };
}

describe('drone schedule', () => {
  it('arrives, lands on the pad, spins down, spins up and leaves, moving smoothly throughout', () => {
    const t0 = 1_000_000;
    const s = new DroneScheduler(opts, t0);
    let prev: Vec3 | null = null;
    let maxJump = 0;
    let lowestOverPad = Infinity;
    let lowestElsewhere = Infinity;
    let landedAt: Vec3 | null = null;
    let minRotorLanded = 1;
    let rotorAtLiftoff = 0;
    let clearBeforeLeaving = true;
    const phases = fly(s, t0, 6 * 60_000, (now) => {
      const p = dronePose(s.state, now);
      if (!p.visible) {
        prev = null;
        return;
      }
      if (prev) maxJump = Math.max(maxJump, Math.hypot(p.position[0] - prev[0], p.position[1] - prev[1], p.position[2] - prev[2]));
      prev = p.position;
      const overPad = Math.abs(p.position[0] - PAD[0]) < 10 && Math.abs(p.position[2] - PAD[2]) < 10;
      if (overPad) lowestOverPad = Math.min(lowestOverPad, p.position[1]);
      else lowestElsewhere = Math.min(lowestElsewhere, p.position[1]);
      // It sets off over the top of its climb, by then within a few metres of the safe height
      // and well above the tallest thing on the platform (the windsock, 24.6 m).
      if (s.state.phase === 'depart' && Math.hypot(p.position[0] - PAD[0], p.position[2] - PAD[2]) > 1 && p.position[1] < DRONE_SAFE_Y - 3.1) clearBeforeLeaving = false;
      if (s.state.phase === 'landed') {
        landedAt = p.position;
        minRotorLanded = Math.min(minRotorLanded, p.rotor);
        if (s.state.until - now <= STEP) rotorAtLiftoff = p.rotor;
      }
    });
    expect(phases).toEqual(['away', 'approach', 'descend', 'landed', 'depart', 'away']);
    expect(landedAt![0]).toBeCloseTo(PAD[0], 2);
    expect(landedAt![1]).toBeCloseTo(PAD[1], 2);
    expect(landedAt![2]).toBeCloseTo(PAD[2], 2);
    expect(lowestOverPad).toBeGreaterThanOrEqual(PAD[1] - 1e-6); // never sinks into the deck
    expect(lowestElsewhere).toBeGreaterThan(20); // never skims the sea
    expect(maxJump).toBeLessThan(40 * (STEP / 1000) + 0.5); // no faster than it can fly
    expect(minRotorLanded).toBeLessThan(0.01); // motors off while parked
    expect(rotorAtLiftoff).toBeGreaterThan(0.95); // back at full rpm before lifting
    expect(clearBeforeLeaving).toBe(true); // up clear of the platform before it moves off
  });

  it('starts parked on the pad when asked to, ready to fly', () => {
    const s = new DroneScheduler({ ...opts, startLanded: true }, 5_000_000);
    expect(s.state.phase).toBe('landed');
    expect(s.pose(5_000_000).position).toEqual([...PAD]);
    expect(s.pose(5_000_000).rotor).toBeLessThan(0.01);
  });

  it('holds off while someone stands on the landing circle, then lands once they leave', () => {
    const t0 = 2_000_000;
    let occupied = true;
    const s = new DroneScheduler(opts, t0, { padOccupied: () => occupied });
    const phases = fly(s, t0, DRONE_TIMING.approachMs + 30_000);
    expect(phases).toEqual(['away', 'approach', 'hold']);
    const holdPose = s.pose(t0 + DRONE_TIMING.approachMs + 30_000);
    expect(holdPose.position[1] - PAD[1]).toBeGreaterThan(12); // waiting well above the deck
    occupied = false;
    const after = fly(s, t0 + DRONE_TIMING.approachMs + 30_000, DRONE_TIMING.descendMs + 5000);
    expect(after).toEqual(['hold', 'descend', 'landed']);
  });

  it('waves off if someone walks onto the pad during the descent', () => {
    const t0 = 3_000_000;
    let occupied = false;
    const s = new DroneScheduler(opts, t0, { padOccupied: () => occupied });
    fly(s, t0, DRONE_TIMING.approachMs + 5000);
    expect(s.state.phase).toBe('descend');
    occupied = true;
    const now = t0 + DRONE_TIMING.approachMs + 5100;
    const before = s.pose(now);
    s.update(now);
    expect(s.state.phase).toBe('hold');
    // It does not stop dead in the air: it carries the descent on and swings up out of it.
    const sinking = dronePose(s.state, now + 200).velocity;
    expect(Math.hypot(...before.velocity)).toBeGreaterThan(2);
    expect(Math.hypot(sinking[0] - before.velocity[0], sinking[1] - before.velocity[1], sinking[2] - before.velocity[2])).toBeLessThan(2.5);
    let lowest = Infinity;
    for (let t = now; t < now + DRONE_TIMING.holdSettleMs; t += STEP) lowest = Math.min(lowest, s.pose(t).position[1] - PAD[1]);
    expect(lowest).toBeGreaterThan(before.position[1] - PAD[1] - 2); // and sinks little further meanwhile
    const later = s.pose(now + DRONE_TIMING.holdSettleMs + 1000);
    expect(later.position[1] - PAD[1]).toBeGreaterThan(12); // climbed back to the hover point
  });

  it('comes in from downwind on the open-sea side', () => {
    const t0 = 4_000_000;
    const a = new DroneScheduler(opts, t0, { windDirection: () => 100 });
    fly(a, t0, 2000);
    expect(a.state.bearing).toBe(100);
    expect(dronePose(a.state, a.state.t0 + 1000).position[0]).toBeGreaterThan(PAD[0] + 1000); // far out to the east
    const b = new DroneScheduler(opts, t0, { windDirection: () => 290 });
    fly(b, t0, 2000);
    expect(b.state.bearing).toBeGreaterThanOrEqual(40);
    expect(b.state.bearing).toBeLessThanOrEqual(140);
  });

  it('never leaves on its own with someone aboard', () => {
    const t0 = 6_000_000;
    let aboard = true;
    const s = new DroneScheduler({ ...opts, startLanded: true }, t0, { aboard: () => aboard });
    fly(s, t0, opts.stayMs + 60_000);
    expect(s.state.phase).toBe('landed');
    aboard = false;
    fly(s, t0 + opts.stayMs + 60_000, 40_000);
    expect(s.state.phase).toBe('depart');
  });
});

describe('calling the drone home', () => {
  /** Runs the schedule from `from` until the drone touches down: when, where, and the farthest from the pad it went on the way. */
  function untilLanded(s: DroneScheduler, from: number) {
    let farthest = 0;
    let now = from;
    for (; s.state.phase !== 'landed' && now < from + 10 * 60_000; now += STEP) {
      s.update(now);
      const p = s.pose(now).position;
      farthest = Math.max(farthest, Math.hypot(p[0] - PAD[0], p[2] - PAD[2]));
    }
    return { at: now - STEP, where: s.state.from, farthest };
  }

  /** The touchdown time a recall promised (NaN, which no landing matches, if it promised none). */
  const etaOf = (r: DroneRecall) => (r.ok && r.eta !== null ? r.eta : NaN);

  /** It touched down on the pad at the time it said, give or take the schedule's ticks. */
  function landedAsPromised(landed: ReturnType<typeof untilLanded>, eta: number) {
    expect(landed.where).toEqual([...PAD]);
    expect(landed.at).toBeGreaterThanOrEqual(eta);
    expect(landed.at).toBeLessThanOrEqual(eta + 2 * STEP);
  }

  /** Parked off the pad, on the terrace, where a pilot left it. */
  function parkedOnTerrace(t0: number, hooks: { aboard?: () => boolean } = {}) {
    const s = new DroneScheduler({ ...opts, startLanded: true }, t0, hooks);
    const terrace: Vec3 = [-14, 20.05, 6];
    s.takeControl(t0);
    s.track(terrace, 1);
    s.release(t0, terrace, 1, true);
    return s;
  }

  it('away, it sets out at once instead of at its next visit, and lands when it said it would', () => {
    const t0 = 7_000_000;
    const s = new DroneScheduler({ ...opts, firstArrivalMs: 60 * 60_000 }, t0);
    const r = s.recall(t0 + 1000);
    expect(r).toMatchObject({ ok: true, status: 'coming' });
    expect(s.state.phase).toBe('approach');
    landedAsPromised(untilLanded(s, t0 + 1000), etaOf(r));
  });

  it('leaving, it brakes from the speed it had, turns round and flies straight back to the pad', () => {
    const t0 = 8_000_000;
    const s = new DroneScheduler({ ...opts, startLanded: true }, t0);
    fly(s, t0, opts.stayMs + 20_000);
    expect(s.state.phase).toBe('depart');
    const now = t0 + opts.stayMs + 20_000;
    const there = s.pose(now).position;
    const speed = Math.hypot(...s.pose(now).velocity);
    const out = Math.hypot(there[0] - PAD[0], there[2] - PAD[2]);
    expect(out).toBeGreaterThan(100); // well on its way out to sea
    expect(speed).toBeGreaterThan(20);
    const r = s.recall(now);
    expect(r).toMatchObject({ ok: true, status: 'coming' });
    expect(s.state.phase).toBe('return');
    expect(s.pose(now).position).toEqual(there); // no jump: it carries on from where it was
    // Nor a dead stop: a moment later it is still going nearly as fast, and slowing.
    const after = Math.hypot(...s.pose(now + 300).velocity);
    expect(after).toBeGreaterThan(speed - 4);
    expect(after).toBeLessThan(speed);
    const landed = untilLanded(s, now);
    // It goes no further out than a machine braking at two thirds of a g must.
    expect(landed.farthest).toBeLessThanOrEqual(out + (speed * speed) / (2 * 6) + 0.5);
    landedAsPromised(landed, etaOf(r));
  });

  it('left by its pilot in the air, it brakes from no more speed than it can fly at and keeps above the sea', () => {
    const t0 = 8_500_000;
    const leave = (position: Vec3, velocity: Vec3) => {
      const s = new DroneScheduler({ ...opts, startLanded: true }, t0);
      s.takeControl(t0);
      s.release(t0, position, 0, false, velocity);
      expect(s.state.phase).toBe('return');
      let farthest = 0;
      let lowest = Infinity;
      for (let now = t0; now < t0 + 120_000 && s.state.phase === 'return'; now += STEP) {
        s.update(now);
        const p = s.pose(now).position;
        farthest = Math.max(farthest, Math.hypot(p[0] - position[0], p[2] - position[2]));
        lowest = Math.min(lowest, p[1]);
      }
      return { farthest, lowest, s };
    };
    // A browser that claims an absurd speed as it drops out sends the drone no further than a real one would go.
    const absurd = leave([PAD[0] + 100, 40, 0], [1e6, 0, 0]);
    expect(absurd.farthest).toBeLessThan(140);
    expect(absurd.s.state.phase).not.toBe('return'); // and it is on its way down to the pad within two minutes
    // Let go while descending fast just above the floor over the sea: it does not sink through it.
    const sinking = leave([PAD[0] + 100, 11, 0], [30, -5, 0]);
    expect(sinking.lowest).toBeGreaterThanOrEqual(DIMS.DRONE.minSeaAltitude);
    expect(sinking.farthest).toBeGreaterThan(50); // still carrying its speed on
  });

  it('on its way in already, nothing changes: it says so and when it will land', () => {
    const t0 = 9_000_000;
    let occupied = false;
    const inbound = new DroneScheduler(opts, t0, { padOccupied: () => occupied });
    const returning = new DroneScheduler({ ...opts, startLanded: true }, t0);
    returning.takeControl(t0);
    returning.release(t0, [PAD[0] + 60, 40, 0], 0, false);
    const cases: Array<[DronePhase, DroneScheduler, number]> = [];
    fly(inbound, t0, 2000);
    cases.push(['approach', inbound, t0 + 2000]);
    cases.push(['return', returning, t0 + 2000]);
    for (const [phase, s, now] of cases) {
      expect(s.state.phase).toBe(phase);
      const before = structuredClone(s.state);
      const r = s.recall(now);
      expect(r).toMatchObject({ ok: true, status: 'already-coming' });
      expect(s.state).toEqual(before);
      landedAsPromised(untilLanded(s, now), etaOf(r));
    }
    // Waiting over the pad for someone to step off the landing circle, and on the way down.
    const holding = new DroneScheduler(opts, t0, { padOccupied: () => occupied });
    occupied = true;
    fly(holding, t0, DRONE_TIMING.approachMs + 10_000);
    expect(holding.state.phase).toBe('hold');
    const held = holding.recall(t0 + DRONE_TIMING.approachMs + 10_000);
    expect(held).toMatchObject({ ok: true, status: 'already-coming' });
    occupied = false;
    landedAsPromised(untilLanded(holding, t0 + DRONE_TIMING.approachMs + 10_000), etaOf(held));
    const descending = new DroneScheduler(opts, t0);
    fly(descending, t0, DRONE_TIMING.approachMs + 10_000);
    expect(descending.state.phase).toBe('descend');
    const down = descending.recall(t0 + DRONE_TIMING.approachMs + 10_000);
    expect(down).toMatchObject({ ok: true, status: 'already-coming' });
    landedAsPromised(untilLanded(descending, t0 + DRONE_TIMING.approachMs + 10_000), etaOf(down));
  });

  it('parked on the pad, it is home already, also where a pilot set it down a little off the centre', () => {
    const t0 = 10_000_000;
    const s = new DroneScheduler({ ...opts, startLanded: true }, t0);
    const before = structuredClone(s.state);
    expect(s.recall(t0)).toEqual({ ok: true, status: 'here', eta: null });
    expect(s.state).toEqual(before);
    s.takeControl(t0);
    s.release(t0, [PAD[0] + 1.5, PAD[1], PAD[2] - 1], 0, true);
    expect(s.recall(t0 + 1000)).toEqual({ ok: true, status: 'here', eta: null });
  });

  it('parked elsewhere with nobody aboard, it flies home; with someone aboard, or while flown, it stays', () => {
    const t0 = 11_000_000;
    let aboard = true;
    const s = parkedOnTerrace(t0, { aboard: () => aboard });
    const before = structuredClone(s.state);
    expect(s.recall(t0 + 1000)).toEqual({ ok: false, code: 'occupied' });
    expect(s.state).toEqual(before);
    aboard = false;
    const r = s.recall(t0 + 2000);
    expect(r).toMatchObject({ ok: true, status: 'coming' });
    fly(s, t0 + 2000, DRONE_TIMING.spinUpMs + 1000);
    // The same way home as a drone its pilot let go of in the air: up clear of the platform first.
    expect(s.state.phase).toBe('return');
    expect(s.state.route![1][1]).toBeGreaterThanOrEqual(DRONE_SAFE_Y);
    landedAsPromised(untilLanded(s, t0 + 3000 + DRONE_TIMING.spinUpMs), etaOf(r));

    const flown = new DroneScheduler({ ...opts, startLanded: true }, t0);
    flown.takeControl(t0);
    const piloted = structuredClone(flown.state);
    expect(flown.recall(t0 + 1000)).toEqual({ ok: false, code: 'piloted' });
    expect(flown.state).toEqual(piloted);
  });

  it('parked elsewhere, it spins its rotors up where it stands and lifts off only at full speed', () => {
    const t0 = 12_000_000;
    const s = parkedOnTerrace(t0);
    const parked = s.pose(t0).position;
    const called = t0 + 10_000; // long after its rotors stopped
    let r: DroneRecall | null = null;
    let again: DroneRecall | null = null;
    let lastRotor = s.pose(t0).rotor;
    let maxRotorStep = 0;
    let rose: { at: number; rotor: number } | null = null;
    for (let now = t0; now <= called + DRONE_TIMING.spinUpMs + 5000; now += STEP) {
      if (now === called) r = s.recall(now);
      if (now === called + DRONE_TIMING.spinUpMs / 2) again = s.recall(now);
      s.update(now);
      const p = s.pose(now);
      maxRotorStep = Math.max(maxRotorStep, Math.abs(p.rotor - lastRotor));
      lastRotor = p.rotor;
      if (!rose && p.position[1] > parked[1] + 1e-6) rose = { at: now, rotor: p.rotor };
      if (!rose) expect(p.position).toEqual(parked); // on the ground where it was
    }
    expect(r).toMatchObject({ ok: true, status: 'coming' });
    // A second call while it spins up changes nothing and promises the same landing.
    expect(again).toEqual({ ok: true, status: 'already-coming', eta: etaOf(r!) });
    // Up off the ground after the spin-up, not before, and at flying speed.
    expect(rose!.at).toBeGreaterThanOrEqual(called + DRONE_TIMING.spinUpMs);
    expect(rose!.rotor).toBeGreaterThan(0.99);
    // A smooth ramp over the 6 s spin-up changes by at most 1.5 x 100/6000 = 0.025 a tick; going from still to full at once is 1.
    expect(maxRotorStep).toBeLessThan(0.05);
    landedAsPromised(untilLanded(s, called + DRONE_TIMING.spinUpMs + 5000 + STEP), etaOf(r!));
  });

  it('a pilot who takes the controls while it spins up for home cancels the call', () => {
    const t0 = 13_000_000;
    const s = parkedOnTerrace(t0);
    const parked = s.pose(t0).position;
    expect(s.recall(t0 + 10_000)).toMatchObject({ ok: true, status: 'coming' });
    expect(s.takeControl(t0 + 12_000)).toBe(true);
    expect(s.state.recalled).toBeUndefined();
    s.release(t0 + 13_000, parked, 1, true);
    // Set down again where it was, it stays there past the time it would have lifted off for home.
    expect(fly(s, t0 + 13_000, DRONE_TIMING.spinUpMs + 10_000)).toEqual(['landed']);
    expect(s.pose(t0 + 13_000 + DRONE_TIMING.spinUpMs + 10_000).position).toEqual(parked);
  });

  it('someone who climbs in while it spins up for home keeps it there; it flies home once they climb out', () => {
    const t0 = 14_000_000;
    let aboard = false;
    const s = parkedOnTerrace(t0, { aboard: () => aboard });
    const r = s.recall(t0 + 10_000);
    expect(r).toMatchObject({ ok: true, status: 'coming' });
    aboard = true;
    expect(fly(s, t0 + 10_000, DRONE_TIMING.spinUpMs + 10_000)).toEqual(['landed']);
    aboard = false;
    expect(fly(s, t0 + 20_000 + DRONE_TIMING.spinUpMs, 40_000)).toEqual(['landed', 'return']);
    expect(untilLanded(s, t0 + 60_000 + DRONE_TIMING.spinUpMs).where).toEqual([...PAD]);
  });
});

describe('drone colliders', () => {
  it('once parked it is solid: walking onto the pad stops at the nose, within reach to board; after it leaves the way is clear', async () => {
    const sw = await staticWorld({});
    sw.setDrone({ position: [...PAD], yaw: PAD_YAW }); // nose west, towards the gangway
    const m = motor(sw, [31, 20, 0]);
    const blocked = walk(m, [[52, 0]]);
    expect(blocked.reached).toBe(false);
    expect(blocked.final[0]).toBeLessThan(PAD[0] + DIMS.DRONE.body.nose);
    // Near enough to climb in from there (the server lets a person board from 6 m).
    expect(Math.hypot(blocked.final[0] - PAD[0], blocked.final[2] - PAD[2])).toBeLessThan(6);
    sw.setDrone(null);
    expect(walk(m, [[46, 0]]).reached).toBe(true);
  });

  it('a fan stops people at its rim, and the way round the nose is free', async () => {
    const sw = await staticWorld({});
    sw.setDrone({ position: [...PAD], yaw: 0 }); // nose north: the fans lie east and west of the hull
    const fan = DRONE_FANS.find((f) => f.side < 0 && f.z < 0)!;
    const across = PAD[2] + fan.z;
    // Straight at the front left fan from the west: held at its rim, a body's width out,
    // however long they push at it.
    const m = motor(sw, [PAD[0] - 8, 20, across]);
    const blocked = walk(m, [[PAD[0] + 8, across]]);
    expect(blocked.reached).toBe(false);
    const fromHub = Math.hypot(blocked.final[0] - (PAD[0] + fan.x), blocked.final[2] - across);
    expect(fromHub).toBeGreaterThan(fan.outer + PLAYER.radius - 0.03);
    expect(fromHub).toBeLessThan(fan.outer + PLAYER.radius + 0.15);
    // Round the nose instead: past the front rims and the nose tip, and down the other side.
    const ahead = PAD[2] + DIMS.DRONE.body.nose - 1;
    expect(walk(m, [[PAD[0] - 6, ahead], [PAD[0] + 6, ahead], [PAD[0] + 8, across]]).reached).toBe(true);
    // And nobody passes between the hull and a fan, or between the two fans of a side.
    const between = motor(sw, [PAD[0] - 8, 20, PAD[2] + 0.15]);
    expect(walk(between, [[PAD[0], PAD[2] + 0.15]]).reached).toBe(false);
    expect(between.state.position[0]).toBeLessThan(PAD[0] - DRONE_EXTENT.halfSpan + 1.5);
    sw.setDrone(null);
  });

  it('both seats have standing room to climb out at, clear of the hull and the fans, with a way off the pad on foot', async () => {
    const sw = await staticWorld({});
    // A body with a hand's width to spare all round, feet just off the deck.
    const body = new sw.R.Capsule((PLAYER.height - 2 * PLAYER.radius) / 2, PLAYER.radius + 0.1);
    for (const yaw of [PAD_YAW, 0, 0.7, -2.2]) {
      const stand = { position: [...PAD] as Vec3, yaw };
      sw.setDrone(stand);
      for (const seat of DIMS.DRONE.seats.keys()) {
        const spots = exitSpots(stand, seat);
        expect(spots.length).toBeGreaterThanOrEqual(4);
        for (const [x, y, z] of spots) {
          const where = `seat ${seat}, yaw ${yaw}, spot ${x.toFixed(2)},${z.toFixed(2)}`;
          const hit = sw.world.intersectionWithShape({ x, y: y + PLAYER.height / 2 + 0.25, z }, { x: 0, y: 0, z: 0, w: 1 }, body);
          expect(hit ? sw.info.get(hit.handle)?.kind : null, where).toBeNull();
          // Within the distance the server takes a climbing-out spot from.
          expect(Math.hypot(x - PAD[0], z - PAD[2]), where).toBeLessThan(8);
          // Straight out from the drone to the edge of the pad: nothing of it in the way.
          const k = (DIMS.HELIPAD.x1 - DIMS.HELIPAD.x0) / 2 - 1.5;
          const out = Math.max(Math.abs(x - PAD[0]), Math.abs(z - PAD[2]));
          const m = motor(sw, [x, y, z]);
          expect(walk(m, [[PAD[0] + ((x - PAD[0]) / out) * k, PAD[2] + ((z - PAD[2]) / out) * k]]).reached, where).toBe(true);
        }
        // The first choice is on the seat's own side of the hull.
        const c = Math.cos(yaw);
        const s = Math.sin(yaw);
        const right = (spots[0][0] - PAD[0]) * c - (spots[0][2] - PAD[2]) * s;
        expect(Math.sign(right)).toBe(Math.sign(DIMS.DRONE.seats[seat][0]));
      }
    }
    sw.setDrone(null);
  });

  it('the landing circle is wider than the drone, and the pad wider than the circle', () => {
    // What is solid reaches no further than the extent says, whichever way it stands.
    for (const solid of droneSolids([0, 0, 0], 0.4)) {
      const far = solid.shape === 'box' ? Math.hypot(solid.half[0], solid.half[2]) : solid.radius;
      expect(Math.hypot(solid.center[0], solid.center[2]) + far).toBeLessThan(DRONE_EXTENT.reach + 0.6);
    }
    expect(DIMS.DRONE.clearRadius).toBeGreaterThan(DRONE_EXTENT.reach + 1.5);
    // Room on the pad to stand clear of a landing, and to walk round the circle's edge.
    expect((DIMS.HELIPAD.x1 - DIMS.HELIPAD.x0) / 2 - DIMS.DRONE.clearRadius).toBeGreaterThan(2);
  });
});

describe('flying the drone', () => {
  it('spools only on request, unloads the skids and cushions the final descent', async () => {
    const sw = await staticWorld();
    const d = new DroneFlight(sw, [...PAD], PAD_YAW);
    const step = (up: number) => d.step({ up, forward: 0, right: 0, yaw: PAD_YAW }, 1 / 120);
    expect(d.pose.motorRpm).toEqual([0, 0, 0, 0]);
    for (let i = 0; i < 120; i++) step(1);
    for (let i = 0; i < 125; i++) step(0);
    expect(d.grounded).toBe(true);
    expect(d.spooling).toBe(false);
    expect(d.rotor).toBeCloseTo(0);
    expect(d.pose.skidCompression).toBeCloseTo(0.04);
    let ticks = 0;
    while (d.grounded && ticks < 360) { step(1); ticks++; }
    expect(ticks / 120).toBeCloseTo(comfort.spoolSeconds, 1);
    expect(d.rotor * comfort.hoverRpm).toBeCloseTo(comfort.liftRpm, -1);
    for (let i = 0; i < 800; i++) step(1);
    expect(d.velocity.y).toBeGreaterThan(2.3);
    expect(d.velocity.y).toBeLessThanOrEqual(comfort.maxClimbRate);
    for (let i = 0; i < 720; i++) step(0);
    expect(d.pose.skidCompression).toBeLessThan(0.001);
    expect(d.rotor).toBeCloseTo(1, 2);
    let minimum = Infinity, flare = 0, sink = 0, approach = 0, last = 0;
    for (let i = 0; i < 2400 && !d.grounded; i++) {
      const h = d.position.y - PAD[1];
      const rpm = d.rotor * comfort.hoverRpm;
      if (h > 8.5) minimum = Math.min(minimum, rpm);
      if (h < 8.5 && h > 2) flare = Math.max(flare, rpm);
      if (h < 1) last = rpm;
      if (h > 2.9 && h < 3.1) approach = d.velocity.y;
      sink = Math.min(sink, d.velocity.y);
      if (h < 0.2) expect(d.velocity.y).toBeGreaterThan(-0.5);
      step(-1);
    }
    expect(sink).toBeGreaterThanOrEqual(-2);
    expect(sink).toBeLessThan(-1.9);
    expect(approach).toBeGreaterThan(-1.5);
    expect(minimum).toBeLessThan(1530);
    expect(flare).toBeGreaterThan(1610);
    expect(last).toBeLessThan(1560);
    expect(d.grounded).toBe(true);
    let flex = 0;
    for (let i = 0; i < 360; i++) {
      step(0);
      flex = Math.max(flex, d.pose.skidCompression!);
    }
    expect(flex).toBeGreaterThan(0.04);
    expect(flex).toBeLessThanOrEqual(0.08);
    expect(d.pose.skidCompression).toBeCloseTo(0.04, 3);
    expect(d.rotor).toBe(0);
    d.dispose();
  });

  it('mixes motor thrust along the pitch, bank and yaw axes in FL, FR, RL, RR order', async () => {
    const sw = await staticWorld();
    function split(forward: number, right: number, yaw: number) {
      const d = new DroneFlight(sw, [250, 50, 0], 0);
      const atRest = d.pose;
      for (let i = 0; i < 45; i++) d.step({ forward, right, up: 0, yaw }, 1 / 120);
      expect(atRest.motorRpm).toEqual([1600, 1600, 1600, 1600]); // independent snapshots
      const [fl, fr, rl, rr] = d.pose.motorRpm!;
      expect(d.rotor * comfort.hoverRpm).toBeCloseTo((fl + fr + rl + rr) / 4);
      d.dispose();
      return { pitch: fl + fr - rl - rr, right: fl + rl - fr - rr, clockwise: fr + rl - fl - rr };
    }
    expect(split(1, 0, 0).pitch).toBeLessThan(-1);
    expect(split(0, 1, 0).right).toBeGreaterThan(1);
    expect(split(0, 0, -1).clockwise).toBeGreaterThan(100);
    expect(split(0, 0, 1).clockwise).toBeLessThan(-100);
  });

  it('respects directional speed targets, combined tilt and motor limits at full stick', async () => {
    const sw = await staticWorld();
    for (const [forward, right, up, speed] of [
      [1, 0, 0, 10.5], [-1, 0, 0, 4.5], [0, 1, 0, 5.5], [0, -1, 0, 5.5], [1, 1, -1, Math.hypot(10.5, 5.5) / Math.SQRT2],
    ]) {
      const d = new DroneFlight(sw, [250, 80, 0], 0);
      let tilt = 0, min = Infinity, max = 0, rate = 0;
      for (let i = 0; i < 720; i++) {
        const before = d.roll;
        d.step({ forward, right, up, yaw: 0 }, 1 / 60);
        tilt = Math.max(tilt, Math.hypot(d.pitch, d.roll));
        rate = Math.max(rate, Math.abs(d.roll - before) * 60);
        const rpm = d.pose.motorRpm!;
        min = Math.min(min, ...rpm);
        max = Math.max(max, ...rpm);
      }
      expect(tilt).toBeLessThanOrEqual(comfort.maxCombinedTilt + 1e-9);
      expect(rate).toBeLessThanOrEqual(comfort.maxPitchRollRate + 1e-9);
      expect(min).toBeGreaterThanOrEqual(comfort.minFlightRpm);
      expect(max).toBeLessThanOrEqual(comfort.maxRpm);
      expect(Math.abs(Math.hypot(d.velocity.x, d.velocity.z) - speed)).toBeLessThan(0.2);
      d.dispose();
    }
  });

  it('lifts off the pad, flies out over the sea, climbs, and comes back down onto the pad', async () => {
    const sw = await staticWorld({});
    const d = new DroneFlight(sw, [...PAD], Math.PI / 2);
    const dt = 1 / 60;
    const run = (seconds: number, input: { forward?: number; right?: number; up?: number; yaw?: number }) => {
      for (let t = 0; t < seconds; t += dt) d.step({ forward: input.forward ?? 0, right: input.right ?? 0, up: input.up ?? 0, yaw: input.yaw ?? d.yaw }, dt);
    };
    expect(d.grounded).toBe(true);
    run(1, { forward: 1 }); // stick forward on the ground: nothing happens until it lifts
    expect(Math.hypot(d.position.x - PAD[0], d.position.z - PAD[2])).toBeLessThan(0.05);
    run(2, { up: 1 });
    expect(d.spooling).toBe(true);
    expect(d.grounded).toBe(true);
    expect(d.position.y).toBe(PAD[1]);
    run(6, { up: 1 });
    expect(d.grounded).toBe(false);
    expect(d.position.y).toBeGreaterThan(PAD[1] + 8);
    run(10, { yaw: -Math.PI / 2 }); // turn east before flying out to sea
    run(11, { forward: 1, yaw: -Math.PI / 2 });
    expect(d.position.x).toBeGreaterThan(PAD[0] + 50);
    expect(Math.hypot(d.velocity.x, d.velocity.z)).toBeLessThanOrEqual(DIMS.DRONE.maxSpeed + 1e-6);
    expect(Math.cos(d.yaw + Math.PI / 2)).toBeGreaterThan(0.995); // faces where the pilot looks
    run(12, {}); // stick released: it stops and hovers
    const hover = { ...d.position };
    run(2, {});
    expect(Math.hypot(d.position.x - hover.x, d.position.y - hover.y, d.position.z - hover.z)).toBeLessThan(0.35);
    // Back over the pad, settle, and down.
    run(10, { yaw: PAD_YAW });
    for (let i = 0; i < 60 * 60; i++) {
      const dx = PAD[0] - d.position.x;
      const dz = PAD[2] - d.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.3 && Math.hypot(d.velocity.x, d.velocity.z) < 0.3) break;
      d.step({ forward: Math.min(1, dist / 40), right: 0, up: 0, yaw: Math.atan2(-dx, -dz) }, dt);
    }
    expect(Math.hypot(d.position.x - PAD[0], d.position.z - PAD[2])).toBeLessThan(0.5);
    run(16, { up: -1 });
    expect(d.grounded).toBe(true);
    expect(d.position.y).toBeGreaterThan(PAD[1] - 0.05);
    expect(d.position.y).toBeLessThan(PAD[1] + 0.2);
    d.dispose();
  });

  it('pitches into forward flight, catches the altitude dip, and brakes gently to a hover', async () => {
    const sw = await staticWorld();
    const east = -Math.PI / 2;
    const d = new DroneFlight(sw, [300, 60, 0], east);
    const dt = 1 / 120;
    const sample = (forward: number, n: number) => Array.from({ length: n * 120 }, () => {
      const before = d.pose;
      d.step({ forward, right: 0, up: 0, yaw: east }, dt);
      expect(Math.abs(d.pitch - before.pitch)).toBeLessThanOrEqual(comfort.maxPitchRollRate * dt + 1e-8);
      return d.pose;
    });
    const out = sample(1, 12);
    expect(out[60].velocity[0]).toBeLessThan(0.1);
    const lowest = Math.min(...out.map(p => p.position[1]));
    expect(lowest).toBeGreaterThan(59.6);
    expect(lowest).toBeLessThan(59.85);
    const pitch = Math.min(...out.map(p => p.pitch));
    expect(pitch).toBeGreaterThanOrEqual(-comfort.maxPitchFwd);
    expect(pitch).toBeLessThan(-0.18);
    expect(d.velocity.x).toBeGreaterThan(10.3);
    expect(d.pitch).toBeGreaterThan(-0.07);
    expect(d.pitch).toBeLessThan(-0.02);
    const from = d.position.x;
    const stop = sample(0, 12);
    const brake = Math.max(...stop.map(p => p.pitch));
    expect(brake).toBeGreaterThan(0.12);
    expect(brake).toBeLessThanOrEqual(comfort.maxPitchBack);
    expect(Math.max(...stop.map(p => p.position[1]))).toBeGreaterThan(60.05);
    expect(d.position.x - from).toBeLessThan(70);
    expect(Math.abs(d.velocity.x)).toBeLessThan(0.2);
    expect(Math.abs(d.pitch)).toBeLessThan(0.02);
    d.dispose();
  });

  it('brakes as hard with the stick pulled back as with it let go, and nods only a little for a tap', async () => {
    const sw = await staticWorld({});
    const dt = 1 / 120;
    const east = -Math.PI / 2;
    /** At full speed eastwards, then `stick` for three seconds: the speed it has lost and how far its nose came up. */
    const brake = (stick: number) => {
      const d = new DroneFlight(sw, [PAD[0] + 300, 60, 0], east);
      for (let t = 0; t < 10; t += dt) d.step({ forward: 1, right: 0, up: 0, yaw: east }, dt);
      const v0 = d.velocity.x;
      let noseUp = 0;
      for (let t = 0; t < 3; t += dt) {
        d.step({ forward: stick, right: 0, up: 0, yaw: east }, dt);
        noseUp = Math.max(noseUp, d.pitch);
      }
      const lost = v0 - d.velocity.x;
      d.dispose();
      return { lost, noseUp };
    };
    const letGo = brake(0);
    const pulledBack = brake(-1);
    expect(letGo.noseUp).toBeGreaterThan(0.11);
    expect(letGo.noseUp).toBeLessThanOrEqual(comfort.maxPitchBack);
    expect(pulledBack.noseUp).toBeGreaterThan(letGo.noseUp - 0.02);
    expect(pulledBack.lost).toBeGreaterThan(letGo.lost - 0.1);

    // A brief tap from hover should only nudge the heavy aircraft.
    const d = new DroneFlight(sw, [PAD[0] + 300, 60, 0], east);
    for (let t = 0; t < 1; t += dt) d.step({ forward: 0, right: 0, up: 0, yaw: east }, dt);
    const from = d.position.x;
    let lean = 0;
    for (let t = 0; t < 3; t += dt) {
      d.step({ forward: t < 0.35 ? 1 : 0, right: 0, up: 0, yaw: east }, dt);
      lean = Math.max(lean, Math.abs(d.pitch));
    }
    expect(d.position.x - from).toBeGreaterThan(0.04);
    expect(d.position.x - from).toBeLessThan(2);
    expect(lean).toBeLessThan(0.05);
    expect(Math.abs(d.velocity.x)).toBeLessThan(0.15);
    d.dispose();
  });

  it('banks round a turn at speed with its nose near the way it is going, and turns on the spot when hovering', async () => {
    const sw = await staticWorld({});
    const d = new DroneFlight(sw, [PAD[0] + 300, 60, 0], -Math.PI / 2);
    const dt = 1 / 120;
    const east = -Math.PI / 2;
    for (let t = 0; t < 9; t += dt) d.step({ forward: 1, right: 0, up: 0, yaw: east }, dt);
    // The pilot looks north and keeps the stick forward.
    let slip = 0;
    let bank = 0;
    for (let t = 0; t < 12; t += dt) {
      d.step({ forward: 1, right: 0, up: 0, yaw: 0 }, dt);
      const course = Math.atan2(-d.velocity.x, -d.velocity.z);
      slip = Math.max(slip, Math.abs(Math.atan2(Math.sin(course - d.yaw), Math.cos(course - d.yaw))));
      bank = Math.max(bank, Math.abs(d.roll));
    }
    expect(slip).toBeLessThan(0.4); // it does not fly the turn sideways
    expect(bank).toBeGreaterThan(0.12); // it banks into it
    expect(bank).toBeLessThanOrEqual(comfort.maxRoll);
    expect(Math.abs(d.yaw)).toBeLessThan(0.05); // and ends up flying where the pilot looks
    expect(Math.abs(d.velocity.x)).toBeLessThan(0.5);
    // Hovering, the nose follows the view freely, picking up the turn rather than snapping into it.
    for (let t = 0; t < 8; t += dt) d.step({ forward: 0, right: 0, up: 0, yaw: 0 }, dt);
    const y0 = d.yaw;
    d.step({ forward: 0, right: 0, up: 0, yaw: 2 }, dt);
    expect((d.yaw - y0) / dt).toBeLessThan(0.2); // rad/s on the first step
    let fastest = 0;
    let past = 0;
    let prev = d.yaw;
    for (let t = 0; t < 9; t += dt) {
      d.step({ forward: 0, right: 0, up: 0, yaw: 2 }, dt);
      fastest = Math.max(fastest, (d.yaw - prev) / dt);
      past = Math.max(past, d.yaw - 2);
      prev = d.yaw;
    }
    expect(fastest).toBeCloseTo(DIMS.DRONE.maxYawRate, 2);
    expect(past).toBeLessThan(0.01);
    expect(Math.abs(d.yaw - 2)).toBeLessThan(0.01);
    d.dispose();
  });

  it('cannot fly through the Bridge: its nose stops at the roof, or under the eaves before the wall; over the roof the way is clear', async () => {
    const sw = await staticWorld({});
    const dt = 1 / 60;
    const north = (y: number) => {
      const d = new DroneFlight(sw, [-8, y, 10], 0); // over the terrace, facing the Bridge (north)
      for (let t = 0; t < 7; t += dt) d.step({ forward: 1, right: 0, up: 0, yaw: 0 }, dt);
      const z = d.position.z;
      d.dispose();
      return z;
    };
    const P = DIMS.BRIDGE;
    const T = DIMS.TERRACE;
    const nose = -DIMS.DRONE.body.nose;
    const eaves = P.z1 + P.overhang;
    // Level with the roof slab, the nose stops at its edge.
    expect(north(T.top + 1.5)).toBeGreaterThan(eaves + nose);
    // Skimming the terrace it fits under the eaves, and stops there short of the glass wall.
    const low = north(T.top + 0.8);
    expect(low).toBeLessThan(eaves + nose);
    expect(low).toBeGreaterThan(P.z1 + nose);
    // Higher than the roof it flies on over it.
    expect(north(P.floor + P.height + P.roofThickness + 0.5)).toBeLessThan(P.z0);
  });

  it('over open water it keeps 10 m above the sea: the descent eases out there, and from lower down it climbs back', async () => {
    const sw = await staticWorld({});
    const FLOOR = DIMS.DRONE.minSeaAltitude;
    expect(FLOOR).toBe(10);
    const dt = 1 / 60;
    // Stick fully down from 40 m up, out at sea: it comes to rest on the floor, without a jolt.
    const sea = new DroneFlight(sw, [-80, 40, 0], 0);
    let lowest = Infinity;
    let hardest = 0;
    let vy = 0;
    for (let t = 0; t < 20; t += dt) {
      sea.step({ forward: 0, right: 0, up: -1, yaw: 0 }, dt);
      lowest = Math.min(lowest, sea.position.y);
      hardest = Math.max(hardest, Math.abs(sea.velocity.y - vy) / dt);
      vy = sea.velocity.y;
    }
    expect(lowest).toBeGreaterThanOrEqual(FLOOR - 0.02);
    expect(sea.position.y).toBeLessThan(FLOOR + 0.3);
    expect(hardest).toBeLessThanOrEqual(4.5 + 1e-6);
    // Flying along at the floor with the stick down: it stays there.
    for (let t = 0; t < 6; t += dt) {
      sea.step({ forward: 1, right: 0, up: -1, yaw: 0 }, dt);
      lowest = Math.min(lowest, sea.position.y);
    }
    expect(lowest).toBeGreaterThanOrEqual(FLOOR - 0.02);
    sea.dispose();
    // Found below the floor (flown out from under the platform), it climbs back to it, even against the stick.
    const low = new DroneFlight(sw, [-80, 3, 0], 0);
    for (let t = 0; t < 8; t += dt) low.step({ forward: 0, right: 0, up: -1, yaw: 0 }, dt);
    expect(low.position.y).toBeGreaterThan(FLOOR - 0.3);
    expect(low.position.y).toBeLessThan(FLOOR + 0.3);
    low.dispose();
    // Over the platform the floor does not apply: it lands on open terrace.
    const deck = new DroneFlight(sw, [20, 26, 10], 1);
    for (let t = 0; t < 15; t += dt) deck.step({ forward: 0, right: 0, up: -1, yaw: 1 }, dt);
    expect(deck.grounded).toBe(true);
    deck.dispose();
  });

  it('lands with its skids on the deck, beside a planter its fans pass over', async () => {
    const sw = await staticWorld({});
    const T = DIMS.TERRACE;
    const dt = 1 / 60;
    // On the east terrace, nose west: the hull over open floor, the right-hand fans over the
    // long planter along the north edge, which stands lower than they hang.
    const at: Vec3 = [17, T.top, -9.5];
    const yaw = Math.PI / 2;
    const planter = -13.3; // the planter's centre line (z)
    for (const f of DRONE_FANS.filter((fan) => fan.side > 0)) {
      expect(Math.abs(planter - (at[2] - f.x))).toBeLessThan(f.radius);
      const hit = sw.world.castRay(new sw.R.Ray({ x: at[0] + f.z, y: T.top + 3, z: planter }, { x: 0, y: -1, z: 0 }), 4, true);
      expect(hit && sw.info.get(hit.collider.handle)?.kind).toBe('planter');
      expect(T.top + 3 - (hit?.timeOfImpact ?? 0)).toBeLessThan(T.top + DRONE_EXTENT.fanUnder);
    }
    const d = new DroneFlight(sw, [at[0], T.top + 6, at[2]], yaw);
    for (let t = 0; t < 15; t += dt) d.step({ forward: 0, right: 0, up: -1, yaw }, dt);
    expect(d.grounded).toBe(true);
    expect(Math.hypot(d.position.x - at[0], d.position.z - at[2])).toBeLessThan(0.05);
    expect(d.position.y).toBeGreaterThan(T.top - 0.01);
    expect(d.position.y).toBeLessThan(T.top + 0.1);
    d.dispose();
  });
});

describe('where the drone can land', () => {
  it('held up by a rail with its skids over the sea, it has not landed: it hovers there and flies on', async () => {
    const sw = await staticWorld({});
    const dt = 1 / 60;
    const railTop = DIMS.DECK.top + 1.1;
    // Stick fully down beside the main deck's south edge, nose towards the deck: the centre up to
    // 3 m out over the sea, or just inside the rail. The hull, longer than its runners, comes
    // down onto the rail.
    for (const out of [-0.75, 0.5, 2, 3]) {
      const d = new DroneFlight(sw, [0, 28, DIMS.DECK.z1 + out], 0);
      for (let t = 0; t < 25; t += dt) d.step({ forward: 0, right: 0, up: -1, yaw: 0 }, dt);
      expect(d.position.y, `${out} m out`).toBeGreaterThan(railTop);
      expect(d.position.y).toBeLessThan(railTop + 0.5);
      expect(d.grounded, `${out} m out`).toBe(false);
      expect(d.rotor).toBeGreaterThan(0.8);
      expect(skidsSupported(sw, [d.position.x, d.position.y, d.position.z], d.yaw)).toBe(false);
      // Not parked, so the stick still flies it at once, sideways too.
      for (let t = 0; t < 3; t += dt) d.step({ forward: 0, right: 1, up: 1, yaw: 0 }, dt);
      expect(d.position.y).toBeGreaterThan(railTop + 1);
      expect(d.position.x).toBeGreaterThan(0.5);
      d.dispose();
    }
    // The same over a planter on the terrace: the hull comes down onto it, the skids 0.6 m short of the floor.
    const p = new DroneFlight(sw, [16, 26, 11], 1);
    for (let t = 0; t < 15; t += dt) p.step({ forward: 0, right: 0, up: -1, yaw: 1 }, dt);
    expect(p.position.y).toBeGreaterThan(DIMS.TERRACE.top + 0.4);
    expect(p.grounded).toBe(false);
    p.dispose();
  });

  it('stands on a floor that takes both runners, and on nothing less', async () => {
    const sw = await staticWorld({});
    const T = DIMS.TERRACE;
    expect(skidsSupported(sw, [...PAD], PAD_YAW)).toBe(true);
    expect(skidsSupported(sw, [17, T.top, -9.5], Math.PI / 2)).toBe(true);
    // One runner past the deck's edge, or both ends of both past it; and the open sea.
    expect(skidsSupported(sw, [0, DIMS.DECK.top, DIMS.DECK.z1 - 0.3], Math.PI / 2)).toBe(false);
    expect(skidsSupported(sw, [0, DIMS.DECK.top, DIMS.DECK.z1], 0)).toBe(false);
    expect(skidsSupported(sw, [-80, DIMS.DRONE.minSeaAltitude, 0], 0)).toBe(false);
  });
});

describe('flying home on autopilot', () => {
  /** Flies on autopilot from `start` until it lands (or gives up), recording what a passenger would notice. */
  function flyHome(sw: StaticWorld, start: Vec3, yaw: number, opts: { occupiedFor?: number; maxSeconds?: number; landFirst?: boolean } = {}) {
    const d = new DroneFlight(sw, start, yaw);
    // Put it down where it is first (the pilot landed there), with the same flight model.
    if (opts.landFirst) for (let t = 0; t < 15; t += 1 / 120) d.step({ forward: 0, right: 0, up: -1, yaw }, 1 / 120);
    const from: Vec3 = [d.position.x, d.position.y, d.position.z];
    const startedGrounded = d.grounded;
    const ap = new DroneAutopilot(from, (a, b) => droneClearPath(sw, a, b));
    const dt = 1 / 120;
    let t = 0;
    let lowest = Infinity;
    let fastest = 0;
    let maxJump = 0;
    let prev = { ...d.position };
    const stages: string[] = [ap.stage];
    while (t < (opts.maxSeconds ?? 240) && ap.stage !== 'landed' && ap.stage !== 'stuck') {
      d.step(ap.step(d, dt, t < (opts.occupiedFor ?? 0)), dt);
      t += dt;
      if (stages.at(-1) !== ap.stage) stages.push(ap.stage);
      const overPlatform = d.groundBelow(40) !== null;
      if (!overPlatform) lowest = Math.min(lowest, d.position.y);
      fastest = Math.max(fastest, Math.hypot(d.velocity.x, d.velocity.z));
      maxJump = Math.max(maxJump, Math.hypot(d.position.x - prev.x, d.position.y - prev.y, d.position.z - prev.z));
      prev = { ...d.position };
    }
    const result = { from, startedGrounded, stages, seconds: t, lowest, fastest, maxJump, position: { ...d.position }, yaw: d.yaw, grounded: d.grounded };
    d.dispose();
    return result;
  }

  const onPad = (r: { position: { x: number; y: number; z: number }; grounded: boolean; yaw: number }) => {
    expect(r.grounded).toBe(true);
    expect(Math.hypot(r.position.x - PAD[0], r.position.z - PAD[2])).toBeLessThan(0.8);
    expect(r.position.y).toBeGreaterThan(PAD[1] - 0.05);
    expect(r.position.y).toBeLessThan(PAD[1] + 0.2);
    let dy = (r.yaw - PAD_YAW) % (Math.PI * 2);
    if (dy > Math.PI) dy -= Math.PI * 2;
    if (dy < -Math.PI) dy += Math.PI * 2;
    expect(Math.abs(dy)).toBeLessThan(0.3); // parked nose to the platform
  };

  it('from out over the sea, it flies back, lines up over the pad and lands', async () => {
    const sw = await staticWorld({});
    const r = flyHome(sw, [PAD[0] + 260, 12, 140], 1.2);
    expect(r.stages).toEqual(['climb', 'cruise', 'descend', 'landed']);
    onPad(r);
    expect(r.lowest).toBeGreaterThanOrEqual(DIMS.DRONE.minSeaAltitude);
    expect(r.fastest).toBeLessThanOrEqual(DIMS.DRONE.maxSpeed + 1e-6);
    expect(r.maxJump).toBeLessThan(0.5);
    expect(r.seconds).toBeLessThan(90);
  });

  it('from under the main deck, it flies out from under the platform before climbing, then lands', async () => {
    const sw = await staticWorld({});
    const r = flyHome(sw, [0, 9, 0], 0);
    expect(r.stages[0]).toBe('climb');
    expect(r.stages.at(-1)).toBe('landed');
    onPad(r);
  });

  it('from the ground on the terrace, it lifts off and lands on the pad', async () => {
    const sw = await staticWorld({});
    const r = flyHome(sw, [20, 26, 10], 1, { landFirst: true });
    // It was standing on the terrace, well away from the pad.
    expect(r.startedGrounded).toBe(true);
    expect(r.from[1]).toBeLessThan(21);
    expect(Math.hypot(r.from[0] - PAD[0], r.from[2] - PAD[2])).toBeGreaterThan(20);
    expect(r.stages.at(-1)).toBe('landed');
    onPad(r);
  });

  it('already on the pad, there is nothing to do', async () => {
    const sw = await staticWorld({});
    const r = flyHome(sw, [...PAD], PAD_YAW);
    expect(r.stages).toEqual(['descend', 'landed']);
    expect(r.seconds).toBeLessThan(0.1);
  });

  it('holds over the pad while someone stands on the landing circle, then lands once they leave', async () => {
    const sw = await staticWorld({});
    const r = flyHome(sw, [PAD[0] + 60, 40, 0], 0, { occupiedFor: 45 });
    expect(r.stages).toContain('hold');
    expect(r.stages.at(-1)).toBe('landed');
    expect(r.seconds).toBeGreaterThan(45);
    onPad(r);
  });
});

describe('the drone in the shared world', () => {
  it('a person boards it as pilot, flies it to the terrace, lands, climbs out; a passenger rides along', async () => {
    const world = await makeWorld({ drone: { startLanded: true } });
    expect(world.drone.state.phase).toBe('landed');
    const a = connection();
    const b = connection();
    const pa = world.join(a.conn, who('Pilot'));
    const pb = world.join(b.conn, who('Rider'), true);
    // Too far away to board from the terrace.
    world.handle(a.conn, pa, { type: 'board' });
    expect(world.crew.pilot).toBeNull();
    expect(a.last('error')?.code).toBe('cannot-board');
    // Walk up to it (poses are validated, so step there).
    for (const [p, c] of [[pa, a], [pb, b]] as const) {
      p.pose = { ...p.pose, p: [PAD[0] - 5, PAD[1], PAD[2] + 2], t: Date.now() };
      world.handle(c.conn, p, { type: 'board' });
    }
    expect(world.crew.seats).toEqual([pa.info.id, pb.info.id]);
    expect(world.drone.state.phase).toBe('piloted');
    expect(world.sw.droneParked).toBe(false);
    expect(b.last('drone')?.crew[0]).toBe(pa.info.id);
    // The pilot streams a flight to the terrace, landing by the firepit lounge.
    const target: Vec3 = [-14, 20.05, 6];
    // The flight takes time: what the server allows is top speed over the time that passed.
    const steps = 200; // 10 seconds at 20 Hz, within the passenger speed budget
    const takeoff = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now: takeoff });
    onTestFinished(() => void vi.useRealTimers());
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const p: Vec3 = [PAD[0] + (target[0] - PAD[0]) * u, PAD[1] + Math.sin(u * Math.PI) * 20, PAD[2] + (target[2] - PAD[2]) * u];
      vi.setSystemTime(takeoff + i * 50);
      world.handle(a.conn, pa, { type: 'drone', p, v: [0, 0, 0], yaw: 1, pitch: 0, roll: 0, rotor: 1, grounded: false });
    }
    // Streamed faster than the drone flies, the same route gets nowhere: sending more poses buys no distance.
    const before = world.dronePose().position;
    for (let i = 1; i <= 200; i++) world.handle(a.conn, pa, { type: 'drone', p: [before[0] + i * 2, before[1], before[2]], v: [0, 0, 0], yaw: 1, pitch: 0, roll: 0, rotor: 1, grounded: false });
    expect(world.dronePose().position[0]).toBeLessThan(before[0] + DIMS.DRONE.maxSpeed);
    vi.setSystemTime(takeoff + steps * 50 + 1000);
    world.handle(a.conn, pa, { type: 'drone', p: before, v: [0, 0, 0], yaw: 1, pitch: 0, roll: 0, rotor: 1, grounded: false });
    world.dronePose().position.forEach((v, i) => expect(v).toBeCloseTo(before[i], 6));
    // Poses that arrive late after a stall are not lost for good: the drone catches up with the stream.
    let t = takeoff + steps * 50 + 1000;
    const from = world.dronePose().position;
    const along = (s: number): Vec3 => [from[0] + s * DIMS.DRONE.maxSpeed, from[1], from[2]];
    vi.setSystemTime((t += 1000));
    for (let i = 1; i <= 20; i++) world.handle(a.conn, pa, { type: 'drone', p: along(i / 20), v: [0, 0, 0], yaw: 1, pitch: 0, roll: 0, rotor: 1, grounded: false });
    expect(world.dronePose().position[0]).toBeLessThan(along(1)[0] - 5);
    for (let i = 1; i <= 100; i++) {
      vi.setSystemTime((t += 50));
      world.handle(a.conn, pa, { type: 'drone', p: along(1 + i / 20), v: [0, 0, 0], yaw: 1, pitch: 0, roll: 0, rotor: 1, grounded: false });
    }
    expect(world.dronePose().position[0]).toBeCloseTo(along(6)[0], 6);
    // Back where the test goes on from.
    for (let i = 1; i <= 200; i++) {
      vi.setSystemTime((t += 50));
      world.handle(a.conn, pa, { type: 'drone', p: before, v: [0, 0, 0], yaw: 1, pitch: 0, roll: 0, rotor: 1, grounded: false });
    }
    world.dronePose().position.forEach((v, i) => expect(v).toBeCloseTo(before[i], 6));
    // A jump no drone could make gets no further than the drone flies in that time.
    vi.setSystemTime((t += 50));
    world.handle(a.conn, pa, { type: 'drone', p: [500, 60, 500], v: [0, 0, 0], yaw: 1, pitch: 0, roll: 0, rotor: 1, grounded: true });
    expect(Math.hypot(...world.dronePose().position.map((v, i) => v - before[i]))).toBeLessThan(DIMS.DRONE.maxSpeed * 0.5 + 1e-6);
    expect(world.dronePose().position[0]).toBeLessThan(0);
    expect((world as unknown as { droneGrounded: boolean }).droneGrounded).toBe(false);
    // It lands where the pilot lands it.
    const parked = DroneFlyMsg.parse({
      type: 'drone', p: target, v: [0, 0, 0], yaw: 1, pitch: 0, roll: 0, rotor: 0.4, grounded: true,
      motorRpm: [630, 650, 650, 630], skidCompression: 0.04,
    });
    expect(DroneFlyMsg.safeParse({ ...parked, motorRpm: [0, 0, 0, comfort.maxRpm + 1] }).success).toBe(false);
    for (let i = 1; i <= 100; i++) {
      vi.setSystemTime((t += 50));
      world.handle(a.conn, pa, parked);
    }
    expect(world.dronePose().position).toEqual(target);
    // Snapshots carry the live pose to everyone; the passenger's body is in its seat.
    const snapshots = world as unknown as { broadcastSnapshot(): void };
    snapshots.broadcastSnapshot();
    snapshots.broadcastSnapshot();
    expect(b.last('snapshot')?.players).toEqual([]);
    expect(b.last('snapshot')?.drone).toMatchObject({
      p: target, motorRpm: [630, 650, 650, 630], skidCompression: 0.04,
    });
    world.handle(b.conn, pb, { type: 'pose', seq: 1, p: [0, 0, 0], v: [0, 0, 0], yaw: 0, pitch: 0, grounded: true });
    expect(Math.hypot(pb.pose.p[0] - target[0], pb.pose.p[2] - target[2])).toBeLessThan(1.5);
    // The pilot climbs out beside it: it is parked there, solid, and the schedule resumes from there.
    world.handle(a.conn, pa, { type: 'unboard', p: [target[0], 20.05, target[2] + 5] });
    expect(world.crew.pilot).toBeNull();
    expect(world.drone.state.phase).toBe('landed');
    expect(world.drone.state.from).toEqual(target);
    expect(world.sw.droneParked).toBe(true);
    expect(pa.pose.p).toEqual([target[0], 20.05, target[2] + 5]);
    // With the passenger still aboard it does not leave, even after its stay.
    world.drone.update(Date.now() + 13 * 60_000);
    expect(world.drone.state.phase).toBe('landed');
    world.handle(b.conn, pb, { type: 'unboard', p: [target[0] + 5, 20.05, target[2] + 2] });
    expect(world.crew.count).toBe(0);
    // Now it leaves: straight up clear of the platform, then out to sea.
    const now = world.drone.state.until + 100;
    world.drone.update(now);
    expect(world.drone.state.phase).toBe('depart');
    const route = world.drone.state.route!;
    expect(route[1][0]).toBeCloseTo(target[0]);
    expect(route[1][1]).toBeGreaterThanOrEqual(DRONE_SAFE_Y);
    world.stop();
  });

  it('has two seats: a passenger never takes the pilot\'s, a third finds it full, and an agent that leaves the world gives its seat back', async () => {
    const world = await makeWorld({ drone: { startLanded: true } });
    expect(world.crew.seats).toHaveLength(2);
    const near: Vec3 = [PAD[0] - 5, PAD[1], PAD[2] + 2];
    expect(world.board(world.addAgent('Faraway', world.layout.spawn.position, 0), { pilot: false })).toMatchObject({ ok: false, code: 'too-far' });
    const rider = world.addAgent('One', near, 0);
    expect(world.board(rider, { pilot: false })).toEqual({ ok: true, seat: 1 });
    // A passenger alone does not fly it: it stays parked with the pilot's seat free, and no second passenger gets in.
    expect(world.drone.state.phase).toBe('landed');
    expect(world.board(world.addAgent('Two', near, 0), { pilot: false })).toMatchObject({ ok: false, code: 'full' });
    expect(world.crew.seats).toEqual([null, rider.info.id]);
    const a = connection();
    const pa = world.join(a.conn, who('Pilot'));
    pa.pose = { ...pa.pose, p: near, t: Date.now() };
    world.handle(a.conn, pa, { type: 'board' });
    expect(world.crew.pilot).toBe(pa.info.id);
    expect(world.drone.state.phase).toBe('piloted');
    // With both seats taken, a person is told so, and nobody is put anywhere.
    const b = connection();
    const pb = world.join(b.conn, who('Late'), true);
    pb.pose = { ...pb.pose, p: near, t: Date.now() };
    world.handle(b.conn, pb, { type: 'board' });
    expect(b.last('error')?.code).toBe('cannot-board');
    expect(world.crew.seatOf(pb.info.id)).toBeNull();
    // An agent sent away leaves its seat free, and the people aboard see it go; then there is room.
    world.removeAgent(rider);
    expect(world.crew.seats).toEqual([pa.info.id, null]);
    expect(a.last('drone')?.crew).toEqual(world.crew.seats);
    world.handle(b.conn, pb, { type: 'board' });
    expect(world.crew.seats).toEqual([pa.info.id, pb.info.id]);
    world.stop();
  });

  it('if the pilot drops out under the deck, it flies out from under the platform, climbs and lands on the pad', async () => {
    const world = await makeWorld({ drone: { startLanded: true } });
    const a = connection();
    const pa = world.join(a.conn, who('Daredevil'));
    pa.pose = { ...pa.pose, p: [PAD[0] - 6, PAD[1], PAD[2]], t: Date.now() };
    world.handle(a.conn, pa, { type: 'board' });
    // Hovering under the main deck, between the legs.
    const under: Vec3 = [0, 9, 0];
    (world as unknown as { droneLive: object }).droneLive = { p: under, v: [0, 0, 0], yaw: 0, pitch: 0, roll: 0, rotor: 1, grounded: false, t: Date.now() };
    world.drone.track(under, 0);
    world.disconnect(pa, a.conn);
    expect(world.drone.state.phase).toBe('return');
    const route = world.drone.state.route!;
    expect(route[0]).toEqual(under);
    // First leg stays at its height and leaves the platform's footprint; then it climbs.
    expect(route[1][1]).toBeCloseTo(under[1]);
    expect(Math.abs(route[1][0]) > 30 || Math.abs(route[1][2]) > 20).toBe(true);
    expect(route[2][1]).toBeGreaterThanOrEqual(DRONE_SAFE_Y);
    // Fly it home.
    let t = world.drone.state.t0;
    const phases: string[] = [];
    for (; t < world.drone.state.t0 + 10 * 60_000 && world.drone.state.phase !== 'landed'; t += 200) {
      world.drone.update(t);
      if (phases.at(-1) !== world.drone.state.phase) phases.push(world.drone.state.phase);
    }
    expect(phases).toEqual(['return', 'descend', 'landed']);
    expect(world.drone.state.from).toEqual([...PAD]);
    world.stop();
  });

  it('a pilot who says it has landed where its skids have no floor is not believed: nobody climbs out or in there', async () => {
    const world = await makeWorld({ drone: { startLanded: true } });
    const a = connection();
    const pa = world.join(a.conn, who('Percher'));
    pa.pose = { ...pa.pose, p: [PAD[0] - 6, PAD[1], PAD[2]], t: Date.now() };
    world.handle(a.conn, pa, { type: 'board' });
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    onTestFinished(() => void vi.useRealTimers());
    // Resting on the south rail, its centre 2 m out over the sea.
    const perch: Vec3 = [0, DIMS.DECK.top + 1.42, DIMS.DECK.z1 + 2];
    for (let i = 1; i <= 100; i++) {
      vi.setSystemTime(start + i * 100);
      world.handle(a.conn, pa, { type: 'drone', p: perch, v: [0, 0, 0], yaw: 0, pitch: 0, roll: 0, rotor: 0.4, grounded: true });
    }
    expect(world.dronePose().position).toEqual(perch);
    expect((world as unknown as { droneGrounded: boolean }).droneGrounded).toBe(false);
    world.handle(a.conn, pa, { type: 'unboard', p: [0, DIMS.TERRACE.top, DIMS.DECK.z1 - 2] });
    expect(world.crew.pilot).toBe(pa.info.id);
    expect(world.drone.state.phase).toBe('piloted');
    // Set down on the terrace instead, it is.
    const deck: Vec3 = [-14, DIMS.TERRACE.top, 6];
    for (let i = 1; i <= 100; i++) {
      vi.setSystemTime(start + 10_000 + i * 100);
      world.handle(a.conn, pa, { type: 'drone', p: deck, v: [0, 0, 0], yaw: 1, pitch: 0, roll: 0, rotor: 0.4, grounded: true });
    }
    expect((world as unknown as { droneGrounded: boolean }).droneGrounded).toBe(true);
    world.stop();
  });

  it('at touchdown, the world moves anyone standing underneath clear of the drone', async () => {
    const world = await makeWorld();
    const p = world.addAgent('Late', [PAD[0] + 1, PAD[1], PAD[2] + 1], 0);
    const t0 = Date.now();
    world.drone.state = {
      phase: 'descend',
      t0: t0 - DRONE_TIMING.descendMs + 50,
      until: t0 + 50,
      bearing: 90,
      from: [PAD[0] + 45, PAD[1] + 18, PAD[2]],
      fromYaw: Math.PI / 2,
      padYaw: Math.PI / 2,
    };
    const seen: string[] = [];
    world.on('drone', (st) => seen.push(st.phase));
    world.drone.update(t0 + 100);
    expect(seen).toEqual(['landed']);
    expect(world.sw.droneParked).toBe(true);
    const [x, , z] = p.pose.p;
    expect(Math.hypot(x - PAD[0], z - PAD[2])).toBeGreaterThanOrEqual(DIMS.DRONE.clearRadius);
    world.stop();
  });
});
