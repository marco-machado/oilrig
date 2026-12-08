import type { ChatEntry, ClockConfig, WeatherMode } from '@oilrig/shared';
import { chatAudience, inAudience } from './world.ts';

/** What the world keeps between restarts: the chat log, and what people changed. */
export interface WorldStore {
  /** `unread`: a private line to an agent, kept until its read_messages hands it over (or for 30 days). */
  addChat(e: ChatEntry, unread: boolean): void;
  /** The latest `limit` lines that any of `viewers` (player ids) may see, oldest first: every
   * line for everyone, and the private lines they sent or got. */
  recentChat(limit: number, viewers: readonly string[]): ChatEntry[];
  /** The private lines to `playerId` that are still unread, oldest first. */
  unreadChat(playerId: string): ChatEntry[];
  markChatRead(ids: readonly string[]): void;
  /** Who the kept lines were said by or to: each id with each name it had then, once. */
  chatParties(): Array<{ id: string; name: string }>;
  /** Every line said by or to the player `from` becomes one by or to `to`. */
  moveChat(from: string, to: string): void;
  /** A clock someone set, saved together with the configured clock it was set from. */
  savedClock(): { clock: ClockConfig; base: string } | null;
  saveClock(clock: ClockConfig, base: string): void;
  savedWeatherMode(): WeatherMode | null;
  saveWeatherMode(mode: WeatherMode): void;
  /** When a person was last aboard or an agent last out, as of the last time the world stopped. */
  lastPresence(): number | null;
  saveLastPresence(t: number): void;
}

/** In-memory store, for tests. */
export class MemoryWorldStore implements WorldStore {
  private readonly chat: Array<{ entry: ChatEntry; unread: boolean }> = [];
  private clock: { clock: ClockConfig; base: string } | null = null;
  private weather: WeatherMode | null = null;
  private presence: number | null = null;

  addChat(entry: ChatEntry, unread: boolean) {
    this.chat.push({ entry, unread });
  }

  recentChat(limit: number, viewers: readonly string[]) {
    return this.chat.map((c) => c.entry).filter((e) => inAudience(chatAudience(e), viewers)).slice(-limit);
  }

  unreadChat(playerId: string) {
    return this.chat.filter((c) => c.unread && c.entry.to?.id === playerId).map((c) => c.entry);
  }

  markChatRead(ids: readonly string[]) {
    for (const c of this.chat) if (ids.includes(c.entry.id)) c.unread = false;
  }

  chatParties() {
    const seen = new Map<string, { id: string; name: string }>();
    for (const { entry } of this.chat) {
      for (const p of [{ id: entry.from, name: entry.name }, ...(entry.to ? [entry.to] : [])]) seen.set(`${p.id}\n${p.name}`, p);
    }
    return [...seen.values()];
  }

  moveChat(from: string, to: string) {
    for (const c of this.chat) {
      if (c.entry.from === from) c.entry = { ...c.entry, from: to };
      if (c.entry.to?.id === from) c.entry = { ...c.entry, to: { ...c.entry.to, id: to } };
    }
  }

  savedClock() {
    return this.clock;
  }

  saveClock(clock: ClockConfig, base: string) {
    this.clock = { clock, base };
  }

  savedWeatherMode() {
    return this.weather;
  }

  saveWeatherMode(mode: WeatherMode) {
    this.weather = mode;
  }

  lastPresence() {
    return this.presence;
  }

  saveLastPresence(t: number) {
    this.presence = t;
  }
}
