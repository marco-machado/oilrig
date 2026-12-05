import { type ChatEntry, DIMS, type Vec3, elevatorPose } from '@oilrig/shared';
import type { Agent, TaskResult } from '../agents/agent.ts';
import { AgentError, type AgentManager, type AvatarStatus, type Unread, agentId } from '../agents/manager.ts';
import { areaAt, timeReport, weatherReport } from '../agents/perception.ts';
import { type World, agentName } from '../world/world.ts';
import { type EventLog, type LoggedEvent, type WorldEventType, visibleTo } from './events.ts';
import { type InteractAction, type Interactable, type Outcome, type Waiting, interactables } from './interactables.ts';
import type { Action } from './schemas.ts';

// The operations behind both the REST endpoints and the MCP tools, so both behave alike.

export interface ActionOutcome {
  status: string;
  message: string;
  result: TaskResult | null;
  avatar: AvatarStatus;
  /** recall_drone: when the drone should touch down on the pad (ISO), null when it is there. */
  eta?: string | null;
}

/** How long a wait for events may last, in seconds. */
export const WAIT_SECONDS = { min: 1, max: 30, default: 25 } as const;

const iso = (ms: number) => new Date(ms).toISOString();

/** A chat line as the API shows it: `private` when it was for one person or agent only. */
const message = (e: ChatEntry) => ({ ...e, private: e.to !== undefined });

export class ApiService {
  readonly world: World;
  readonly agents: AgentManager;
  private readonly events: EventLog;
  /** Whether a name belongs to a registered person (agents may not use it). */
  private readonly nameTaken: (name: string) => Promise<boolean>;
  /** What interact operates, by id. */
  private readonly things: ReadonlyMap<string, Interactable>;

  constructor(world: World, agents: AgentManager, events: EventLog, nameTaken: (name: string) => Promise<boolean> = async () => false) {
    this.world = world;
    this.agents = agents;
    this.events = events;
    this.nameTaken = nameTaken;
    this.things = interactables(world);
  }

