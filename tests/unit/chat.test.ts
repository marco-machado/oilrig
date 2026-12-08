import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { type ChatEntry, DisplayName, type ServerMessage } from '@oilrig/shared';
import { type AgentError, AgentManager, agentId, formerAgentId } from '../../apps/server/src/agents/manager.ts';
import { EventLog } from '../../apps/server/src/api/events.ts';
import { ApiService } from '../../apps/server/src/api/service.ts';
import { Database } from '../../apps/server/src/db/database.ts';
import { SqlWorldStore } from '../../apps/server/src/db/world-store.ts';
import { MemoryWorldStore } from '../../apps/server/src/world/store.ts';
import type { World } from '../../apps/server/src/world/world.ts';
import { makeWorld } from './helpers.ts';

// What keeps an agent from missing a private line: the store keeps it until the agent reads
// it, and the agent's inbox never lets it be pushed out by other chat.

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function dataDir() {
  const d = mkdtempSync(path.join(tmpdir(), 'oilrig-chat-'));
  dirs.push(d);
  return d;
}

const AGENT = { id: 'a1b2c3d4e5f6', name: 'Agent' };
const line = (n: number, to?: ChatEntry['to']): ChatEntry => ({ id: `line-${n}`, from: 'p000000000000001', name: 'Someone', text: `Line ${n}`, t: 1000 + n, ...(to ? { to } : {}) });

