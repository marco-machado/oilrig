import {
  CharacterMotor,
  type ChatEntry,
  DIMS,
  type MoveInput,
  PLAYER,
  type Vec3,
  elevatorPose,
  exitSpots,
  inCar,
} from '@oilrig/shared';
import type { BoardResult, Player, UnboardResult, World, WorldEvents } from '../world/world.ts';
import type { NavigationMesh } from './navmesh.ts';
import { CALL_EVERY_MS, RIDE_WAIT_MS, type Ride, type RideStage, type Stop, carPoint, nearestStop, standsOpen, stopName } from './ride.ts';

// One AI avatar, simulated on the server with the same character motor players use.
// Movement commands become tasks; the motor steps them at a fixed rate.

export const AGENT_DT = 1 / 60;
const TURN_RATE = (300 * Math.PI) / 180; // rad/s
const CORNER_REACHED = 0.35;
const FINAL_REACHED = 0.3;
const STUCK_MS = 1500;
const MAX_REPLANS = 3;
/** Chat lines an agent keeps, unless more of them are unread private lines. */
const INBOX_CAP = 200;

/** A chat line an agent heard, and whether read_messages has handed it over. */
interface Heard {
  entry: ChatEntry;
  read: boolean;
}

export type TaskStatus =
  | 'arrived'
  | 'nearest'
  | 'blocked'
  | 'unreachable'
  | 'done'
  | 'interrupted'
  | 'timeout';

export interface TaskResult {
  task: 'move_to' | 'walk' | 'turn';
  status: TaskStatus;
  /** Human-readable summary for language models. */
  message: string;
  position: Vec3;
  heading: number;
  /** Distance travelled during the task, metres. */
  travelled: number;
  /** Doors opened on the way. */
  doorsOpened: string[];
}

interface TaskBase {
  started: number;
  travelled: number;
  doorsOpened: string[];
  resolve: (r: TaskResult) => void;
  done: Promise<TaskResult>;
}

interface MoveTask extends TaskBase {
  kind: 'move_to';
  /** The final goal, and what to call it. */
  target: Vec3;
  label: string;
  run: boolean;
  /** Where the walking leg under way ends: the target, or on a ride the call button or the car. */
  leg: Vec3;
  path: Vec3[];
  idx: number;
  complete: boolean;
  best: number;
  bestAt: number;
  replans: number;
  /** Present when the move rides the elevator to the target's level. */
  ride?: Ride;
}

interface WalkTask extends TaskBase {
  kind: 'walk';
  forward: number;
  right: number;
  run: boolean;
  /** Remaining distance (m) or time (s), whichever was asked. */
  distance?: number;
  seconds?: number;
  yaw: number;
  lastPos: Vec3;
  stillFor: number;
}

interface TurnTask extends TaskBase {
  kind: 'turn';
  yaw: number;
}

type Task = MoveTask | WalkTask | TurnTask;

/** What the agent's body is doing: on its feet (riding the elevator included), or sitting in the passenger seat of the drone. */
export type Body = { kind: 'walking' } | { kind: 'seated'; seat: number };

/** Compass heading (degrees clockwise from north) of a layout yaw. */
export function headingOf(yaw: number) {
  const d = (-yaw * 180) / Math.PI;
  return ((d % 360) + 360) % 360;
}

export function yawOfHeading(deg: number) {
  return (-deg * Math.PI) / 180;
}

