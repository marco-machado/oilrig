import { createHash } from 'node:crypto';
import { DIMS, type Vec3, carPanel, displayKey, elevatorPose, exitSpots, inCar, sameName } from '@oilrig/shared';
import { type Player, type World, agentName, chatAudience, inAudience } from '../world/world.ts';
import { AGENT_DT, Agent, type Body, type TaskResult, yawOfHeading } from './agent.ts';
import { NavigationMesh } from './navmesh.ts';
import { DRONE_NAME, LIFT_CAR_NAME, type Perception, type PerceptionContext, Sight, type ViewerSelf, perceivables, perceive } from './perception.ts';
import { type Stop, carPoint, nearestStop, standsOpen, stopName } from './ride.ts';

export interface AgentLimits {
  perKey: number;
  total: number;
  /** Agents with no API activity for this long leave on their own. */
  idleMs: number;
}

export class AgentError extends Error {
  readonly code: string;
  readonly status: 400 | 403 | 404 | 409 | 422 | 429;
  constructor(code: string, message: string, status: AgentError['status'] = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Chat lines an avatar has not read yet (its own not counted), and how many of them are private. */
export interface Unread {
  messages: number;
  private: number;
}

export interface AvatarStatus {
  id: string;
  name: string;
  position: Vec3;
  heading: number;
  task: string | null;
  lastResult: TaskResult | null;
  joinedAt: number;
  unread: Unread;
  body: Body;
}

const idOf = (keyId: string, key: string) => createHash('sha256').update(`${keyId}\n${key}`).digest('hex').slice(0, 12);

/** An agent's player id: the same for the same key and the same name (as `sameName` judges it), so
 * that one that leaves and joins again finds the private lines it has not read. */
export function agentId(keyId: string, name: string) {
  return idOf(keyId, displayKey(agentName(name)));
}

/** The id the same agent had while ids went by the name's case alone: one for each spelling of
 * its name, where `agentId` has one for them all. `spawn` moves the chat kept under them to the
 * id of today. Remove it with its exception: an unread line is kept 30 days, so by then nothing
 * is left under such an id. */
export function formerAgentId(keyId: string, name: string) {
  // check-allow name-case: finds the chat stored under ids made before they went by displayKey (until 2027-01-31, approved by Marco)
  return idOf(keyId, agentName(name).toLowerCase());
}

/** Runs every AI agent: spawning, the fixed-rate simulation loop, idle clean-up. */
export class AgentManager {
  readonly world: World;
  readonly nav: NavigationMesh;
  private readonly agents = new Map<string, Agent>();
  private readonly limits: AgentLimits;
  private readonly ctx: PerceptionContext;
  private running = false;
  private last = 0;
  private acc = 0;

  private constructor(world: World, nav: NavigationMesh, limits: AgentLimits) {
    this.world = world;
    this.nav = nav;
    this.limits = limits;
    this.ctx = { world, sight: new Sight(world), objects: perceivables(world.layout) };
    world.on('chat', (e) => {
      const audience = chatAudience(e);
      for (const a of this.agents.values()) if (inAudience(audience, [a.id])) a.hear(e);
    });
    world.on('drone', (s) => {
      if (s.phase === 'landed') this.nav.setDrone({ position: s.from, yaw: s.padYaw });
      else this.nav.setDrone(null);
    });
    world.on('displaced', (p) => {
      const a = this.agents.get(p.info.id);
      if (a) a.teleport(p.pose.p);
    });
  }

  static async create(world: World, limits: Partial<AgentLimits> = {}) {
    const nav = await NavigationMesh.build(world.sw);
    const s = world.drone.state;
    if (world.sw.droneParked) nav.setDrone({ position: s.from, yaw: s.padYaw });
    return new AgentManager(world, nav, { perKey: 3, total: 24, idleMs: 30 * 60_000, ...limits });
  }

  /** Runs the simulation: the agents advance right before each of the world's snapshots, so
   * every snapshot shows them one snapshot interval further on. On a timer of their own they
   * were two steps on in one snapshot and four in the next, and a steady walk looked uneven.
   * Safe to call twice. */
  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.acc = 0;
    this.world.beforeSnapshot = () => this.tick();
  }

  /** Stops the simulation; agents stay where they are. */
  pause() {
    if (!this.running) return;
    this.running = false;
    this.world.beforeSnapshot = null;
  }

  /** Stops the loop and sends every agent away. */
  stop() {
    this.pause();
    for (const a of [...this.agents.values()]) this.remove(a);
  }

  /** Sends away every avatar a key brought aboard (the key was revoked). */
  removeForKey(keyId: string) {
    for (const a of this.forKey(keyId)) this.remove(a);
  }

  /** Advances the simulation by real elapsed time in fixed steps. */
  private tick() {
    const now = performance.now();
    this.acc += Math.min((now - this.last) / 1000, 0.25);
    this.last = now;
    while (this.acc >= AGENT_DT) {
      this.acc -= AGENT_DT;
      this.step(AGENT_DT);
    }
    const wall = Date.now();
    for (const a of [...this.agents.values()]) {
      if (wall - a.lastActivity > this.limits.idleMs) this.remove(a);
    }
  }

  step(dt: number) {
    for (const a of this.agents.values()) a.step(dt);
  }

  get count() {
    return this.agents.size;
  }

  forKey(keyId: string): Agent[] {
    return [...this.agents.values()].filter((a) => a.keyId === keyId).sort((a, b) => a.created - b.created);
  }

  spawn(keyId: string, name: string, placeId?: string): Agent {
    if (this.forKey(keyId).length >= this.limits.perKey) {
      throw new AgentError('too-many-avatars', `This key already has ${this.limits.perKey} avatars aboard. Make one leave first.`, 409);
    }
    if (this.agents.size >= this.limits.total) throw new AgentError('world-full', 'The platform is full of agents right now.', 409);
    const shown = agentName(name);
    if (this.world.nameAboard(shown)) throw new AgentError('name-taken', `Someone aboard is called "${shown}". Pick another name.`, 409);
    const layout = this.world.layout;
    let at = layout.spawn.position;
    if (placeId) {
      const place = layout.places.find((p) => p.id === placeId);
      if (!place) throw new AgentError('unknown-place', `No place called "${placeId}". Use list_places.`, 404);
      at = place.position;
    }
    // Do not spawn inside someone: step aside along a small spiral if needed.
    const spot = this.freeSpot(at);
    const id = agentId(keyId, name);
    // Every spelling of this name the key joined under before had an id of its own: the chat
    // says which spellings there were, and the hash that only this key's spelling gives proves it.
    for (const was of this.world.chatParties()) {
      if (was.id !== id && sameName(was.name, name) && formerAgentId(keyId, was.name) === was.id) this.world.moveChat(was.id, id);
    }
    const player = this.world.addAgent(name, spot, layout.spawn.yaw, id);
    const agent = new Agent(this.world, this.nav, player, keyId);
    this.agents.set(agent.id, agent);
    return agent;
  }

  private freeSpot(at: Vec3): Vec3 {
    const taken = this.world.online().map((p) => p.pose.p);
    for (let i = 0; i < 12; i++) {
      const a = i * 2.4;
      const r = i === 0 ? 0 : 0.8 + i * 0.25;
      const p: Vec3 = [at[0] + Math.cos(a) * r, at[1], at[2] + Math.sin(a) * r];
      const snapped = this.nav.snap(p, 0.6, 1);
      if (!snapped) continue;
      const spot: Vec3 = [snapped[0], at[1], snapped[2]];
      // Only where a body fits: not over the shaft where the car is not, nor in the parked drone.
      if (taken.every((q) => Math.hypot(q[0] - spot[0], q[2] - spot[2]) > 0.9) && this.world.standable(spot)) return spot;
    }
    return at;
  }

  /** The key's avatar by id, or its most recent one when no id is given, if it is aboard. */
  find(keyId: string, id?: string): Agent | undefined {
    if (!id) return this.forKey(keyId).at(-1);
    const a = this.agents.get(id);
    return a?.keyId === keyId ? a : undefined;
  }

  /** The key's avatar by id, or its most recent one when no id is given. */
  get(keyId: string, id?: string): Agent {
    const a = this.find(keyId, id);
    if (!a && id) throw new AgentError('unknown-avatar', `No avatar ${id} belongs to this key.`, 404);
    if (!a) throw new AgentError('not-joined', 'You have no avatar aboard. Call join_world first.', 404);
    a.touch();
    return a;
  }

  /** Whoever is aboard, person or agent, by id or by name (compared as display names are). A string that is one's id
   * and another's name, or the name of more than one, is refused, not guessed at: a private line
   * must not reach the wrong one. */
  aboard(idOrName: string): Player | undefined {
    const online = this.world.online();
    const byId = online.find((q) => q.info.id === idOrName);
    const named = online.filter((q) => sameName(q.info.name, idOrName));
    if (named.length > 1) {
      throw new AgentError('ambiguous', `More than one aboard is called "${idOrName}": use an id instead, ${named.map((q) => q.info.id).join(' or ')}.`, 422);
    }
    const byName = named[0];
    if (byId && byName && byId !== byName) {
      throw new AgentError(
        'ambiguous',
        `"${idOrName}" is the id of ${byId.info.name} and the name of someone else aboard: say "${byId.info.name}" for ${byId.info.name}, or ${byName.info.id} for the one called ${byName.info.name}.`,
        422,
      );
    }
    return byId ?? byName;
  }

  remove(a: Agent) {
    if (!this.agents.has(a.id)) return;
    this.agents.delete(a.id);
    a.dispose();
    this.world.removeAgent(a.player);
  }

  status(a: Agent): AvatarStatus {
    const p = a.position;
    return {
      id: a.id,
      name: a.name,
      position: [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100, Math.round(p[2] * 100) / 100],
      heading: Math.round(a.heading),
      task: a.currentTask,
      lastResult: a.previousResult,
      joinedAt: a.created,
      unread: a.unread,
      body: a.body,
    };
  }

  /** What the agent perceives; `actions`: what interact accepts on a thing it sees. */
  perceive(a: Agent, actions?: ViewerSelf['actions']): Perception & { unread: Unread } {
    const body = a.body;
    const seated = body.kind === 'seated';
    const seen = perceive(
      this.ctx,
      { id: a.id, position: a.position, yaw: a.yaw, inDrone: seated },
      { name: a.name, task: a.currentTask, surface: seated ? null : (a.motor.groundSurface() ?? null), body, actions },
    );
    return { ...seen, unread: a.unread };
  }

  /**
   * Resolves a move target: a place id, an object id (furniture, door, landmark), an avatar, or
   * coordinates. `blocked`: there is no going there now, and why. `car`: the target is the
   * elevator car, which a move walks into and never rides to.
   */
  resolveTarget(a: Agent, target: { place?: string; position?: Vec3; object?: string; avatar?: string }): { point: Vec3; label: string; blocked?: string; car?: true } {
    const layout = this.world.layout;
    if (target.position) return { point: target.position, label: `(${target.position.map((v) => v.toFixed(1)).join(', ')})` };
    if (target.place) {
      const place = layout.places.find((p) => p.id === target.place);
      if (place) return { point: place.position, label: place.name };
      // Accept an object id given as a place, too.
      return this.resolveTarget(a, { object: target.place });
    }
    if (target.avatar) {
      const p = this.aboard(target.avatar);
      if (!p) throw new AgentError('unknown-avatar', `Nobody called "${target.avatar}" is aboard.`, 404);
      return { point: p.pose.p, label: p.info.name };
    }
    if (target.object === 'drone') {
      if (this.world.drone.state.phase === 'away') throw new AgentError('not-here', 'The drone is away.', 409);
      if (!this.world.droneGrounded) throw new AgentError('airborne', 'The drone is in the air: wait for it to land (move_to "helipad" to meet it there).', 409);
      return { point: this.besideDrone(a.position), label: DRONE_NAME };
    }
    if (target.object === 'lift-car') return this.intoCar(a);
    if (target.object) {
      const o = this.ctx.objects.find((q) => q.id === target.object);
      if (!o) throw new AgentError('unknown-target', `No place or object called "${target.object}".`, 404);
      return { point: this.besideObject(o), label: o.name };
    }
    throw new AgentError('no-target', 'Give a place, object, avatar or position.', 422);
  }

  /**
   * Into the car, if it stands open at the agent's level (or opens there). A move to the car
   * never rides it (move_to with elevator rides to a place instead), so anywhere else it is
   * blocked, with what to press.
   */
  private intoCar(a: Agent): { point: Vec3; label: string; blocked?: string; car: true } {
    const pose = elevatorPose(this.world.elevator.state, Date.now());
    const into = { point: carPoint(pose.y), label: LIFT_CAR_NAME, car: true as const };
    if (inCar(pose.y, a.position)) return { ...into, blocked: pose.stop === null ? 'Already in the elevator, which is moving.' : undefined };
    const level = nearestStop(a.position[1]);
    if (standsOpen(pose, level)) return into;
    const here = stopName(level);
    const call = `interact with "lift-call-${level}" to call it, and move_to "lift-car" once it is here.`;
    if (pose.stop === level) return { ...into, blocked: `The elevator doors are closing at the ${here}: ${call}` };
    const where = pose.stop === null ? 'moving' : `at the ${stopName(pose.stop as Stop)}`;
    return { ...into, blocked: `The elevator is ${where}, not at the ${here}: ${call}` };
  }

  /** Where move_to "lift-call-0" and "lift-call-1" take an agent: within reach of each stop's call button. */
  liftCallSpots(): [Vec3, Vec3] {
    const spot = (stop: Stop) => this.besideObject(this.ctx.objects.find((q) => q.id === `lift-call-${stop}`)!);
    return [spot(0), spot(1)];
  }

  /** Where to stand to be at an object: beside the floor under its first point. */
  private besideObject(o: { points: readonly Vec3[] }): Vec3 {
    const p = o.points[0];
    return this.beside([p[0], p[1] - 0.5, p[2]]);
  }

  /** Where to stand to board the drone: of the spots beside its hull, the nearest to `from` on
   * the navmesh. Taken from where the drone stands, not from its obstacle on the navmesh, which
   * a drone with someone at the controls does not leave even on the ground. */
  private besideDrone(from: Vec3): Vec3 {
    const pose = this.world.dronePose();
    let best: Vec3 | null = null;
    for (const c of DIMS.DRONE.seats.flatMap((_, seat) => exitSpots(pose, seat))) {
      const p = this.nav.snap(c, 0.6, 1.5);
      if (!p || Math.hypot(p[0] - c[0], p[2] - c[2]) > 0.6) continue;
      if (!best || Math.hypot(p[0] - from[0], p[2] - from[2]) < Math.hypot(best[0] - from[0], best[2] - from[2])) best = p;
    }
    return best ?? this.beside(pose.position);
  }

  /** Where to stand to be beside something whose floor is at `floor`: the closest walkable point within a couple of metres. */
  private beside(floor: Vec3): Vec3 {
    return this.nav.snap(floor, 3, 1.5) ?? floor;
  }

  /** Point an agent can face: object, avatar or place by id. */
  locate(id: string): Vec3 | null {
    const o = this.ctx.objects.find((q) => q.id === id);
    if (o) return o.points[0];
    if (id === 'drone') return this.world.dronePose().position;
    if (id === 'lift-car') return carPanel(this.world.sw.elevatorCarY);
    const p = this.aboard(id);
    if (p) return p.pose.p;
    const place = this.world.layout.places.find((q) => q.id === id);
    return place?.position ?? null;
  }

  turnYaw(a: Agent, o: { degrees?: number; heading?: number; face?: string }): number {
    if (o.face) {
      const p = this.locate(o.face);
      if (!p) throw new AgentError('unknown-target', `Nothing called "${o.face}" to face.`, 404);
      const [x, , z] = a.position;
      return Math.atan2(-(p[0] - x), -(p[2] - z));
    }
    if (o.heading !== undefined) return yawOfHeading(o.heading);
    if (o.degrees !== undefined) return a.yaw - (o.degrees * Math.PI) / 180;
    throw new AgentError('no-turn', 'Give degrees, heading or face.', 422);
  }
}