describe('the chat store', () => {
  it('keeps an unread private line through pruning and reopening, until it is marked read', () => {
    const dir = dataDir();
    let db = new Database(dir);
    let store = new SqlWorldStore(db);
    store.addChat(line(0, AGENT), true);
    // A private line to a person is stored read: they get it on the socket and in the history.
    const person = { id: 'p000000000000002', name: 'Person' };
    store.addChat(line(1, person), false);
    for (let n = 2; n < 1300; n++) store.addChat(line(n), false);
    for (let n = 1300; n < 2500; n++) store.addChat(line(n, person), false);
    const kept = store.recentChat(5000, [person.id]).map((e) => e.id);
    expect(kept).not.toContain('line-1');
    expect(kept).not.toContain('line-2');
    expect(kept.at(-1)).toBe('line-2499');
    expect(store.unreadChat(AGENT.id)).toEqual([line(0, AGENT)]);
    expect(store.unreadChat('p000000000000002')).toEqual([]);
    db.close();

    db = new Database(dir);
    store = new SqlWorldStore(db);
    expect(store.unreadChat(AGENT.id)).toEqual([line(0, AGENT)]);
    store.markChatRead(['line-0']);
    db.close();

    db = new Database(dir);
    store = new SqlWorldStore(db);
    expect(store.unreadChat(AGENT.id)).toEqual([]);
    db.close();
  });

  it('prunes lines for everyone and private lines each beyond a window of their own, so private lines between two others never empty a newcomer’s history', () => {
    const db = new Database(':memory:');
    const store = new SqlWorldStore(db);
    const bob = { id: 'p000000000000002', name: 'Bob' };
    const seen = (viewer: string) => store.recentChat(5000, [viewer]).map((e) => e.id);
    store.addChat(line(0), false);
    for (let n = 1; n <= 1100; n++) store.addChat(line(n, bob), false);
    expect(store.recentChat(50, ['dave']).map((e) => e.id)).toEqual(['line-0']);

    // Old lines for everyone still go once a window's worth of newer ones is said, and old
    // private lines once a window's worth of newer private ones is.
    for (let n = 1101; n < 2400; n++) store.addChat(line(n), false);
    const dave = seen('dave');
    expect(dave).not.toContain('line-0');
    expect(dave.length).toBeLessThan(1100);
    expect(dave.at(-1)).toBe('line-2399');
    const bobs = seen(bob.id).filter((id) => Number(id.slice(5)) <= 1100);
    expect(bobs).not.toContain('line-1');
    expect(bobs.length).toBeLessThan(1100);
    expect(bobs.at(-1)).toBe('line-1100');
    db.close();
  });

  it('keeps an unread private line for 30 days after it was said, then prunes it like a read one', () => {
    const db = new Database(':memory:');
    const store = new SqlWorldStore(db);
    const DAY = 24 * 3600_000;
    const now = Date.UTC(2026, 11, 5);
    const at = (n: number, t: number, to?: ChatEntry['to']): ChatEntry => ({ ...line(n, to), t });
    store.addChat(at(0, now - 31 * DAY, AGENT), true);
    store.addChat(at(1, now - 29 * DAY, AGENT), true);
    const say = (from: number, to: number) => {
      for (let n = from; n < to; n++) store.addChat(at(n, now + n, { id: 'p000000000000002', name: 'Bob' }), false);
    };
    // Within the window of private lines, an old one stays, as a read one would.
    say(2, 100);
    expect(store.unreadChat(AGENT.id).map((e) => e.id)).toEqual(['line-0', 'line-1']);
    say(100, 1200);
    expect(store.unreadChat(AGENT.id).map((e) => e.id)).toEqual(['line-1']);
    db.close();
  });

  it('opens a database from before private lines, keeps its chat and takes private lines from then on', () => {
    const dir = dataDir();
    const old = new DatabaseSync(path.join(dir, 'oilrig.db'));
    old.exec('CREATE TABLE chat (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, player_id TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, t REAL NOT NULL)');
    old.prepare('INSERT INTO chat (id, player_id, name, text, t) VALUES (?, ?, ?, ?, ?)').run('old-1', 'p000000000000003', 'Old', 'Said long ago.', 5);
    old.close();

    const db = new Database(dir);
    const store = new SqlWorldStore(db);
    store.addChat(line(1, AGENT), true);
    expect(store.recentChat(10, [AGENT.id])).toEqual([{ id: 'old-1', from: 'p000000000000003', name: 'Old', text: 'Said long ago.', t: 5 }, line(1, AGENT)]);
    expect(store.unreadChat(AGENT.id)).toEqual([line(1, AGENT)]);
    db.close();
  });

  it('gives each viewer the latest lines they may see, the limit counted after the private lines of others are left out', () => {
    const db = new Database(':memory:');
    const store = new SqlWorldStore(db);
    for (let n = 0; n < 3; n++) store.addChat(line(n), false);
    for (let n = 3; n < 63; n++) store.addChat(line(n, AGENT), true);
    const ids = (viewers: string[], limit = 50) => store.recentChat(limit, viewers).map((e) => e.id);
    const lines = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `line-${from + i}`);
    expect(ids([])).toEqual(lines(0, 3));
    expect(ids(['p000000000000002'])).toEqual(lines(0, 3));
    expect(ids([AGENT.id])).toEqual(lines(13, 63));
    // The sender sees what it sent; one viewer of several is enough; oldest first.
    expect(ids(['p000000000000001'], 2)).toEqual(lines(61, 63));
    expect(ids(['p000000000000002', AGENT.id], 62)).toEqual(lines(1, 63));
    db.close();
  });
});

describe('the chat history', () => {
  it('a newcomer gets is not emptied by private lines between two others, also once the world is built again on the same store', async () => {
    const store = new MemoryWorldStore();
    const history = (world: World) => {
      let chat: ChatEntry[] = [];
      const conn = { send: (m: ServerMessage) => void (m.type === 'welcome' && (chat = m.chat)), sendRaw: () => true, close: () => undefined };
      const p = world.join(conn, { userId: 'p000000000000003', name: 'Cid' });
      world.disconnect(p, conn);
      return chat.map((e) => e.text);
    };
    const world = await makeWorld({ store });
    const ann = world.addAgent('Ann', world.layout.spawn.position, 0);
    const bob = world.addAgent('Bob', world.layout.spawn.position, 0);
    let now = Date.now();
    const say = (text: string, to?: string) => {
      now += 2500; // slower than the chat's rate limit
      expect(world.say(ann, text, to, now).ok).toBe(true);
    };
    for (let i = 0; i < 3; i++) say(`public ${i}`);
    for (let i = 0; i < 60; i++) say(`private ${i}`, bob.info.id);
    const publicLines = ['public 0', 'public 1', 'public 2'];
    expect(history(world)).toEqual(publicLines);
    expect(world.chatFor([bob.info.id]).at(-1)?.text).toBe('private 59');

    expect(history(await makeWorld({ store }))).toEqual(publicLines);
  });
});

