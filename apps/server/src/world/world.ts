import {
  AutoDoors,
  CLOSE,
  type ChatEntry,
  type ClientMessage,
  type ClockConfig,
  DEFAULT_EPOCH,
  DIMS,
  DroneCrew,
  type DronePose,
  type DronePoseMsg,
  type DroneRecall,
  type DroneScheduleOptions,
  DroneScheduler,
  type DroneState,
  ElevatorController,
  type ElevatorState,
  type Layout,
  NET,
  PROTOCOL_VERSION,
  type PlayerInfo,
  type Rapier,
  type PlayerPose,
  type ServerMessage,
  type StaticWorld,
  type Vec3,
  WeatherControl,
  type WeatherMode,
  WeatherModel,
  type WeatherState,
  adjustClock,
  altitudeOf,
  atPad,
  buildStaticWorld,
  clipName,
  cloudsAfter,
  displayKey,
  droneClearPath,
  dronePose,
  elevatorPanels,
  elevatorPose,
  gameTime,
  gateOpen,
  getLayout,
  inCar,
  inDoorway,
  padOccupied,
  seatedFeet,
  skidsSupported,
} from '@oilrig/shared';
import { MessageBudget } from './budget.ts';
import { Emitter } from './emitter.ts';
import type { WorldStore } from './store.ts';
import { MovementValidator, type Track } from './validation.ts';

export interface Connection {
  send(m: ServerMessage): void;
  /** False if the socket closed or skipped this message under backpressure. */
  sendRaw(json: string, droppable?: boolean): boolean;
  close(code?: number, reason?: string): void;
}

/** A signed-in person, as their session cookie says. */
export interface Identity {
  userId: string;
  name: string;
}

interface Player {
  info: PlayerInfo;
  conn: Connection | null;
  /** Server-simulated AI avatar (always present until it leaves). */
  agent: boolean;
  lastWirePose?: PlayerPose;
  pose: { p: Vec3; /** Server receive time, ms. */ t: number; yaw: number; pitch: number; speed: number; grounded: boolean };
  /** Movement bookkeeping for the validator. It belongs to `pose.p`: once the server puts the
   * person somewhere else, the next pose starts a new one from there. */
  track: Track | null;
  lastSeen: number;
  chatTimes: number[];
  poseTimes: number[];
  /** How many of each kind of message this person may still send. */
  budget: MessageBudget;
}

export interface WorldEvents {
  join: [PlayerInfo];
  leave: [PlayerInfo];
  chat: [ChatEntry];
  door: [{ id: string; open: boolean; by: string }];
  weather: [WeatherState];
  drone: [DroneState];
  elevator: [ElevatorState];
  displaced: [Player];
  /** The car's floor moved from one height to another (riders go with it). Not logged. */
  car: [{ from: number; to: number }];
}

/** What a person or an agent was refused, and why, in words for them. */
type Refusal<C extends string> = { ok: false; code: C; message: string };

export type DoorResult = { ok: true; changed: boolean } | Refusal<'unknown-door' | 'too-far' | 'held-open'>;
export type ChatResult = { ok: true; entry: ChatEntry } | Refusal<'rate-limited' | 'empty' | 'unknown-recipient'>;
export type BoardResult = { ok: true; seat: number } | Refusal<'not-here' | 'airborne' | 'too-far' | 'full'>;
export type UnboardResult = { ok: true; position: Vec3 } | Refusal<'not-aboard' | 'airborne'>;
export type ElevatorResult = { ok: true; stop: number } | Refusal<'too-far' | 'not-in-car' | 'moving'>;
export type RecallResult = Extract<DroneRecall, { ok: true }> | Refusal<'piloted' | 'occupied'>;

export interface WorldOptions {
  rapier: Rapier;
  clock: ClockConfig;
  weatherSeed: number;
  store: WorldStore;
  drone?: Partial<DroneScheduleOptions>;
}

// The drone lives here: it starts parked on the pad, stays a good while, and flies off on
// a short trip now and then.
const DRONE_DEFAULTS: DroneScheduleOptions = { intervalMs: 3 * 60_000, stayMs: 12 * 60_000, firstArrivalMs: 60_000, seed: 7, startLanded: true };

/** The pilot's stream may run this much over the drone's top speed (clock drift, late poses)… */
const DRONE_SPEED_SLACK = 1.2;
/** …and cover this many metres at once, for poses that arrive in a burst after a stall. */
const DRONE_REACH_CAP = DIMS.DRONE.maxSpeed * 0.5;