  worldStatus(now = Date.now()) {
    const w = this.world;
    const drone = w.drone.state;
    const pose = w.dronePose(now);
    const pilot = w.crew.pilot;
    const round = (p: Vec3): Vec3 => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10, Math.round(p[2] * 10) / 10];
    return {
      time: timeReport(w, now),
      weather: weatherReport(w, now),
      avatars: w.online().map((p) => ({
        id: p.info.id,
        name: p.info.name,
        kind: p.info.kind ?? ('human' as const),
        position: round(p.pose.p),
        area: areaAt(w, p.pose.p)?.id ?? null,
      })),
      doors: Object.fromEntries(Object.entries(w.doorStates()).map(([id, open]) => [id, open ? ('open' as const) : ('closed' as const)])),
      drone: {
        phase: drone.phase,
        position: drone.phase === 'away' ? null : round(pose.position),
        nextArrival: drone.phase === 'away' ? iso(drone.until) : null,
        departs: drone.phase === 'landed' ? iso(drone.until) : null,
        pilot: pilot ? (w.player(pilot)?.info.name ?? null) : null,
        passengers: w.crew.seats.slice(1).filter(Boolean).length,
      },
      elevator: (() => {
        const e = elevatorPose(w.elevator.state, now);
        return { at: e.stop === null ? null : DIMS.ELEVATOR.stopNames[e.stop], moving: e.phase === 'travel', doors: e.doors > 0.5 ? ('open' as const) : ('closed' as const) };
      })(),
    };
  }

  places() {
    return this.world.layout.places.map((p) => ({ id: p.id, name: p.name, position: p.position as Vec3 }));
  }

  avatars(keyId: string) {
    return this.agents.forKey(keyId).map((a) => this.agents.status(a));
  }

  /** Joins with a new avatar, or returns the key's avatar of the same name if it is already aboard. */
  async join(keyId: string, name: string, place?: string): Promise<{ avatar: AvatarStatus; created: boolean }> {
    // Judged as it will be shown: a name that differs only by what the world strips is the same name.
    const shown = agentName(name);
    const id = agentId(keyId, shown);
    if (!this.agents.find(keyId, id) && (await this.nameTaken(shown))) throw new AgentError('name-taken', `"${shown}" is someone's name here. Pick another.`, 409);
    // Looked up again after the wait: a call for the same name may have brought it aboard meanwhile.
    const same = this.agents.find(keyId, id);
    if (same) {
      same.touch();
      return { avatar: this.agents.status(same), created: false };
    }
    const a = this.agents.spawn(keyId, shown, place);
    a.eventCursor = this.events.lastId;
    return { avatar: this.agents.status(a), created: true };
  }

  leave(keyId: string, id?: string) {
    const a = this.agents.get(keyId, id);
    const status = this.agents.status(a);
    this.agents.remove(a);
    return status;
  }

  status(keyId: string, id?: string) {
    return this.agents.status(this.agents.get(keyId, id));
  }

  perception(keyId: string, id?: string) {
    const a = this.agents.get(keyId, id);
    const now = Date.now();
    return this.agents.perceive(a, (thing) => this.things.get(thing)?.actions(a, now));
  }

  /** Which avatar a call acts on: `id` if given, else the key's most recent one aboard (none: undefined). */
  avatarFor(keyId: string, id?: string): string | undefined {
    return id ?? this.agents.find(keyId)?.id;
  }

  /** The chat the avatar has not read, or null if the key has no such avatar aboard. */
  unread(keyId: string, id: string): { name: string; unread: Unread } | null {
    const a = this.agents.find(keyId, id);
    return a ? { name: a.name, unread: a.unread } : null;
  }

  /** Says something for everyone, or, `to` someone aboard (id or name), for them only. */
  say(keyId: string, id: string | undefined, text: string, to?: string) {
    const a = this.agents.get(keyId, id);
    const target = to === undefined ? undefined : this.agents.aboard(to);
    if (to !== undefined && !target) throw new AgentError('unknown-recipient', `Nobody called "${to}" is aboard.`, 422);
    const r = this.world.say(a.player, text, target?.info.id);
    if (!r.ok) throw new AgentError(r.code, r.message, r.code === 'rate-limited' ? 429 : 422);
    return message(r.entry);
  }

  readMessages(keyId: string, id: string | undefined, opts: { since?: number; limit?: number }) {
    const a = this.agents.get(keyId, id);
    const messages = a.readMessages(opts).map((m) => ({ ...message(m), self: m.from === a.id }));
    return { avatar: a.id, messages, unread: a.unread };
  }

  /** The ids of the key's avatars aboard: whose private lines it may see. */
  avatarIds(keyId: string) {
    return this.agents.forKey(keyId).map((a) => a.id);
  }

  /**
   * What happened aboard after event `since`, or after the avatar's own cursor (where its last
   * call left off, or when it joined), which then moves on past what is returned. Waits up to
   * `timeoutSeconds` for something if nothing has happened yet, unless private lines to the
   * avatar wait unread: then it answers at once, and as soon as one comes, whatever `types`
   * asks for, so they cannot go unnoticed. `signal`: the caller's request, whose end ends the
   * wait and moves nothing, since nobody gets the answer.
   */
  async waitEvents(
    keyId: string,
    id: string | undefined,
    o: { since?: number; types?: readonly WorldEventType[]; timeoutSeconds?: number; signal?: AbortSignal },
  ): Promise<{ events: Array<Omit<LoggedEvent, 'audience'>>; cursor: number; unread: Unread }> {
    const a = this.agents.get(keyId, id);
    const after = o.since ?? a.eventCursor;
    const types = o.types?.length ? new Set(o.types) : null;
    const seconds = Math.min(WAIT_SECONDS.max, Math.max(WAIT_SECONDS.min, o.timeoutSeconds ?? WAIT_SECONDS.default));
    const timeoutMs = a.unread.private > 0 ? 0 : seconds * 1000;
    const accept = (e: LoggedEvent) => visibleTo(e, [a.id]) && (!types || types.has(e.type));
    // Judged by the event, not by `a.unread`: the agent may not have heard the line yet when the log has it.
    const privateLine = (e: LoggedEvent) => e.type === 'chat' && (e.data as ChatEntry).to?.id === a.id;
    const until = o.signal ? AbortSignal.any([a.gone, o.signal]) : a.gone;
    const events = await this.events.wait(after, accept, timeoutMs, until, (e) => accept(e) || privateLine(e));
    a.touch();
    const cursor = events.at(-1)?.id ?? after;
    // Two waits at once for the same avatar: the one that ends with nothing must not move it back.
    // One whose caller went away hands nothing over: the next wait gets what came meanwhile.
    if (o.since === undefined && !o.signal?.aborted) a.eventCursor = Math.max(a.eventCursor, cursor);
    return { events: events.map(({ audience: _, ...e }) => e), cursor, unread: a.unread };
  }

  /** Recent chat: every line for everyone, and the private lines the key's avatars aboard sent or got. */
  chatLog(keyId: string, opts: { since?: number; limit?: number }) {
    const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
    return this.world
      .chatFor(this.avatarIds(keyId))
      .filter((m) => opts.since === undefined || m.t > opts.since)
      .slice(-limit)
      .map(message);
  }

  async act(keyId: string, id: string | undefined, action: Action, opts: { wait?: boolean; timeoutMs?: number } = {}): Promise<ActionOutcome> {
    const a = this.agents.get(keyId, id);
    const wait = opts.wait ?? true;
    const timeoutMs = opts.timeoutMs ?? 90_000;
    const outcome = (status: string, message: string, result: TaskResult | null): ActionOutcome => ({
      status,
      message,
      result,
      avatar: this.agents.status(a),
    });

    if (a.body.kind === 'seated' && (action.type === 'move_to' || action.type === 'walk' || action.type === 'turn')) {
      throw new AgentError('seated', `${a.name} is sitting in the drone. Leave the drone first: interact with "drone".`, 409);
    }
    switch (action.type) {
      case 'stop': {
        const was = a.currentTask;
        a.stop('Stopped on request.');
        return outcome('done', was ? `Stopped ${was}.` : 'Already standing still.', null);
      }
      case 'interact': {
        const r = await this.interact(a, action.target, action.action, Date.now(), { wait, timeoutMs });
        return outcome(r.status, r.message, null);
      }
      case 'move_to': {
        const target = this.agents.resolveTarget(a, action);
        const callSpots = action.elevator && !target.car ? this.agents.liftCallSpots() : undefined;
        const task = target.blocked ? a.settle('move_to', 'blocked', target.blocked) : a.moveTo(target.point, target.label, action.run, callSpots);
        return this.await(a, task, wait, timeoutMs, outcome, `Walking to ${target.label}.`);
      }
      case 'walk': {
        if (action.distance === undefined && action.seconds === undefined) throw new AgentError('no-amount', 'Give distance or seconds.', 422);
        const dir = action.direction ?? 'forward';
        const forward = dir === 'forward' ? 1 : dir === 'backward' ? -1 : 0;
        const right = dir === 'right' ? 1 : dir === 'left' ? -1 : 0;
        const p = a.walk({ forward, right, distance: action.distance, seconds: action.seconds, run: action.run });
        return this.await(a, p, wait, timeoutMs, outcome, `Walking ${dir}.`);
      }
      case 'turn': {
        const yaw = this.agents.turnYaw(a, action);
        return this.await(a, a.turnTo(yaw), true, timeoutMs, outcome, 'Turning.');
      }
      case 'recall_drone': {
        const now = Date.now();
        const r = this.world.recallDrone(a.player, now);
        if (!r.ok) throw new AgentError(r.code, r.message, 409);
        if (r.status === 'here') return { ...outcome('here', 'The drone is on the pad.', null), eta: null };
        const left = `it should land in about ${Math.max(0, Math.round((r.eta - now) / 1000))} s if nobody stands on the landing circle`;
        const message = r.status === 'coming' ? `The drone is on its way to the pad: ${left}.` : `The drone was already on its way to the pad: ${left}.`;
        return { ...outcome(r.status, message, null), eta: iso(r.eta) };
      }
    }
  }

  private async await(
    a: Agent,
    p: Promise<TaskResult>,
    wait: boolean,
    timeoutMs: number,
    outcome: (s: string, m: string, r: TaskResult | null) => ActionOutcome,
    startedMessage: string,
  ): Promise<ActionOutcome> {
    if (!wait) {
      // An immediate result (e.g. unreachable) is still reported straight away.
      const quick = await Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), 0))]);
      return quick ? outcome(quick.status, quick.message, quick) : outcome('moving', startedMessage, null);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((r) => {
      timer = setTimeout(() => r(null), timeoutMs);
    });
    const r = await Promise.race([p, timeout]);
    if (timer !== undefined) clearTimeout(timer);
    a.touch();
    if (!r) return outcome('moving', `${startedMessage} Still on the way after ${Math.round(timeoutMs / 1000)} s; it keeps going.`, null);
    return outcome(r.status, r.message, r);
  }

  /** Operates `target` the way `action` says, or the way E would. */
  private async interact(a: Agent, target: string, action: InteractAction | undefined, now: number, waiting: Waiting): Promise<Outcome> {
    const thing = this.things.get(target);
    if (!thing) {
      const known = [...this.things.keys()].join(', ');
      throw new AgentError('not-interactive', `"${target}" is not something you can operate. Things you can: ${known}.`, 422);
    }
    const valid = thing.actions(a, now);
    const act = action ?? valid[0];
    if (!valid.includes(act)) {
      throw new AgentError('not-accepted', `${thing.name} does not take "${act}" now. It takes: ${valid.join(', ')}.`, 422);
    }
    return thing.perform(a, act, now, waiting);
  }
}