describe("an agent's inbox", () => {
  it('never lets other chat push out an unread private line: read lines go first, then the oldest unread ones for everyone', async () => {
    const world = await makeWorld();
    const agents = await AgentManager.create(world);
    const reader = agents.spawn('key', 'Reader');
    const teller = world.addAgent('Teller', world.layout.spawn.position, 0);
    let now = Date.now();
    const say = (text: string, to?: string) => {
      now += 3000; // slower than the chat's rate limit
      expect(world.say(teller, text, to, now).ok).toBe(true);
    };
    for (let i = 0; i < 3; i++) say(`secret ${i}`, reader.id);
    for (let i = 0; i < 250; i++) say(`public ${i}`);
    expect(reader.unread).toEqual({ messages: 200, private: 3 });

    // Reading with since hands nothing over.
    expect(reader.readMessages({ since: 0 })).toHaveLength(50);
    expect(reader.unread).toEqual({ messages: 200, private: 3 });
    // Oldest first, and what is beyond the limit stays unread for the next read.
    expect(reader.readMessages({ limit: 2 }).map((e) => e.text)).toEqual(['secret 0', 'secret 1']);
    expect(reader.unread).toEqual({ messages: 198, private: 1 });
    expect(reader.readMessages({ limit: 200 }).map((e) => e.text)).toEqual(['secret 2', ...Array.from({ length: 197 }, (_, i) => `public ${53 + i}`)]);
    expect(reader.unread).toEqual({ messages: 0, private: 0 });

    // Everything read: new lines push out read ones, and every new one is kept.
    for (let i = 0; i < 10; i++) say(`later ${i}`);
    expect(reader.readMessages().map((e) => e.text)).toEqual(Array.from({ length: 10 }, (_, i) => `later ${i}`));
    // The agent's own lines are never unread.
    expect(world.say(reader.player, 'My own line.', undefined, now + 3000).ok).toBe(true);
    expect(reader.unread).toEqual({ messages: 0, private: 0 });
    agents.stop();
  });

  it('gets back every private line that waited for it, more than the inbox otherwise keeps, oldest first', async () => {
    const store = new MemoryWorldStore();
    const sleeper = { id: agentId('key', 'Sleeper'), name: 'Sleeper' };
    for (let n = 0; n < 250; n++) store.addChat(line(n, sleeper), true);
    const world = await makeWorld({ store });
    const agents = await AgentManager.create(world);
    const a = agents.spawn('key', 'Sleeper');
    expect(a.unread).toEqual({ messages: 250, private: 250 });
    const ids = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `line-${from + i}`);
    expect(a.readMessages({ limit: 200 }).map((e) => e.id)).toEqual(ids(0, 200));
    expect(a.readMessages({ limit: 200 }).map((e) => e.id)).toEqual(ids(200, 250));
    expect(store.unreadChat(sleeper.id)).toEqual([]);
    agents.stop();
  });

  it('has one id for one name, however it is spaced or cased', () => {
    expect(agentId('key', 'Night Owl')).toBe(agentId('key', 'night  owl'));
    expect(agentId('key', 'Night Owl')).toBe(agentId('key', 'NightOwl'));
    expect(agentId('key', 'Night Owl')).not.toBe(agentId('other', 'Night Owl'));
    expect(agentId('key', 'Night Owl')).not.toBe(agentId('key', 'Night Owls'));
  });

  it('finds the lines kept under the id its name gave it before, in both stores', async () => {
    const dir = dataDir();
    const db = new Database(dir);
    for (const store of [new MemoryWorldStore(), new SqlWorldStore(db)]) {
      const former = formerAgentId('key', 'Night Owl');
      expect(former).not.toBe(agentId('key', 'Night Owl'));
      store.addChat(line(0, { id: former, name: 'Night Owl' }), true);
      store.addChat({ ...line(1), from: former, name: 'Night Owl' }, false);
      // It joined under another spelling of the name once, which had an id of its own then.
      const spaced = formerAgentId('key', 'night  owl');
      expect(spaced).not.toBe(former);
      store.addChat(line(3, { id: spaced, name: 'night  owl' }), true);
      // Another key's agent of the same name is someone else.
      const theirs = { id: formerAgentId('other', 'Night Owl'), name: 'Night Owl' };
      store.addChat(line(4, theirs), true);
      const other = { id: agentId('key', 'Sleeper'), name: 'Sleeper' };
      store.addChat(line(2, other), true);
      const world = await makeWorld({ store });
      const agents = await AgentManager.create(world);
      const a = agents.spawn('key', 'Night Owl');
      expect(a.unread).toEqual({ messages: 2, private: 2 });
      expect(a.readMessages({ limit: 10 }).map((e) => e.to?.id)).toEqual([a.id, a.id]);
      expect(store.unreadChat(former)).toEqual([]);
      expect(store.unreadChat(spaced)).toEqual([]);
      expect(store.unreadChat(theirs.id).map((e) => e.id)).toEqual(['line-4']);
      expect(store.unreadChat(a.id)).toEqual([]);
      // What it said before is its own again, and nobody else's lines moved.
      expect(store.recentChat(10, [a.id]).map((e) => e.id)).toEqual(['line-0', 'line-1', 'line-3']);
      expect(store.unreadChat(other.id).map((e) => e.id)).toEqual(['line-2']);
      agents.stop();
    }
    db.close();
  });
});

