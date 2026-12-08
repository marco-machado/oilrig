import type { ChatEntry, ClockConfig, WeatherMode } from '@oilrig/shared';
import type { ApiKeyRow, KeyStore } from '../api/keys.ts';
import type { WorldStore } from '../world/store.ts';
import type { Database } from './database.ts';

/** How many lines for everyone are kept (the world replays the last 50 each viewer may see), and
 * as many private lines besides, not counting the unread ones. */
const CHAT_KEEP = 1000;
/** How long an unread private line is kept beyond that: an agent whose key was revoked never comes back for it. */
const UNREAD_KEEP_MS = 30 * 24 * 3600_000;

/** Columns the chat table gained after it was first made: an older database gets them when it is opened. */
const CHAT_ADDED = {
  /** Who a private line is for; null for everyone. */
  to_id: 'TEXT',
  to_name: 'TEXT',
  /** 1: a private line to an agent that its read_messages has not handed over yet. */
  unread: 'INTEGER NOT NULL DEFAULT 0',
};

const CHAT_SELECT = 'SELECT id, player_id AS "from", name, text, t, to_id AS toId, to_name AS toName FROM chat';
type ChatRow = Omit<ChatEntry, 'to'> & { toId: string | null; toName: string | null };
const chatEntry = (r: ChatRow): ChatEntry => ({
  id: r.id,
  from: r.from,
  name: r.name,
  text: r.text,
  t: r.t,
  ...(r.toId === null ? {} : { to: { id: r.toId, name: r.toName ?? '' } }),
});

const KEY_COLUMNS =
  'id, owner_id AS ownerId, name, prefix, rate_per_minute AS ratePerMinute, created, last_used AS lastUsed, revoked';

/** The world's tables: chat, saved environment and API keys. */
export class SqlWorldStore implements WorldStore, KeyStore {
  private readonly db: Database;
  private chatWrites = 0;