export function colorFor(name: string) {
  let h = 2166136261;
  for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const hue = (h >>> 0) % 360;
  // HSL(hue, 62%, 55%) to hex
  const s = 0.62;
  const l = 0.55;
  const k = (n: number) => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

const sanitize = (text: string) => text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

/** The name an agent asked to be called `name` is shown under. */
export const agentName = (name: string) => clipName(sanitize(name)) || 'Agent';

/** Who may see a chat line: the two a private line is between, or everyone (undefined). */
export function chatAudience(e: ChatEntry): readonly string[] | undefined {
  return e.to ? [e.from, e.to.id] : undefined;
}

/** Whether any of `viewers` (player ids) is in `audience` (undefined: everyone is). */
export function inAudience(audience: readonly string[] | undefined, viewers: readonly string[]) {
  return !audience || audience.some((id) => viewers.includes(id));
}

/** `v` to the nearest 1/`per`. */
const rounded = (v: number, per: number) => Math.round(v * per) / per;

function samePose(a: PlayerPose, b: PlayerPose) {
  return a.yaw === b.yaw && a.pitch === b.pitch && a.speed === b.speed && a.grounded === b.grounded
    && a.p[0] === b.p[0] && a.p[1] === b.p[1] && a.p[2] === b.p[2];
}

const INITIAL_CLOUDS = { x: 0, z: 0, time: 0 };

/** Authoritative shared world: players, the automatic doors, chat, clock and weather. */
export class World extends Emitter<WorldEvents> {
  readonly layout: Layout;
  readonly sw: StaticWorld;
  clock: ClockConfig;
  /** Called right before each snapshot goes out: what the server simulates (the agents) advances then. */
  beforeSnapshot: (() => void) | null = null;
  private readonly weather: WeatherControl;
  private readonly validator: MovementValidator;
  private readonly players = new Map<string, Player>();
  private readonly sparseClients = new WeakMap<Connection, { needsBaseline: boolean }>();
  private readonly doors = new Map<string, boolean>();
  private readonly autoDoors: AutoDoors;
  private readonly opts: WorldOptions;
  private timers: Array<ReturnType<typeof setInterval>> = [];
  /** The configured clock, which a saved clock only replaces if it was set from the same one. */
  private readonly clockBase: string;
  private lastWeather: WeatherState;
  private clouds = INITIAL_CLOUDS;
  private lastCloudTickMs = 0;
  readonly drone: DroneScheduler;
  readonly crew = new DroneCrew();
  /** The pilot's latest drone pose (server receive time), while someone flies it. */
  private droneLive: (DronePoseMsg & { t: number; reach: number }) | null = null;
  readonly elevator: ElevatorController;

  private constructor(sw: StaticWorld, opts: WorldOptions) {
    super();
    this.opts = opts;
    this.layout = getLayout();
    this.sw = sw;
    this.clockBase = JSON.stringify(opts.clock);
    const saved = opts.store.savedClock();
    this.clock = saved && saved.base === this.clockBase ? saved.clock : opts.clock;
    this.weather = new WeatherControl(new WeatherModel(opts.weatherSeed, DEFAULT_EPOCH));
    const mode = opts.store.savedWeatherMode();
    if (mode) this.weather.restore(mode);
    this.validator = new MovementValidator(sw);
    for (const d of this.layout.doors) this.doors.set(d.id, false);
    this.autoDoors = new AutoDoors(this.layout.doors);
    this.lastWeather = this.currentWeather();
    this.drone = new DroneScheduler({ ...DRONE_DEFAULTS, ...opts.drone }, Date.now(), {
      padOccupied: () => padOccupied(this.online().filter((p) => this.crew.seatOf(p.info.id) === null).map((p) => p.pose.p)),
      windDirection: () => this.lastWeather.windDirection,
      aboard: () => this.crew.count > 0,
      clearPath: (a, b) => droneClearPath(this.sw, a, b),
      onChange: (next, prev) => this.onDroneChange(next, prev),
    });
    if (this.drone.state.phase === 'landed') this.sw.setDrone({ position: this.drone.state.from, yaw: this.drone.state.padYaw });
    this.elevator = new ElevatorController(Date.now(), {
      doorwayOccupied: (stop) => this.online().some((p) => inDoorway(stop, p.pose.p)),
      onChange: (s) => {
        this.broadcast({ type: 'elevator', state: s });
        this.emit('elevator', s);
      },
    });
    this.syncElevator(Date.now());
  }

  /** `opts.rapier` must already be initialised. */
  static create(opts: WorldOptions) {
    return new World(buildStaticWorld(opts.rapier, getLayout(), {}), opts);
  }

  currentWeather(now = Date.now()): WeatherState {
    return this.weather.sample(gameTime(this.clock, now), now);
  }

  get weatherMode(): WeatherMode {
    return this.weather.mode;
  }

  /** A join between broadcasts samples the layer without changing the next tick for anyone else. */
  private cloudsAt(now: number, weather: WeatherState) {
    // The first welcome can precede start() when an idle world wakes up.
    if (!this.running) return INITIAL_CLOUDS;
    return cloudsAfter(this.clouds, weather, Math.max(0, now - this.lastCloudTickMs) / 1000);
  }

  /** Runs the clocks: snapshots, weather, the drone, the elevator and the doors. Safe to call twice. */
  start() {
    if (this.timers.length) return;
    // The drone and the elevator have been idle; their schedules pick up from now.
    const now = Date.now();
    this.clouds = INITIAL_CLOUDS;
    this.lastCloudTickMs = now;
    // Nor did anyone's place expire while the clocks were stopped.
    this.expirePlayers(now);
    this.drone.update(now);
    this.updateElevator(now);
    this.updateDoors(now);
    this.timers.push(
      setInterval(() => {
        this.beforeSnapshot?.();
        this.broadcastSnapshot();
      }, 1000 / NET.snapshotHz),
    );
    this.timers.push(
      setInterval(() => {
        const t = Date.now();
        const w = this.currentWeather(t);
        this.clouds = this.cloudsAt(t, w);
        this.lastCloudTickMs = t;
        if (w.kind !== this.lastWeather.kind) this.emit('weather', w);
        this.lastWeather = w;
        this.broadcast({ type: 'env', t, weather: w, clouds: this.clouds }, undefined, true);
      }, 1000 / NET.envHz),
    );
    this.timers.push(setInterval(() => this.expirePlayers(), 30_000));
    this.timers.push(
      setInterval(() => {
        const now = Date.now();
        this.drone.update(now);
        this.updateElevator(now);
        this.updateDoors(now);
      }, 100),
    );
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  get running() {
    return this.timers.length > 0;
  }

  get playerCount() {
    return this.online().length;
  }

  /** Everyone currently aboard: connected people and AI agents. */
  online(): Player[] {
    return [...this.players.values()].filter((p) => p.conn || p.agent);
  }

  get humanCount() {
    return [...this.players.values()].filter((p) => p.conn).length;
  }

  get agentCount() {
    return [...this.players.values()].filter((p) => p.agent).length;
  }

  player(id: string) {
    return this.players.get(id);
  }

  /** Whether someone aboard, person or agent, other than `exceptId` goes by `name` (compared as display names are). */
  nameAboard(name: string, exceptId?: string): boolean {
    const key = displayKey(name);
    return this.online().some((p) => p.info.id !== exceptId && displayKey(p.info.name) === key);
  }

  private broadcast(m: ServerMessage, except?: Player, droppable = false) {
    const json = JSON.stringify(m);
    for (const p of this.online()) if (p !== except) p.conn?.sendRaw(json, droppable);
  }

  private broadcastSnapshot() {
    const list = this.online();
    if (!list.some((p) => p.conn)) return;
    // Rounded for the wire only (a millimetre, a thousandth of a radian, a centimetre a second):
    // a pose at full precision is nearly twice the bytes, 20 times a second for everyone aboard.
    const changed: PlayerPose[] = [];
    const players: PlayerPose[] = list.map((p) => {
      const wire: PlayerPose = {
        id: p.info.id,
        p: [rounded(p.pose.p[0], 1000), rounded(p.pose.p[1], 1000), rounded(p.pose.p[2], 1000)],
        yaw: rounded(p.pose.yaw, 1000),
        pitch: rounded(p.pose.pitch, 1000),
        speed: rounded(p.pose.speed, 100),
        grounded: p.pose.grounded,
      };
      const last = p.lastWirePose;
      if (!last || !samePose(last, wire)) changed.push(wire);
      p.lastWirePose = wire;
      return wire;
    });
    const live = this.drone.state.phase === 'piloted' ? this.droneLive : null;
    const drone = live ? {
      p: live.p, v: live.v, yaw: live.yaw, pitch: live.pitch, roll: live.roll, rotor: live.rotor,
      motorRpm: live.motorRpm, skidCompression: live.skidCompression, grounded: live.grounded,
    } : undefined;
    const tick = { type: 'snapshot', t: Date.now(), ...(drone ? { drone } : {}) };
    let fullJson: string | undefined;
    let deltaJson: string | undefined;
    for (const { conn } of list) {
      if (!conn) continue;
      const client = this.sparseClients.get(conn);
      const json = !client || client.needsBaseline
        ? (fullJson ??= JSON.stringify({ ...tick, players }))
        : (deltaJson ??= JSON.stringify({ ...tick, players: changed }));
      const sent = conn.sendRaw(json, true);
      if (client) client.needsBaseline = !sent;
    }
  }

  /** People who left keep their place for a while, so a reconnect puts them back where they were. */
  private expirePlayers(now = Date.now()) {
    for (const p of this.players.values()) {
      if (!p.agent && !p.conn && now - p.lastSeen > NET.sessionTtlMs) this.players.delete(p.info.id);
    }
  }

  /** Handles one validated message from a connection. Returns the player once joined (`who`
   * is needed until then). */
  handle(conn: Connection, current: Player | null, m: ClientMessage, who?: Identity): Player | null {
    if (!current) {
      if (m.type !== 'hello' || !who) {
        conn.send({ type: 'error', code: 'not-joined', message: 'Send hello first.' });
        return null;
      }
      // Pages already open show this sentence as it is, with nothing around it.
      if (m.version !== PROTOCOL_VERSION || (m.aircraft !== undefined && m.aircraft !== DIMS.DRONE.signature)) {
        conn.send({ type: 'error', code: 'outdated', message: 'This page is out of date. Reload it to come aboard.' });
        return null;
      }
      return this.join(conn, who, m.sparsePoses);
    }
    const now = Date.now();
    current.lastSeen = now;
    if (!current.budget.take(m.type, now)) {
      // Sent faster than anyone does by hand: dropped, so one person cannot flood the others.
      if (current.budget.shouldTell(m.type, now)) conn.send({ type: 'error', code: 'rate-limited', message: 'Slow down a little.' });
      return current;
    }
    switch (m.type) {
      case 'hello':
        conn.send({ type: 'error', code: 'already-joined', message: 'Already joined.' });
        return current;
      case 'ping':
        conn.send({ type: 'pong', t: m.t, serverTime: now });
        return current;
      case 'pose':
        this.onPose(current, m, now);
        return current;
      case 'chat':
        this.onChat(current, m.text, m.to, now);
        return current;
      case 'door':
        this.onDoor(current, m.id, m.open);
        return current;
      case 'respawn':
        if (this.crew.seatOf(current.info.id) === null) this.respawn(current, 'respawn');
        return current;
      case 'board': {
        const r = this.board(current, { pilot: true }, now);
        if (!r.ok) current.conn?.send({ type: 'error', code: 'cannot-board', message: r.message });
        return current;
      }
      case 'unboard': {
        const r = this.unboard(current, m.p as Vec3, now);
        if (!r.ok && r.code !== 'not-aboard') current.conn?.send({ type: 'error', code: 'cannot-unboard', message: r.message });
        return current;
      }
      case 'drone':
        this.onDronePose(current, m, now);
        return current;
      case 'elevator': {
        const r = this.callElevator(current, m.stop as 0 | 1, now);
        if (!r.ok) current.conn?.send({ type: 'error', code: r.code, message: r.message });
        return current;
      }
      case 'setenv':
        this.setEnv(current, m, now);
        return current;
    }
  }

  /** Brings someone aboard, or back to where they were. The newest connection wins: an older
   * one for the same person is told why and closed. */
  join(conn: Connection, who: Identity, sparsePoses = false): Player {
    const name = clipName(sanitize(who.name)) || 'Guest';
    const now = Date.now();
    let player = this.players.get(who.userId);
    const wasHere = !!player?.conn;
    if (player) {
      const old = player.conn;
      if (old && old !== conn) {
        old.send({ type: 'error', code: 'replaced', message: 'Signed in elsewhere.' });
        old.close(CLOSE.replaced, 'signed in elsewhere');
      }
      player.conn = conn;
      player.info.name = name;
      player.lastSeen = now;
      player.pose.t = now;
    } else {
      const spawn = this.layout.spawn;
      player = {
        info: { id: who.userId, name, color: colorFor(who.userId), kind: 'human' },
        conn,
        agent: false,
        pose: { p: spawn.position, t: now, yaw: spawn.yaw, pitch: 0, speed: 0, grounded: true },
        track: null,
        lastSeen: now,
        chatTimes: [],
        poseTimes: [],
        budget: new MessageBudget(),
      };
      this.players.set(player.info.id, player);
    }
    // Existing observers need the pose again even if a reconnect happened between ticks.
    player.lastWirePose = undefined;
    if (sparsePoses) this.sparseClients.set(conn, { needsBaseline: true });
    const weather = this.currentWeather(now);
    conn.send({
      type: 'welcome',
      you: player.info,
      pose: { p: player.pose.p, yaw: player.pose.yaw },
      serverTime: now,
      clock: this.clock,
      weather,
      clouds: this.cloudsAt(now, weather),
      players: this.online().map((p) => p.info),
      doors: Object.fromEntries(this.doors),
      chat: this.chatFor([player.info.id]),
      drone: this.drone.state,
      crew: [...this.crew.seats],
      elevator: this.elevator.state,
      weatherMode: this.weather.mode,
    });
    if (!wasHere) {
      this.broadcast({ type: 'join', player: player.info }, player);
      this.emit('join', player.info);
    }
    return player;
  }

  /** A connection closed. Only the player's current connection counts: one it replaced does not. */
  disconnect(player: Player, conn: Connection) {
    if (!player.conn || player.conn !== conn) return;
    if (this.crew.seatOf(player.info.id) !== null) {
      // Whoever drops out of the drone comes back on the terrace.
      this.leaveDrone(player, Date.now());
      player.pose = { ...player.pose, p: this.layout.spawn.position, t: Date.now() };
    }
    player.conn = null;
    player.lastSeen = Date.now();
    this.broadcast({ type: 'leave', id: player.info.id });
    this.emit('leave', player.info);
  }

  private onPose(p: Player, m: Extract<ClientMessage, { type: 'pose' }>, now: number) {
    // Rate limit: drop poses beyond ~2x the expected rate.
    p.poseTimes = p.poseTimes.filter((t) => now - t < 1000);
    if (p.poseTimes.length >= NET.poseHz * 2) return;
    p.poseTimes.push(now);
    const seat = this.crew.seatOf(p.info.id);
    if (seat !== null) {
      // Seated: the body goes where the drone goes; the server places it in its seat.
      p.pose = { p: this.seatedFeet(seat, now), t: now, yaw: m.yaw, pitch: Math.max(-1.6, Math.min(1.6, m.pitch)), speed: 0, grounded: true };
      return;
    }
    // A track only continues from the position it accepted: after a respawn, a seat in the
    // drone or any other move by the server, movement is judged afresh from where they stand.
    if (p.track?.p !== p.pose.p) p.track = this.validator.start(p.pose.p, now);
    const verdict = this.validator.check(p.track, m.p as Vec3, now);
    if (!verdict.ok) {
      // In mid-air with nothing to explain it: back to the last ground, not to the air.
      if (verdict.reason === 'unsupported') p.pose = { ...p.pose, p: verdict.to, speed: 0, grounded: true };
      p.pose.t = now;
      p.conn?.send({ type: 'correct', seq: m.seq, p: p.pose.p, reason: verdict.reason });
      return;
    }
    p.pose = {
      p: p.track.p,
      t: now,
      yaw: m.yaw,
      pitch: Math.max(-1.6, Math.min(1.6, m.pitch)),
      speed: Math.min(Math.hypot(m.v[0], m.v[2]), 20),
      grounded: m.grounded,
    };
    // A door opens the moment someone walks into its sensor, not at the next tick: at a run the
    // doorway is less than half a second away, and the next pose may already be through it.
    if (this.autoDoors.wanted(p.pose.p, (id) => this.doors.get(id) === true)) this.updateDoors(now);
    if (m.p[1] < -2) this.respawn(p, 'fell');
  }

  private respawn(p: Player, reason: string) {
    const r = this.layout.respawn;
    p.pose = { ...p.pose, p: r.position, t: Date.now(), yaw: r.yaw, speed: 0 };
    p.conn?.send({ type: 'correct', seq: -1, p: r.position, reason });
  }

  private onChat(p: Player, raw: string, to: string | undefined, now: number) {
    const r = this.say(p, raw, to, now);
    if (!r.ok && r.code !== 'empty') p.conn?.send({ type: 'error', code: r.code, message: r.message });
  }

  /**
   * Posts a chat line from a player or agent: for everyone, or, given `to` (a player id), a
   * private line that only that one person or agent aboard and the sender see.
   */
  say(p: Player, raw: string, to?: string, now = Date.now()): ChatResult {
    p.chatTimes = p.chatTimes.filter((t) => now - t < 10_000);
    if (p.chatTimes.length >= 5) return { ok: false, code: 'rate-limited', message: 'Too many messages. Wait a moment.' };
    const text = sanitize(raw).slice(0, NET.chatMaxLength);
    if (!text) return { ok: false, code: 'empty', message: 'Nothing to say.' };
    const target = to === undefined ? null : this.online().find((q) => q.info.id === to && q !== p);
    if (target === undefined) {
      return { ok: false, code: 'unknown-recipient', message: to === p.info.id ? 'You cannot send a private message to yourself.' : 'They are not aboard.' };
    }
    p.chatTimes.push(now);
    const entry: ChatEntry = { id: crypto.randomUUID(), from: p.info.id, name: p.info.name, text, t: now };
    if (target) entry.to = { id: target.info.id, name: target.info.name };
    // An agent's private lines wait in the store until it reads them, also across its leaving
    // and a restart; people get theirs on the socket and in the history when they come back.
    this.opts.store.addChat(entry, target?.agent ?? false);
    const json = JSON.stringify({ type: 'chat', entry } satisfies ServerMessage);
    const audience = chatAudience(entry);
    for (const q of this.online()) if (inAudience(audience, [q.info.id])) q.conn?.sendRaw(json);
    this.emit('chat', entry);
    return { ok: true, entry };
  }

  /** The recent chat that any of `viewers` (player ids) may see: every line for everyone, and the private lines they sent or got. */
  chatFor(viewers: readonly string[]): ChatEntry[] {
    return this.opts.store.recentChat(NET.chatHistory, viewers);
  }

  /** The private lines to `id` still unread: an agent's, kept while it is away. */
  unreadChat(id: string) {
    return this.opts.store.unreadChat(id);
  }

  /** Everyone the kept chat was said by or to, under each name they had then. */
  chatParties() {
    return this.opts.store.chatParties();
  }

  /** The chat kept under the id an agent used to have becomes its own. */
  moveChat(from: string, to: string) {
    this.opts.store.moveChat(from, to);
  }

  /** An agent's read_messages handed these private lines over. */
  markChatRead(ids: readonly string[]) {
    if (ids.length) this.opts.store.markChatRead(ids);
  }

  private onDoor(p: Player, id: string, open: boolean) {
    const r = this.setDoor(p, id, open);
    if (!r.ok && r.code !== 'unknown-door') p.conn?.send({ type: 'error', code: r.code, message: r.message });
  }

  /** Where everyone on foot stands: the people and agents the doors' sensors can see. */
  private onFoot() {
    return this.online().filter((p) => this.crew.seatOf(p.info.id) === null);
  }

  /**
   * Runs the doors' sensors: a door opens for whoever comes near it and closes once nobody has
   * been near for a moment. The world's timer calls it; so does whatever moves someone itself
   * (the agents), so that a door opens in step with them.
   */
  updateDoors(now = Date.now()) {
    const people = this.onFoot();
    const changes = this.autoDoors.update(
      now,
      people.map((p) => p.pose.p),
      (id) => this.doors.get(id) === true,
    );
    for (const c of changes) this.moveDoor(c.id, c.open, c.open ? people[c.by].info.id : '');
  }

  private moveDoor(id: string, open: boolean, by: string) {
    this.doors.set(id, open);
    this.sw.setDoorOpen(id, open);
    this.broadcast({ type: 'door', id, open, by });
    this.emit('door', { id, open, by });
  }

  /**
   * Opens or closes a door by hand, for someone within reach of it. The doors work by
   * themselves, so this only hurries one: opened, it closes again as after a passer-by, and it
   * will not close on anyone its sensor sees.
   */
  setDoor(p: Player, id: string, open: boolean, now = Date.now()): DoorResult {
    const def = this.layout.doors.find((d) => d.id === id);
    if (!def) return { ok: false, code: 'unknown-door', message: `No door called ${id}.` };
    const [x, y, z] = p.pose.p;
    const dist = Math.hypot(def.center[0] - x, def.center[1] - (y + 1), def.center[2] - z);
    if (dist > 4) return { ok: false, code: 'too-far', message: 'Too far from the door.' };
    if (open) this.autoDoors.touch(id, now);
    if (this.doors.get(id) === open) return { ok: true, changed: false };
    if (!open) {
      const seen = this.autoDoors.sees(
        def,
        this.onFoot().map((q) => q.pose.p),
      );
      if (seen >= 0) return { ok: false, code: 'held-open', message: 'The door stays open while someone is near it.' };
    }
    this.moveDoor(id, open, p.info.id);
    return { ok: true, changed: true };
  }

  doorStates(): Record<string, boolean> {
    return Object.fromEntries(this.doors);
  }

  // ---------- AI agents ----------

  /** Brings a server-simulated avatar aboard. Browsers see it as a normal avatar. An agent
   * that comes back under the same `id` finds its unread private lines again. */
  addAgent(name: string, position: Vec3, yaw: number, id = crypto.randomUUID().slice(0, 8)): Player {
    const clean = agentName(name);
    const now = Date.now();
    const player: Player = {
      info: { id, name: clean, color: colorFor(`agent:${clean}`), kind: 'agent' },
      conn: null,
      agent: true,
      pose: { p: position, t: now, yaw, pitch: 0, speed: 0, grounded: true },
      track: null,
      lastSeen: now,
      chatTimes: [],
      poseTimes: [],
      budget: new MessageBudget(),
    };
    this.players.set(player.info.id, player);
    this.broadcast({ type: 'join', player: player.info });
    this.emit('join', player.info);
    return player;
  }

  removeAgent(p: Player) {
    if (!p.agent || !this.players.has(p.info.id)) return;
    this.leaveDrone(p, Date.now());
    this.players.delete(p.info.id);
    this.broadcast({ type: 'leave', id: p.info.id });
    this.emit('leave', p.info);
  }

  /** Server-authoritative pose update for an agent (its motor already obeys the colliders). */
  setAgentPose(p: Player, pos: Vec3, yaw: number, pitch: number, speed: number, grounded: boolean) {
    p.pose = { p: pos, t: Date.now(), yaw, pitch, speed, grounded };
  }

  /** A place someone can be put: free of geometry, with ground under it. */
  standable(p: Vec3) {
    return this.validator.standable(p);
  }

  // ---------- drone ----------

  private droneMessage(): ServerMessage {
    return { type: 'drone', state: this.drone.state, crew: [...this.crew.seats] };
  }

  private onDroneChange(next: DroneState, prev: DroneState) {
    if (next.phase === 'landed') {
      if (prev.phase === 'descend' && atPad(next.from)) this.clearPadFootprint();
      this.sw.setDrone({ position: next.from, yaw: next.padYaw });
    } else if (prev.phase === 'landed') {
      this.sw.setDrone(null);
    }
    if (next.phase !== 'piloted') this.droneLive = null;
    this.broadcast(this.droneMessage());
    this.emit('drone', next);
  }

  /** The drone as everyone should see it now: the pilot's stream while flown, else the schedule. */
  dronePose(now = Date.now()): DronePose {
    const live = this.drone.state.phase === 'piloted' ? this.droneLive : null;
    if (live) return {
      visible: true, position: live.p as Vec3, velocity: live.v as Vec3, altitude: altitudeOf(live.p as Vec3),
      yaw: live.yaw, pitch: live.pitch, roll: live.roll, rotor: live.rotor,
      motorRpm: live.motorRpm, skidCompression: live.skidCompression,
    };
    return dronePose(this.drone.state, now);
  }

  /** Where someone sitting in `seat` has their feet: on the cabin floor below the cushion, wherever the drone is now. */
  seatedFeet(seat: number, now = Date.now()): Vec3 {
    return seatedFeet(this.dronePose(now), seat);
  }

  get droneGrounded() {
    const s = this.drone.state;
    if (s.phase === 'landed') return true;
    return s.phase === 'piloted' && (this.droneLive?.grounded ?? true);
  }

  /**
   * Takes a seat in the drone, for someone within reach of it while it stands somewhere. A
   * pilot takes the pilot's seat if it is free, and with it the controls; anyone else, or a
   * pilot who finds that seat taken, takes the passenger's if it is free.
   */
  board(p: Player, o: { pilot: boolean }, now = Date.now()): BoardResult {
    const s = this.drone.state;
    if (s.phase !== 'landed' && s.phase !== 'piloted') return { ok: false, code: 'not-here', message: 'The drone is not here.' };
    if (!this.droneGrounded) return { ok: false, code: 'airborne', message: 'The drone is in the air.' };
    const d = this.dronePose(now);
    const [x, y, z] = p.pose.p;
    if (Math.hypot(x - d.position[0], z - d.position[2]) > DIMS.DRONE.boardReach || Math.abs(y - d.position[1]) > 2.5) return { ok: false, code: 'too-far', message: 'Too far from the drone.' };
    const seat = this.crew.board(p.info.id, o);
    if (seat === null) return { ok: false, code: 'full', message: 'The drone is full.' };
    if (seat === 0 && s.phase === 'landed') {
      this.drone.takeControl(now);
      this.droneLive = { p: s.from, v: [0, 0, 0], yaw: s.padYaw, pitch: 0, roll: 0, rotor: DIMS.DRONE.model === 'manta' ? 0 : 0.4, grounded: true, t: now, reach: DRONE_REACH_CAP };
    }
    this.broadcast(this.droneMessage());
    return { ok: true, seat };
  }

  /**
   * Climbs out of the drone once it stands somewhere, at `at` if that is a spot beside it with
   * a floor under it. Anywhere else, or with no spot given, they come out on the terrace.
   */
  unboard(p: Player, at: Vec3 | null, now = Date.now()): UnboardResult {
    if (this.crew.seatOf(p.info.id) === null) return { ok: false, code: 'not-aboard', message: 'Not aboard the drone.' };
    if (!this.droneGrounded) return { ok: false, code: 'airborne', message: 'Land first.' };
    const d = this.dronePose(now);
    const near = at !== null && Math.hypot(at[0] - d.position[0], at[2] - d.position[2]) < DIMS.DRONE.boardReach + 2 && Math.abs(at[1] - d.position[1]) < 3;
    const spot = near && this.validator.standable(at) ? at : null;
    this.leaveDrone(p, now);
    const out = spot ?? this.layout.spawn.position;
    p.pose = { ...p.pose, p: out, t: now, speed: 0, grounded: true };
    if (!spot) p.conn?.send({ type: 'correct', seq: -1, p: out, reason: 'unboard' });
    return { ok: true, position: out };
  }

  /** Calls the drone home to the pad: what that does depends on where it is (DroneScheduler.recall). */
  recallDrone(_by: Player, now = Date.now()): RecallResult {
    const r = this.drone.recall(now);
    if (r.ok) return r;
    if (r.code === 'piloted') return { ...r, message: 'Someone is flying the drone.' };
    return { ...r, message: 'The drone is parked away from the pad with someone aboard; it stays there until they climb out.' };
  }

  /** Frees the seat; a pilot leaving parks the drone where it stands, or sends it home if airborne. */
  private leaveDrone(p: Player, now: number) {
    const seat = this.crew.leave(p.info.id);
    if (seat === null) return;
    if (seat === 0 && this.drone.state.phase === 'piloted') {
      const live = this.droneLive;
      const pose = this.dronePose(now);
      // Airborne, it flies itself back to the pad with any passengers still aboard.
      this.drone.release(now, pose.position, pose.yaw, live?.grounded ?? true, pose.velocity);
    }
    this.broadcast(this.droneMessage());
  }

  private onDronePose(p: Player, m: Extract<ClientMessage, { type: 'drone' }>, now: number) {
    if (this.crew.pilot !== p.info.id || this.drone.state.phase !== 'piloted') return;
    if (m.p[1] < -1 || m.p[1] > DIMS.DRONE.maxAltitude + 20) return;
    const prev = this.droneLive;
    let reach = DRONE_REACH_CAP;
    let at = m.p as Vec3;
    if (prev) {
      // A pilot cannot outfly the drone. The distance allowed fills with time, not with
      // messages. A pose beyond it (a speed hack, or poses that arrive late after a stall)
      // moves the drone as far towards it as the allowance goes: at more than top speed, so
      // an honest pilot's drone catches up with the stream instead of being left behind.
      const dt = Math.min(Math.max((now - prev.t) / 1000, 0), 1);
      reach = Math.min(DRONE_REACH_CAP, prev.reach + DIMS.DRONE.maxSpeed * DRONE_SPEED_SLACK * dt);
      const d = Math.hypot(m.p[0] - prev.p[0], m.p[1] - prev.p[1], m.p[2] - prev.p[2]);
      if (d > reach) {
        const k = reach / d;
        at = [prev.p[0] + (m.p[0] - prev.p[0]) * k, prev.p[1] + (m.p[1] - prev.p[1]) * k, prev.p[2] + (m.p[2] - prev.p[2]) * k];
        reach = 0;
      } else reach -= d;
    }
    // Short of where the pilot says it is, it is still on its way there: not landed. Nor is it
    // landed with no floor under its skids, whatever the pilot's browser says.
    this.droneLive = { ...m, p: at, grounded: m.grounded && at === m.p && skidsSupported(this.sw, at, m.yaw), t: now, reach };
    this.drone.track(at, m.yaw);
  }

  /** At touchdown, anyone who walked in under the descending drone is moved clear of its fans. */
  private clearPadFootprint() {
    const [px, py, pz] = DIMS.DRONE.pad;
    const r = DIMS.DRONE.clearRadius;
    for (const p of this.online()) {
      if (this.crew.seatOf(p.info.id) !== null) continue;
      const [x, y, z] = p.pose.p;
      const d = Math.hypot(x - px, z - pz);
      if (d >= r || y < py - 0.6 || y > py + 4) continue;
      const k = d > 0.1 ? 1 / d : 1;
      const out: Vec3 = [px + (d > 0.1 ? (x - px) * k : -1) * (r + 0.5), py, pz + (d > 0.1 ? (z - pz) * k : 0) * (r + 0.5)];
      p.pose = { ...p.pose, p: out, t: Date.now() };
      p.conn?.send({ type: 'correct', seq: -1, p: out, reason: 'drone' });
      this.emit('displaced', p);
    }
  }

  // ---------- elevator ----------

  /** Lets the car's controller act on the time, and moves the car's colliders to match. */
  updateElevator(now = Date.now()) {
    this.elevator.update(now);
    this.syncElevator(now);
  }

  /**
   * Server colliders follow the car; gates count as open a moment either side of the client's
   * view. Whoever stands in the car is told the floor moved before anything steps again.
   */
  private syncElevator(now: number) {
    const s = this.elevator.state;
    const pose = elevatorPose(s, now);
    const open = DIMS.ELEVATOR.stops.map((_, i) => [now - 300, now, now + 300].some((t) => gateOpen(elevatorPose(s, t), i)));
    const from = this.sw.elevatorCarY;
    this.sw.setElevator(pose.y, open);
    const to = this.sw.elevatorCarY;
    if (to !== from) this.emit('car', { from, to });
  }

  /** Within arm's reach of a call button (as the browser's E key allows, with some slack). */
  private nearPanel(p: Player, stop: number) {
    const q = elevatorPanels()[stop].position;
    return Math.hypot(q[0] - p.pose.p[0], q[1] - (p.pose.p[1] + 1.2), q[2] - p.pose.p[2]) < 4;
  }

  /** Presses a button for `stop` (0: the boat landing, 1: the main deck), from inside the car or within reach of a call button. */
  callElevator(p: Player, stop: 0 | 1, now = Date.now()): ElevatorResult {
    const pose = elevatorPose(this.elevator.state, now);
    const reach = inCar(pose.y, p.pose.p) || elevatorPanels().some((q) => this.nearPanel(p, q.stop));
    if (!reach) return { ok: false, code: 'too-far', message: 'Too far from the elevator buttons.' };
    this.elevator.call(stop, now);
    return { ok: true, stop };
  }

  /**
   * Presses one button, as an agent's interact does: a stop's call button from within reach of
   * it, or the button in the car, which sends a standing car to the other stop.
   */
  pressElevator(p: Player, button: 0 | 1 | 'car', now = Date.now()): ElevatorResult {
    const pose = elevatorPose(this.elevator.state, now);
    if (button === 'car') {
      if (!inCar(pose.y, p.pose.p)) return { ok: false, code: 'not-in-car', message: 'Not in the elevator car.' };
      if (pose.stop === null) return { ok: false, code: 'moving', message: 'The elevator is moving.' };
      return this.callElevator(p, pose.stop === 1 ? 0 : 1, now);
    }
    if (!this.nearPanel(p, button)) return { ok: false, code: 'too-far', message: 'Too far from that call button.' };
    this.elevator.call(button, now);
    return { ok: true, stop: button };
  }

  // ---------- environment ----------

  /** Someone changed the time of day, the speed of the day or the weather, for everyone. */
  private setEnv(p: Player, m: Extract<ClientMessage, { type: 'setenv' }>, now: number) {
    if (p.agent) return;
    this.changeEnvironment({ hour: m.hour, rate: m.rate, weather: m.weather as WeatherMode | undefined }, now, p.info.name);
  }

  /** Same as a player's controls, for tests and tools. */
  setEnvironment(o: { hour?: number; rate?: number; weather?: WeatherMode }, now = Date.now()) {
    this.changeEnvironment(o, now);
  }

  private changeEnvironment(o: { hour?: number; rate?: number; weather?: WeatherMode }, now: number, by?: string) {
    if (o.hour !== undefined || o.rate !== undefined) {
      this.clock = adjustClock(this.clock, now, { hour: o.hour, rate: o.rate });
      this.opts.store.saveClock(this.clock, this.clockBase);
    }
    if (o.weather) {
      this.weather.set(o.weather, gameTime(this.clock, now), now);
      this.opts.store.saveWeatherMode(o.weather);
    }
    this.broadcast({ type: 'envctl', clock: this.clock, weatherMode: this.weather.mode, ...(by ? { by } : {}) });
  }

  // ---------- accounts ----------

  /** Someone changed their display name: everyone aboard sees it at once. */
  rename(userId: string, name: string) {
    const p = this.players.get(userId);
    if (!p || p.agent) return;
    p.info.name = clipName(sanitize(name)) || p.info.name;
    if (p.conn) this.broadcast({ type: 'player', player: p.info });
  }

  doorState(id: string) {
    return this.doors.get(id);
  }
}

export type { Player };