describe("an agent's read_messages", () => {
  it('hands nothing over when the store cannot mark the lines read: the next call returns the same lines', async () => {
    // A store whose write fails once, as a full disk or a locked database would.
    class FailingOnce extends MemoryWorldStore {
      failures = 1;
      override markChatRead(ids: readonly string[]) {
        if (this.failures-- > 0) throw new Error('disk I/O error');
        super.markChatRead(ids);
      }
    }
    const store = new FailingOnce();
    const world = await makeWorld({ store });
    const agents = await AgentManager.create(world);
    const reader = agents.spawn('key', 'Reader');
    const teller = world.addAgent('Teller', world.layout.spawn.position, 0);
    let now = Date.now();
    for (const text of ['For you.', 'For all.']) {
      now += 3000; // slower than the chat's rate limit
      expect(world.say(teller, text, text === 'For you.' ? reader.id : undefined, now).ok).toBe(true);
    }
    expect(reader.unread).toEqual({ messages: 2, private: 1 });

    expect(() => reader.readMessages()).toThrow('disk I/O error');
    expect(reader.unread).toEqual({ messages: 2, private: 1 });
    expect(reader.readMessages().map((e) => e.text)).toEqual(['For you.', 'For all.']);
    expect(reader.unread).toEqual({ messages: 0, private: 0 });
    expect(store.unreadChat(reader.id)).toEqual([]);
    agents.stop();
  });
});