  constructor(db: Database) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS chat (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        name TEXT NOT NULL,
        text TEXT NOT NULL,
        t REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS env (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        hash TEXT NOT NULL UNIQUE,
        prefix TEXT NOT NULL,
        rate_per_minute INTEGER NOT NULL,
        created REAL NOT NULL,
        last_used REAL,
        revoked REAL
      );
      CREATE INDEX IF NOT EXISTS api_keys_owner ON api_keys (owner_id);
    `);
    const has = new Set(db.all<{ name: string }>('PRAGMA table_info(chat)').map((c) => c.name));
    for (const [column, type] of Object.entries(CHAT_ADDED)) {
      if (!has.has(column)) db.exec(`ALTER TABLE chat ADD COLUMN ${column} ${type}`);
    }
    db.exec('CREATE INDEX IF NOT EXISTS chat_unread ON chat (to_id) WHERE unread = 1');
    // markChatRead finds each line by id: without this it scanned every unread line, each time.
    db.exec('CREATE INDEX IF NOT EXISTS chat_unread_id ON chat (id) WHERE unread = 1');
  }

  // ---------- chat ----------

  addChat(e: ChatEntry, unread: boolean) {
    this.db.run(
      'INSERT INTO chat (id, player_id, name, text, t, to_id, to_name, unread) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      e.id,
      e.from,
      e.name,
      e.text,
      e.t,
      e.to?.id ?? null,
      e.to?.name ?? null,
      unread ? 1 : 0,
    );
    // Old lines go, but not a private line its agent has not read yet, until it is 30 days old
    // (the line written now tells the time). Lines for everyone and private lines each keep a
    // window of their own: private lines between two others must not push the lines for everyone
    // out of a newcomer's history.
    if (++this.chatWrites % 100 === 0) {
      this.db.run('DELETE FROM chat WHERE to_id IS NULL AND seq <= (SELECT seq FROM chat WHERE to_id IS NULL ORDER BY seq DESC LIMIT 1 OFFSET ?)', CHAT_KEEP);
      this.db.run(
        'DELETE FROM chat WHERE to_id IS NOT NULL AND (unread = 0 OR t < ?) AND seq <= (SELECT seq FROM chat WHERE to_id IS NOT NULL ORDER BY seq DESC LIMIT 1 OFFSET ?)',
        e.t - UNREAD_KEEP_MS,
        CHAT_KEEP,
      );
    }
  }

  recentChat(limit: number, viewers: readonly string[]): ChatEntry[] {
    // The rule of chatAudience and inAudience, in SQL, so the limit counts only lines the viewers may see.
    const ids = JSON.stringify(viewers);
    return this.db
      .all<ChatRow>(
        `${CHAT_SELECT} WHERE to_id IS NULL OR player_id IN (SELECT value FROM json_each(?)) OR to_id IN (SELECT value FROM json_each(?)) ORDER BY seq DESC LIMIT ?`,
        ids,
        ids,
        limit,
      )
      .reverse()
      .map(chatEntry);
  }

  unreadChat(playerId: string): ChatEntry[] {
    return this.db.all<ChatRow>(`${CHAT_SELECT} WHERE to_id = ? AND unread = 1 ORDER BY seq`, playerId).map(chatEntry);
  }

  markChatRead(ids: readonly string[]) {
    this.db.transaction(() => {
      for (const id of ids) this.db.run('UPDATE chat SET unread = 0 WHERE id = ? AND unread = 1', id);
    });
  }

  chatParties() {
    return this.db.all<{ id: string; name: string }>(
      'SELECT player_id AS id, name FROM chat UNION SELECT to_id, to_name FROM chat WHERE to_id IS NOT NULL',
    );
  }

  moveChat(from: string, to: string) {
    this.db.transaction(() => {
      this.db.run('UPDATE chat SET player_id = ? WHERE player_id = ?', to, from);
      this.db.run('UPDATE chat SET to_id = ? WHERE to_id = ?', to, from);
    });
  }

  // ---------- environment ----------

  private get<T>(key: string): T | null {
    const row = this.db.get<{ value: string }>('SELECT value FROM env WHERE key = ?', key);
    return row ? (JSON.parse(row.value) as T) : null;
  }

  private put(key: string, value: unknown) {
    this.db.run('INSERT INTO env (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
  }

  savedClock() {
    return this.get<{ clock: ClockConfig; base: string }>('clock');
  }

  saveClock(clock: ClockConfig, base: string) {
    this.put('clock', { clock, base });
  }

  savedWeatherMode() {
    return this.get<WeatherMode>('weather');
  }

  saveWeatherMode(mode: WeatherMode) {
    this.put('weather', mode);
  }

  lastPresence() {
    return this.get<number>('presence');
  }

  saveLastPresence(t: number) {
    this.put('presence', t);
  }

  // ---------- API keys ----------

  addApiKey(k: { id: string; ownerId: string; name: string; hash: string; prefix: string; ratePerMinute: number }) {
    this.db.run(
      'INSERT INTO api_keys (id, owner_id, name, hash, prefix, rate_per_minute, created) VALUES (?, ?, ?, ?, ?, ?, ?)',
      k.id,
      k.ownerId,
      k.name,
      k.hash,
      k.prefix,
      k.ratePerMinute,
      Date.now(),
    );
  }

  apiKeyByHash(hash: string): ApiKeyRow | null {
    return this.db.get<ApiKeyRow>(`SELECT ${KEY_COLUMNS} FROM api_keys WHERE hash = ?`, hash);
  }

  activeKeys(ownerId: string): ApiKeyRow[] {
    return this.db.all<ApiKeyRow>(`SELECT ${KEY_COLUMNS} FROM api_keys WHERE owner_id = ? AND revoked IS NULL ORDER BY created`, ownerId);
  }

  revokeApiKey(ownerId: string, id: string): boolean {
    return this.db.run('UPDATE api_keys SET revoked = ? WHERE id = ? AND owner_id = ? AND revoked IS NULL', Date.now(), id, ownerId) > 0;
  }

  touchApiKey(id: string, at: number) {
    this.db.run('UPDATE api_keys SET last_used = ? WHERE id = ?', at, id);
  }
}
