import { type World, chatAudience, inAudience } from '../world/world.ts';

// Numbered log of world events for the SSE stream and the agents' wait_for_events. Clients
// that reconnect with Last-Event-ID get what they missed from a short ring buffer.
//
// Ids only ever grow, also across a restart of the world (which empties the buffer and would
// otherwise start counting at 1 again): each id is the time of the event in ms, or one more
// than the last id when two events share a millisecond. A client that reconnects with an id
// from before the restart is therefore sent everything logged since, not nothing.

export const WORLD_EVENT_TYPES = ['join', 'leave', 'chat', 'door', 'weather', 'drone', 'elevator'] as const;
export type WorldEventType = (typeof WORLD_EVENT_TYPES)[number];

export interface LoggedEvent {
  id: number;
  type: WorldEventType;
  t: number;
  data: unknown;
  /** The player ids that may see it (a private chat line's two), or everyone if absent. */
  audience?: readonly string[];
}

/** Whether an event may be shown to whoever drives `viewers` (player ids): the one rule for the stream and for wait_for_events. */
export function visibleTo(e: LoggedEvent, viewers: readonly string[]) {
  return inAudience(e.audience, viewers);
}

const KEEP = 500;

export class EventLog {
  private seq = 0;
  private readonly ring: LoggedEvent[] = [];
  private readonly subs = new Map<(e: LoggedEvent) => void, (() => void) | undefined>();
  /** Calls waiting for an event (`wait`), told of each one and of the end (null). Unlike
   * streams, they do not keep the world running. */
  private readonly waiters = new Set<(e: LoggedEvent | null) => void>();
  /** Called when a stream opens or closes (open streams keep the world running). */
  onSubscribersChange: ((count: number) => void) | null = null;
  /** Whether a new stream may open now (the runtime says no once nobody has been aboard for a long while). */
  accepting: () => boolean = () => true;

  constructor(world: World) {
    world.on('join', (p) => this.push('join', p));
    world.on('leave', (p) => this.push('leave', p));
    world.on('chat', (e) => this.push('chat', e, chatAudience(e)));
    world.on('door', (d) => this.push('door', d));
    world.on('weather', (w) => this.push('weather', w));
    world.on('drone', (s) => this.push('drone', { phase: s.phase, since: s.t0, until: Number.isFinite(s.until) ? s.until : null, bearing: Math.round(s.bearing) }));
    world.on('elevator', (s) => this.push('elevator', { from: s.from, to: s.to, since: s.t0 }));
  }

  private push(type: WorldEventType, data: unknown, audience?: readonly string[]) {
    const t = Date.now();
    this.seq = Math.max(this.seq + 1, t);
    const e: LoggedEvent = { id: this.seq, type, t, data };
    if (audience) e.audience = audience;
    this.ring.push(e);
    if (this.ring.length > KEEP) this.ring.shift();
    for (const s of [...this.subs.keys()]) s(e);
    for (const w of [...this.waiters]) w(e);
  }

  /** The id of the latest event logged. */
  get lastId() {
    return this.seq;
  }

  /** Events after `lastId` still in the buffer. */
  since(lastId: number): LoggedEvent[] {
    return this.ring.filter((e) => e.id > lastId);
  }

  /**
   * Events after `lastId` that `accept` takes: at once if any are in the buffer, else as soon as
   * an event `wake` takes is logged (by default, one `accept` takes; `wake` may end the wait on
   * an event it does not return, so the answer can be empty). None if `timeoutMs` passes first,
   * `signal` aborts or the log ends.
   */
  wait(lastId: number, accept: (e: LoggedEvent) => boolean, timeoutMs: number, signal?: AbortSignal, wake = accept): Promise<LoggedEvent[]> {
    const ready = this.since(lastId).filter(accept);
    if (ready.length || signal?.aborted) return Promise.resolve(ready);
    return new Promise((resolve) => {
      const finish = (events: LoggedEvent[]) => {
        clearTimeout(timer);
        this.waiters.delete(waiter);
        signal?.removeEventListener('abort', none);
        resolve(events);
      };
      const none = () => finish([]);
      const waiter = (e: LoggedEvent | null) => {
        if (!e) none();
        else if (wake(e)) finish(this.since(lastId).filter(accept));
      };
      const timer = setTimeout(none, timeoutMs);
      this.waiters.add(waiter);
      signal?.addEventListener('abort', none);
    });
  }

  /** `onEnd` is called if the server ends the stream (see `end`). */
  subscribe(fn: (e: LoggedEvent) => void, onEnd?: () => void) {
    this.subs.set(fn, onEnd);
    this.onSubscribersChange?.(this.subs.size);
    return () => {
      if (this.subs.delete(fn)) this.onSubscribersChange?.(this.subs.size);
    };
  }

  /** Ends every open stream and wait: the world is stopping because nobody needs it any more. */
  end() {
    const enders = [...this.subs.values()];
    this.subs.clear();
    for (const onEnd of enders) onEnd?.();
    if (enders.length) this.onSubscribersChange?.(0);
    for (const w of [...this.waiters]) w(null);
  }

  get subscribers() {
    return this.subs.size;
  }
}