describe("an agent's wait for events", () => {
  it('ends when a private line to it comes, whatever kinds of event it waits for; one it sends does not end it', async () => {
    const world = await makeWorld();
    const agents = await AgentManager.create(world);
    const service = new ApiService(world, agents, new EventLog(world));
    const waiter = agents.spawn('key', 'Waiter');
    const teller = world.addAgent('Teller', world.layout.spawn.position, 0);
    const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

    let t0 = Date.now();
    const own = service.waitEvents('key', waiter.id, { types: ['elevator'], timeoutSeconds: 1 });
    service.say('key', waiter.id, 'Only for you.', teller.info.id);
    expect(await own).toMatchObject({ events: [], unread: { messages: 0, private: 0 } });
    expect(Date.now() - t0).toBeGreaterThan(900);

    t0 = Date.now();
    const waiting = service.waitEvents('key', waiter.id, { types: ['elevator'], timeoutSeconds: 30 });
    expect(world.say(teller, 'Psst.', waiter.id).ok).toBe(true);
    expect(await within(waiting, 2000)).toMatchObject({ events: [], unread: { messages: 1, private: 1 } });
    expect(Date.now() - t0).toBeLessThan(1000);
    agents.stop();
  });
});

describe("an agent's identity", () => {
  it('is the same for the same key and name: two joins under one name at once bring one avatar aboard', async () => {
    const world = await makeWorld();
    const agents = await AgentManager.create(world);
    // The check of the name against people's takes a while, as a database lookup would.
    let answer!: (taken: boolean) => void;
    const checked = new Promise<boolean>((r) => (answer = r));
    const service = new ApiService(world, agents, new EventLog(world), () => checked);
    const both = Promise.all([service.join('key', 'Twin'), service.join('key', 'twin ')]);
    answer(false);
    const [one, two] = await both;
    expect([one.created, two.created].sort()).toEqual([false, true]);
    expect(two.avatar.id).toBe(one.avatar.id);
    expect(world.online().filter((p) => p.info.id === one.avatar.id)).toHaveLength(1);
    agents.stop();
  });

  it('never shares a name with anyone aboard: a spawn under a name already shown there is refused', async () => {
    const world = await makeWorld();
    const agents = await AgentManager.create(world);
    const refusal = (name: string) => {
      try {
        agents.spawn('other key', name);
      } catch (err) {
        return (err as AgentError).code;
      }
      return null;
    };
    const first = agents.spawn('key', 'Ana Maria');
    // Case and spacing, and a control character the world strips before it shows the name.
    for (const name of ['ana maria', 'ANAMARIA', 'Ana Maria\u0007']) expect(refusal(name), name).toBe('name-taken');
    expect(world.online()).toHaveLength(1);
    agents.remove(first);
    expect(refusal('ana maria')).toBeNull();
    agents.stop();
  });
});

