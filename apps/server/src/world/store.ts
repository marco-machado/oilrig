import type { ChatEntry, ClockConfig, WeatherMode } from '@oilrig/shared';

/** What the world keeps between restarts: the chat log, and what people changed. */
export interface WorldStore {
  /** `unread`: a private line to an agent, kept until its read_messages hands it over. */
  addChat(e: ChatEntry, unread: boolean): void;
  recentChat(limit: number): ChatEntry[];
  /** The private lines to `playerId` that are still unread, oldest first. */
  unreadChat(playerId: string): ChatEntry[];
  markChatRead(ids: readonly string[]): void;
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

  recentChat(limit: number) {
    return this.chat.slice(-limit).map((c) => c.entry);
  }

  unreadChat(playerId: string) {
    return this.chat.filter((c) => c.unread && c.entry.to?.id === playerId).map((c) => c.entry);
  }

  markChatRead(ids: readonly string[]) {
    for (const c of this.chat) if (ids.includes(c.entry.id)) c.unread = false;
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