function wrapAngle(a: number) {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function deferred(): { resolve: (r: TaskResult) => void; done: Promise<TaskResult> } {
  let resolve!: (r: TaskResult) => void;
  const done = new Promise<TaskResult>((r) => {
    resolve = r;
  });
  return { resolve, done };
}

export class Agent {
  readonly player: Player;
  readonly keyId: string;
  readonly motor: CharacterMotor;
  readonly created = Date.now();
  lastActivity = Date.now();
  yaw: number;
  pitch = 0;
  private task: Task | null = null;
  /** Simulated time (ms) advanced by step(), so stuck detection is independent of wall-clock. */
  private clock = 0;
  private lastResult: TaskResult | null = null;
  /** Chat lines heard since the agent joined (newest last), after the private ones still unread from before. */
  private readonly inbox: Heard[] = [];
  /** Id of the last world event handed to this avatar by wait_for_events, or of the latest when it joined. */
  eventCursor = 0;
  private readonly leaving = new AbortController();
  private readonly world: World;
  private readonly nav: NavigationMesh;
  private readonly onDoor = ({ id, open, by }: WorldEvents['door'][0]) => {
    const task = this.task;
    if (task && open && by === this.id && !task.doorsOpened.includes(id)) {
      task.doorsOpened.push(id);
    }
  };

  /** Standing in the car, it goes up and down with the car's floor, in the same tick as the floor. */
  private readonly onCar = ({ from, to }: WorldEvents['car'][0]) => {
    if (this.body.kind !== 'walking' || !inCar(from, this.motor.state.position)) return;
    this.motor.ride(to - from);
    this.sync(this.player.pose.speed);
  };

  constructor(world: World, nav: NavigationMesh, player: Player, keyId: string) {
    this.world = world;
    this.nav = nav;
    this.player = player;
    this.keyId = keyId;
    this.yaw = player.pose.yaw;
    this.motor = new CharacterMotor(world.sw, player.pose.p, world.layout.zones);
    for (let i = 0; i < 20; i++) this.motor.step(this.idle(), AGENT_DT);
    this.sync();
    world.on('door', this.onDoor);
    world.on('car', this.onCar);
    // Back under the same id (same key, same name): what was said to it privately while it was
    // away. All of it is unread private lines to this agent, which the inbox never drops, so they
    // go straight in rather than through hear, whose look for something to drop finds nothing
    // each time and made thousands of them take seconds.
    for (const entry of world.unreadChat(this.id)) this.inbox.push({ entry, read: false });
  }

  get id() {
    return this.player.info.id;
  }

  get name() {
    return this.player.info.name;
  }

  /** Read from the drone's crew, which decides who sits where. */
  get body(): Body {
    const seat = this.world.crew.seatOf(this.id);
    return seat === null ? { kind: 'walking' } : { kind: 'seated', seat };
  }

  /** Where the agent is: its motor's position on foot, its seat in the drone. */
  get position(): Vec3 {
    return this.body.kind === 'seated' ? this.player.pose.p : this.motor.state.position;
  }

  get heading() {
    return headingOf(this.yaw);
  }

  get busy() {
    return this.task !== null;
  }

  get currentTask() {
    return this.task?.kind ?? null;
  }

  get previousResult() {
    return this.lastResult;
  }

  /** Aborts when the avatar leaves the world. */
  get gone(): AbortSignal {
    return this.leaving.signal;
  }

  /** Remaining path corners of the current move's walking leg, for status reports. */
  get route(): Vec3[] {
    return this.task?.kind === 'move_to' ? this.task.path.slice(this.task.idx) : [];
  }

  touch() {
    this.lastActivity = Date.now();
  }

  /** A line waits for the agent until read_messages hands it over; its own lines never wait. */
  private waiting(h: Heard) {
    return !h.read && h.entry.from !== this.id;
  }

  hear(entry: ChatEntry) {
    this.inbox.push({ entry, read: false });
    // Over the cap the oldest lines go: first those already read (and the agent's own), then
    // unread lines for everyone. An unread private line is never dropped.
    this.dropOldest((h) => !this.waiting(h));
    this.dropOldest((h) => !h.entry.to);
  }

  /** Drops the oldest lines `may` allows until the inbox is down to its cap. */
  private dropOldest(may: (h: Heard) => boolean) {
    let over = this.inbox.length - INBOX_CAP;
    for (let i = 0; over > 0 && i < this.inbox.length; ) {
      if (may(this.inbox[i])) {
        this.inbox.splice(i, 1);
        over--;
      } else i++;
    }
  }

  /** Lines heard that read_messages has not handed over yet, not counting the agent's own; `private` of them are private. */
  get unread() {
    const waiting = this.inbox.filter((h) => this.waiting(h));
    return { messages: waiting.length, private: waiting.filter((h) => h.entry.to).length };
  }

  /**
   * The lines not read yet, oldest first, which are read from then on (beyond `limit` they stay
   * unread for the next call); or, given `since`, the latest lines heard after that server
   * time, read or not, which leaves them as they were.
   */
  readMessages(opts: { since?: number; limit?: number } = {}): ChatEntry[] {
    const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
    const since = opts.since;
    if (since !== undefined) return this.inbox.filter((h) => h.entry.t > since).slice(-limit).map((h) => h.entry);
    const handed = this.inbox.filter((h) => !h.read).slice(0, limit);
    // The store first: a write that fails marks nothing, and the next call hands the same lines over.
    this.world.markChatRead(handed.filter((h) => h.entry.to?.id === this.id).map((h) => h.entry.id));
    for (const h of handed) h.read = true;
    return handed.map((h) => h.entry);
  }

  private idle(): MoveInput {
    return { forward: 0, right: 0, run: false, jump: false, yaw: this.yaw };
  }

  private result(t: Pick<Task, 'kind' | 'travelled' | 'doorsOpened'>, status: TaskStatus, message: string): TaskResult {
    const [x, y, z] = this.position;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return { task: t.kind, status, message, position: [r2(x), r2(y), r2(z)], heading: Math.round(this.heading), travelled: Math.round(t.travelled * 10) / 10, doorsOpened: t.doorsOpened };
  }

  private finish(status: TaskStatus, message: string) {
    const t = this.task;
    if (!t) return;
    this.task = null;
    const r = this.result(t, status, message);
    this.lastResult = r;
    t.resolve(r);
  }

  /** Cancels whatever the agent is doing. */
  stop(reason = 'Stopped.') {
    this.finish('interrupted', reason);
  }

  private begin<T extends Task>(t: Omit<T, keyof TaskBase>): Promise<TaskResult> {
    this.stop('Interrupted by a new command.');
    const d = deferred();
    this.task = { ...(t as object), started: Date.now(), travelled: 0, doorsOpened: [], ...d } as unknown as Task;
    return d.done;
  }

  /** A task that ends before it begins, without moving: its result, which becomes the latest. It
   * replaces whatever the agent was doing, as a task that begins does. */
  settle(kind: Task['kind'], status: TaskStatus, message: string): Promise<TaskResult> {
    this.stop('Interrupted by a new command.');
    const r = this.result({ kind, travelled: 0, doorsOpened: [] }, status, message);
    this.lastResult = r;
    return Promise.resolve(r);
  }

  /**
   * Walks to `target`. Given `callSpots` (where to stand to reach each stop's call button), a
   * target on the other level is reached by the elevator instead of the stairs: to the button,
   * call the car, step in, ride, step out.
   */
  moveTo(target: Vec3, label: string, run = false, callSpots?: readonly [Vec3, Vec3]): Promise<TaskResult> {
    const ride = callSpots ? this.planRide(target) : undefined;
    const t: Omit<MoveTask, keyof TaskBase> = { kind: 'move_to', target, label, run, leg: target, path: [], idx: 0, complete: true, best: Infinity, bestAt: this.clock, replans: 0, ride };
    if (ride?.stage === 'to-button' && !this.planLeg(t, callSpots![ride.from])) return this.settle('move_to', 'unreachable', 'There is no walkable route to the elevator.');
    if (!ride && !this.planLeg(t, target)) return this.settle('move_to', 'unreachable', `There is no walkable route to ${label}.`);
    return this.begin<MoveTask>(t);
  }

  /** How a move to `target` rides the elevator, if it does: from the stop nearer the agent to the one nearer the target, or on from inside the car. */
  private planRide(target: Vec3): Ride | undefined {
    const to = nearestStop(target[1]);
    const ride = (from: Stop, stage: RideStage): Ride => ({ from, to, stage, since: this.clock, called: -Infinity });
    if (inCar(this.world.sw.elevatorCarY, this.position)) {
      return standsOpen(elevatorPose(this.world.elevator.state, Date.now()), to) ? undefined : ride(to === 0 ? 1 : 0, 'riding');
    }
    const from = nearestStop(this.position[1]);
    return from === to ? undefined : ride(from, 'to-button');
  }

  /** Starts a walking leg to `to`, with fresh stuck detection. False if there is no route. */
  private planLeg(t: Pick<MoveTask, 'leg' | 'path' | 'idx' | 'complete' | 'best' | 'bestAt' | 'replans'>, to: Vec3): boolean {
    const path = this.nav.path(this.position, to);
    if (!path) return false;
    t.leg = to;
    t.path = path.points;
    t.idx = path.points.length > 1 ? 1 : 0;
    t.complete = path.complete;
    t.best = Infinity;
    t.bestAt = this.clock;
    t.replans = 0;
    return true;
  }

  walk(o: { forward: number; right: number; distance?: number; seconds?: number; run?: boolean }): Promise<TaskResult> {
    return this.begin<WalkTask>({
      kind: 'walk',
      forward: o.forward,
      right: o.right,
      run: !!o.run,
      distance: o.distance,
      seconds: o.seconds,
      yaw: this.yaw,
      lastPos: this.position,
      stillFor: 0,
    });
  }

  turnTo(yaw: number): Promise<TaskResult> {
    return this.begin<TurnTask>({ kind: 'turn', yaw });
  }

  teleport(p: Vec3) {
    this.stop('Moved by the world.');
    this.motor.teleport(p);
    this.sync();
  }

  /** Sits down in the passenger seat of the drone, if it is free and the drone stands within reach; whatever the agent was doing stops. */
  board(now = Date.now()): BoardResult {
    const r = this.world.board(this.player, { pilot: false }, now);
    if (r.ok) {
      this.stop('Sat down in the drone.');
      this.sit(r.seat, now);
    }
    return r;
  }

  /** In its seat, wherever the drone is now, facing the way the cabin does: browsers draw it so,
   * and look reports what it sees from there. */
  private sit(seat: number, now = Date.now()) {
    this.yaw = this.world.dronePose(now).yaw;
    this.world.setAgentPose(this.player, this.world.seatedFeet(seat, now), this.yaw, this.pitch, 0, true);
  }

  /** Climbs out of the drone once it stands somewhere: beside it if there is room, else where the world puts it, facing the way the cabin did. */
  leaveDrone(now = Date.now()): UnboardResult {
    const seat = this.world.crew.seatOf(this.id);
    if (seat !== null) this.sit(seat, now);
    const r = this.world.unboard(this.player, seat === null ? null : this.exitSpot(seat, now), now);
    if (r.ok) this.teleport(r.position);
    return r;
  }

  /** The first spot beside the drone that is on the navmesh, with nothing in the way of a body there. */
  private exitSpot(seat: number, now: number): Vec3 | null {
    for (const c of exitSpots(this.world.dronePose(now), seat)) {
      const p = this.nav.snap(c, 0.6, 1.5);
      if (!p || Math.hypot(p[0] - c[0], p[2] - c[2]) > 0.6) continue;
      // The navmesh lies a few centimetres off the floor either way: start above it and settle.
      const spot: Vec3 = [p[0], p[1] + 0.05, p[2]];
      if (this.world.standable(spot)) return spot;
    }
    return null;
  }

  private turnToward(target: number, dt: number) {
    const d = wrapAngle(target - this.yaw);
    const step = TURN_RATE * dt;
    this.yaw = wrapAngle(this.yaw + Math.max(-step, Math.min(step, d)));
    return Math.abs(d);
  }

  step(dt: number) {
    this.clock += dt * 1000;
    const body = this.body;
    if (body.kind === 'seated') {
      // The motor rests where the agent climbed in; the body goes where the drone goes.
      this.sit(body.seat);
      return;
    }
    const t = this.task;
    const before = this.position;
    let input = this.idle();
    if (t?.kind === 'turn') {
      if (this.turnToward(t.yaw, dt) < 1e-3) {
        this.yaw = t.yaw;
        this.finish('done', `Now facing ${Math.round(this.heading)}°.`);
      }
      input = this.idle();
    } else if (t?.kind === 'walk') {
      input = { forward: t.forward, right: t.right, run: t.run, jump: false, yaw: t.yaw };
    } else if (t?.kind === 'move_to') {
      input = t.ride ? this.rideStep(t, t.ride, dt) : this.steer(t, dt);
    }
    this.motor.step(input, dt);
    const after = this.position;
    const moved = Math.hypot(after[0] - before[0], after[2] - before[2]);
    this.sync(moved / dt);
    // Run the sensors before completing a walk: its final step can open a door.
    this.world.updateDoors();
    if (t && this.task === t) {
      t.travelled += moved;
      if (t.kind === 'walk') this.progressWalk(t, moved, dt);
    }
    if (after[1] < 0.5) {
      // Fell into the sea: back to the boat landing, like a person would be.
      this.teleport(this.world.layout.respawn.position);
      this.world.updateDoors();
    }
  }

  private progressWalk(t: WalkTask, moved: number, dt: number) {
    if (t.distance !== undefined) {
      t.distance -= moved;
      if (t.distance <= 0.02) return this.finish('done', `Walked ${t.travelled.toFixed(1)} m.`);
    }
    if (t.seconds !== undefined) {
      t.seconds -= dt;
      if (t.seconds <= 0) return this.finish('done', `Walked ${t.travelled.toFixed(1)} m.`);
    }
    t.stillFor = moved < 0.2 * PLAYER.walkSpeed * dt ? t.stillFor + dt : 0;
    if (t.stillFor > 0.75) this.finish('blocked', `Something is in the way after ${t.travelled.toFixed(1)} m.`);
  }

  /**
   * One step of a move that rides the elevator. Walking stages follow their leg; at the button
   * and in the car the agent stands still and asks for the car until it stands open where it
   * is wanted, then plans the next leg.
   */
  private rideStep(t: MoveTask, r: Ride, dt: number): MoveInput {
    const car = elevatorPose(this.world.elevator.state, Date.now());
    switch (r.stage) {
      case 'to-button':
      case 'leaving':
        return this.steer(t, dt);
      case 'boarding':
        if (standsOpen(car, r.from) || inCar(this.world.sw.elevatorCarY, this.position)) return this.steer(t, dt);
        this.enter(t, r, 'calling'); // it left, or is closing, before the agent got in
        return this.idle();
      case 'calling':
        if (!standsOpen(car, r.from)) return this.waitForCar(r, r.from);
        if (!this.planLeg(t, carPoint(DIMS.ELEVATOR.stops[r.from]))) {
          this.finish('blocked', `There is no way into the elevator at the ${stopName(r.from)}.`);
          return this.idle();
        }
        this.enter(t, r, 'boarding');
        return this.steer(t, dt);
      case 'riding':
        if (!standsOpen(car, r.to)) return this.waitForCar(r, r.to);
        if (!this.planLeg(t, t.target)) {
          this.finish('unreachable', `There is no walkable route to ${t.label}.`);
          return this.idle();
        }
        this.enter(t, r, 'leaving');
        return this.steer(t, dt);
    }
  }

  /** The next stage of a ride, from now. A stage spent standing has no leg to walk. */
  private enter(t: MoveTask, r: Ride, stage: RideStage) {
    r.stage = stage;
    r.since = this.clock;
    r.called = -Infinity;
    if (stage === 'calling' || stage === 'riding') {
      t.path = [];
      t.idx = 0;
    }
  }

  /** Stands still and asks for the car at `stop` about once a second, until it gives up. */
  private waitForCar(r: Ride, stop: Stop): MoveInput {
    if (this.clock - r.since > RIDE_WAIT_MS) {
      const s = RIDE_WAIT_MS / 1000;
      this.finish(
        'blocked',
        r.stage === 'calling'
          ? `Waited ${s} s at the ${stopName(stop)} for the elevator, and it did not come.`
          : `Waited ${s} s in the elevator, and it did not take ${this.name} to the ${stopName(stop)}.`,
      );
      return this.idle();
    }
    if (this.clock - r.called >= CALL_EVERY_MS) {
      r.called = this.clock;
      const called = this.world.callElevator(this.player, stop, Date.now());
      if (!called.ok) this.finish('blocked', `Could not call the elevator to the ${stopName(stop)}: ${called.message}`);
    }
    return this.idle();
  }

  /** The walking leg is done: the move ends, or the ride goes on to its next stage. */
  private legDone(t: MoveTask) {
    const r = t.ride;
    if (r?.stage === 'to-button') return this.enter(t, r, 'calling');
    if (r?.stage === 'boarding') return this.enter(t, r, inCar(this.world.sw.elevatorCarY, this.position) ? 'riding' : 'calling');
    const by = r ? ' by the elevator' : '';
    this.finish(
      t.complete ? 'arrived' : 'nearest',
      t.complete ? `Arrived at ${t.label}${by}.` : `Got as close as possible to ${t.label}${by} (${this.distanceTo(t.target).toFixed(1)} m away).`,
    );
  }

  /** What the walking leg under way leads to, for a sentence. */
  private legName(t: MoveTask) {
    return t.ride && t.ride.stage !== 'leaving' ? 'the elevator' : t.label;
  }

  private steer(t: MoveTask, dt: number): MoveInput {
    const [x, y, z] = this.position;
    let corner = t.path[t.idx];
    const last = t.idx === t.path.length - 1;
    let dist = Math.hypot(corner[0] - x, corner[2] - z);
    // Corners stack up in the stair tower; only count one as reached at its own level.
    const level = Math.abs(corner[1] - y) < (last ? 0.8 : 1.2);
    if (dist < (last ? FINAL_REACHED : CORNER_REACHED) && level) {
      if (last) {
        this.legDone(t);
        return this.idle();
      }
      t.idx += 1;
      t.best = Infinity;
      t.bestAt = this.clock;
      corner = t.path[t.idx];
      dist = Math.hypot(corner[0] - x, corner[2] - z);
    }
    const now = this.clock;
    if (dist < t.best - 0.05) {
      t.best = dist;
      t.bestAt = now;
    } else if (now - t.bestAt > STUCK_MS) {
      if (!this.replan(t)) return this.idle();
    }
    const want = Math.atan2(-(corner[0] - x), -(corner[2] - z));
    const err = this.turnToward(want, dt);
    // Slow down for tight corners and near the end so the motor does not overshoot.
    const forward = err > 1.0 ? 0.15 : err > 0.5 ? 0.5 : last && dist < 1.2 ? 0.6 : 1;
    return { forward, right: 0, run: t.run && dist > 2, jump: false, yaw: this.yaw };
  }

  private replan(t: MoveTask): boolean {
    const replans = t.replans + 1;
    if (replans > MAX_REPLANS || !this.planLeg(t, t.leg)) {
      this.finish('blocked', `The way to ${this.legName(t)} is blocked.`);
      return false;
    }
    t.replans = replans;
    return true;
  }

  distanceTo(p: Vec3) {
    const [x, y, z] = this.position;
    return Math.hypot(p[0] - x, p[1] - y, p[2] - z);
  }

  private sync(speed = 0) {
    const s = this.motor.state;
    this.world.setAgentPose(this.player, s.position, this.yaw, this.pitch, speed, s.grounded);
  }

  dispose() {
    this.leaving.abort();
    this.world.off('door', this.onDoor);
    this.world.off('car', this.onCar);
    this.stop('Left the world.');
    this.motor.dispose();
  }
}