describe('the recipient of a private line', () => {
  it('is found under any form of the name that spawn would refuse as taken: case, spacing, compatibility forms', async () => {
    const world = await makeWorld();
    const agents = await AgentManager.create(world);
    const service = new ApiService(world, agents, new EventLog(world));
    const target = agents.spawn('key', 'Ana Maria');
    const sender = agents.spawn('key', 'Sender');
    for (const handle of ['ana maria', 'ANAMARIA', 'Ａｎａ Ｍａｒｉａ']) {
      expect(service.say('key', sender.id, `For ${handle}.`, handle), handle).toMatchObject({ to: { id: target.id } });
    }
    agents.stop();
  });

  it('is never guessed: a string that is one aboard’s id and another’s name is refused as ambiguous, and each stays reachable by the other handle', async () => {
    const world = await makeWorld();
    const agents = await AgentManager.create(world);
    const service = new ApiService(world, agents, new EventLog(world));
    const refusal = async (fn: () => unknown) => {
      try {
        await fn();
      } catch (err) {
        return err as AgentError;
      }
      return null;
    };
    // A person who goes by the id the agent Target will have, aboard before it.
    const heard: string[] = [];
    const conn = {
      send: () => undefined,
      sendRaw: (json: string) => {
        const m = JSON.parse(json) as { type: string; entry?: ChatEntry };
        if (m.type === 'chat' && m.entry) heard.push(m.entry.text);
        return true;
      },
      close: () => undefined,
    };
    const person = world.join(conn, { userId: 'p000000000000007', name: agentId('key', 'Target') });
    const target = agents.spawn('key', 'Target');
    const sender = agents.spawn('key', 'Sender');
    expect(person.info.name).toBe(target.id);

    const said = await refusal(() => service.say('key', sender.id, 'Which of you?', target.id));
    expect(said).toMatchObject({ code: 'ambiguous', status: 422 });
    expect(said?.message).toContain('"Target"');
    expect(said?.message).toContain(person.info.id);
    expect(heard).toEqual([]);
    expect(target.unread).toEqual({ messages: 0, private: 0 });
    // move_to and turn take an avatar the same way.
    expect(await refusal(() => service.act('key', sender.id, { type: 'move_to', avatar: target.id }, { wait: false }))).toMatchObject({ code: 'ambiguous' });
    expect(await refusal(() => service.act('key', sender.id, { type: 'turn', face: target.id }))).toMatchObject({ code: 'ambiguous' });

    expect(service.say('key', sender.id, 'For the agent.', 'target')).toMatchObject({ to: { id: target.id } });
    expect(target.unread).toEqual({ messages: 1, private: 1 });
    expect(service.say('key', sender.id, 'For the person.', person.info.id)).toMatchObject({ to: { id: person.info.id } });
    expect(heard).toEqual(['For the person.']);
    agents.stop();
  });

  it('is the one named, whose whole account name is shown; a name more than one aboard goes by is refused as ambiguous', async () => {
    const world = await makeWorld();
    const agents = await AgentManager.create(world);
    const service = new ApiService(world, agents, new EventLog(world));
    const listener = () => {
      const heard: string[] = [];
      const sendRaw = (json: string) => {
        const m = JSON.parse(json) as { type: string; entry?: ChatEntry };
        if (m.type === 'chat' && m.entry) heard.push(m.entry.text);
        return true;
      };
      return { heard, conn: { send: () => undefined, sendRaw, close: () => undefined } };
    };
    // Two valid account names of 24 characters that differ only after twelve emoji.
    const waves = '👋'.repeat(12);
    const names = [`${waves}abcdefghijkl`, `${waves}mnopqrstuvwx`];
    for (const n of names) expect(DisplayName.parse(n)).toBe(n);
    const [one, two] = [listener(), listener()];
    const first = world.join(one.conn, { userId: 'p000000000000011', name: names[0] });
    const second = world.join(two.conn, { userId: 'p000000000000012', name: names[1] });
    expect([first.info.name, second.info.name]).toEqual(names);
    const sender = agents.spawn('key', 'Sender');
    expect(service.say('key', sender.id, 'For the second.', names[1])).toMatchObject({ to: { id: second.info.id } });
    expect(one.heard).toEqual([]);
    expect(two.heard).toEqual(['For the second.']);

    // A name longer than a display name may be is cut between characters, never inside one.
    expect(agents.spawn('key', '👋'.repeat(30)).name).toBe('👋'.repeat(24));

    // Two aboard under one name (the world itself does not refuse it): neither gets the line.
    const twins = [world.addAgent('Twin', world.layout.spawn.position, 0), world.addAgent('twin', world.layout.spawn.position, 0)];
    let err: AgentError | null = null;
    try {
      service.say('key', sender.id, 'Which of you?', 'Twin');
    } catch (e) {
      err = e as AgentError;
    }
    expect(err).toMatchObject({ code: 'ambiguous', status: 422 });
    for (const t of twins) expect(err?.message).toContain(t.info.id);
    expect(world.chatFor(twins.map((t) => t.info.id)).map((e) => e.text)).not.toContain('Which of you?');
    agents.stop();
  });
});
