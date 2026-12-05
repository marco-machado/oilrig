import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';
import { Player, createKey, member, readEvents, request, restart, server } from './helpers.ts';

// Private lines: ordinary chat lines with a recipient, seen only by the two they are between,
// over the socket, MCP, REST and the event stream; and kept for an agent until it reads them.

/** A new API key of a new person: each key allows bursts of 30 requests. */
const newKey = async () => (await createKey(await member('Keyholder'), 'private-chat')).key;

async function connect(k: string) {
  const client = new Client({ name: 'oilrig-tests', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${k}` } } }));
  return client;
}

function api(p: string, k: string, init: RequestInit & { json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${k}`);
  return request(`/api/v1${p}`, { ...init, headers });
}

type Result = Awaited<ReturnType<Client['callTool']>>;
const blocks = (r: Result) => (r.content as Array<{ type: string; text: string }>).map((c) => c.text);
const text = (r: Result) => blocks(r).join('\n');
/** The JSON payload that follows the one-line summary, in the first block. */
const data = (r: Result) => JSON.parse(blocks(r)[0].slice(blocks(r)[0].indexOf('\n') + 1));

type Line = { text: string };
const texts = (lines: Line[]) => lines.map((l) => l.text);
/** Chat lines a socket was sent, by text. */
const heard = (p: Player) => p.inbox.flatMap((m) => (m.type === 'chat' ? [m.entry.text] : []));

describe('private lines', () => {
  it('between two people reach only them, now and in the history each gets on coming back', async () => {
    const [ana, bea, cid] = await Promise.all([member('Ana'), member('Bea'), member('Cid')]);
    const [a] = await Player.join(ana);
    const [b] = await Player.join(bea);
    const [c] = await Player.join(cid);

    a.send({ type: 'chat', text: 'Psst, only you.', to: bea.account.id });
    expect((await b.next('chat', (m) => m.entry.text === 'Psst, only you.')).entry).toMatchObject({
      from: ana.account.id,
      to: { id: bea.account.id, name: bea.account.displayName },
    });
    expect((await a.next('chat', (m) => m.entry.text === 'Psst, only you.')).entry.to?.id).toBe(bea.account.id);
    // A line for everyone sent after it reaches C; the private one, sent first, would have come before it.
    a.send({ type: 'chat', text: 'Hello, all of you.' });
    await c.next('chat', (m) => m.entry.text === 'Hello, all of you.');
    expect(heard(c)).not.toContain('Psst, only you.');

    c.close();
    await c.closed;
    const [c2, cBack] = await Player.join(cid);
    expect(texts(cBack.chat)).toContain('Hello, all of you.');
    expect(texts(cBack.chat)).not.toContain('Psst, only you.');
    b.close();
    await b.closed;
    const [b2, bBack] = await Player.join(bea);
    expect(bBack.chat.find((e) => e.text === 'Psst, only you.')).toMatchObject({ from: ana.account.id, to: { id: bea.account.id } });
    for (const p of [a, b2, c2]) p.close();
  });

  it('to someone not aboard, or to oneself, is refused with unknown-recipient and said to nobody', async () => {
    const [dan, gone] = await Promise.all([member('Dan'), member('Gone')]);
    const [d] = await Player.join(dan);
    d.send({ type: 'chat', text: 'Hello out there?', to: gone.account.id });
    expect((await d.next('error', (m) => m.code === 'unknown-recipient')).message).toMatch(/not aboard/);
    d.send({ type: 'chat', text: 'Talking to myself.', to: dan.account.id });
    await d.next('error', (m) => m.code === 'unknown-recipient');

    const keyA = await newKey();
    const client = await connect(keyA);
    const { id } = data(await client.callTool({ name: 'join_world', arguments: { name: 'Caller' } }));
    const mcp = await client.callTool({ name: 'say', arguments: { text: 'Anyone?', to: 'Nobody By That Name' } });
    expect(mcp.isError).toBe(true);
    expect(text(mcp)).toMatch(/Nobody called "Nobody By That Name" is aboard/);
    const rest = await api(`/avatars/${id}/chat`, keyA, { method: 'POST', json: { text: 'Anyone?', to: gone.account.displayName } });
    expect(rest.status).toBe(422);
    expect(((await rest.json()) as { error: { code: string } }).error.code).toBe('unknown-recipient');
    const self = await client.callTool({ name: 'say', arguments: { text: 'Me?', to: 'caller' } });
    expect(self.isError).toBe(true);

    // Only the line said aloud afterwards reaches Dan: none of the refused ones was said.
    await client.callTool({ name: 'say', arguments: { text: 'Said aloud.' } });
    await d.next('chat', (m) => m.entry.text === 'Said aloud.');
    expect(heard(d).filter((t) => t !== 'Said aloud.')).toEqual([]);
    await client.callTool({ name: 'leave_world', arguments: { avatar_id: id } });
    d.close();
    await client.close();
  });

  it('between a person and an agent: the agent is told on every answer until it reads, its wait returns at once, and its answer reaches only the person', async () => {
    const [ema, fay] = await Promise.all([member('Ema'), member('Fay')]);
    const [e] = await Player.join(ema);
    const [f] = await Player.join(fay);
    const client = await connect(await newKey());
    const joined = data(await client.callTool({ name: 'join_world', arguments: { name: 'Confidant' } }));
    expect(joined.unread).toEqual({ messages: 0, private: 0 });

    e.send({ type: 'chat', text: 'Can you keep a secret?', to: joined.id });
    await e.next('chat', (m) => m.entry.text === 'Can you keep a secret?');
    const looked = await client.callTool({ name: 'look', arguments: {} });
    expect(data(looked).unread).toEqual({ messages: 1, private: 1 });
    expect(blocks(looked).at(-1)).toBe('Confidant has 1 unread private message: call read_messages.');
    // Waiting for something else entirely: it answers at once, and says why.
    const t0 = Date.now();
    const waited = data(await client.callTool({ name: 'wait_for_events', arguments: { types: ['elevator'], timeout_seconds: 30 } }));
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(waited).toMatchObject({ events: [], unread: { messages: 1, private: 1 } });

    const read = await client.callTool({ name: 'read_messages', arguments: {} });
    expect(data(read)).toEqual([
      expect.objectContaining({ text: 'Can you keep a secret?', from: ema.account.id, to: { id: joined.id, name: 'Confidant' }, private: true, self: false }),
    ]);
    expect(blocks(read)).toHaveLength(1);
    const after = await client.callTool({ name: 'look', arguments: {} });
    expect(blocks(after)).toHaveLength(1);
    expect(data(after).unread).toEqual({ messages: 0, private: 0 });

    // The answer, to the person by name in any case: Ema hears it, Fay does not.
    const said = data(await client.callTool({ name: 'say', arguments: { text: 'Always.', to: ema.account.displayName.toUpperCase() } }));
    expect(said).toMatchObject({ private: true, to: { id: ema.account.id } });
    expect((await e.next('chat', (m) => m.entry.text === 'Always.')).entry).toMatchObject({ from: joined.id, to: { id: ema.account.id } });
    await client.callTool({ name: 'say', arguments: { text: 'Hello, everyone.' } });
    await f.next('chat', (m) => m.entry.text === 'Hello, everyone.');
    expect(heard(f)).not.toContain('Always.');
    // Its own lines are never unread.
    expect(data(await client.callTool({ name: 'look', arguments: {} })).unread).toEqual({ messages: 0, private: 0 });

    await client.callTool({ name: 'leave_world', arguments: {} });
    e.close();
    f.close();
    await client.close();
  });

  it("another key's stream, wait and chat log never show a private line; the recipient's key sees it in all three", async () => {
    const gil = await member('Gil');
    const [g] = await Player.join(gil);
    const [keyA, keyB] = await Promise.all([newKey(), newKey()]);
    const mine = await connect(keyA);
    const theirs = await connect(keyB);
    const x = data(await mine.callTool({ name: 'join_world', arguments: { name: 'Xena' } }));
    const y = data(await theirs.callTool({ name: 'join_world', arguments: { name: 'Yuri' } }));
    const streamA = await api('/events', keyA);
    const streamB = await api('/events', keyB);

    g.send({ type: 'chat', text: 'For Xena only.', to: x.id });
    g.send({ type: 'chat', text: 'For everyone.' });
    const ours = ['For Xena only.', 'For everyone.'];
    const chatIn = (es: Array<{ event: string; data: Line }>) => es.filter((ev) => ev.event === 'chat' && ours.includes(ev.data.text)).map((ev) => ev.data.text);
    const done = (es: Array<{ event: string; data: Line }>) => chatIn(es).includes('For everyone.');
    expect(chatIn(await readEvents(streamB, done))).toEqual(['For everyone.']);
    expect(chatIn(await readEvents(streamA, done))).toEqual(ours);

    const waitFor = async (client: Client, avatar: string) =>
      texts(data(await client.callTool({ name: 'wait_for_events', arguments: { types: ['chat'], timeout_seconds: 2, avatar_id: avatar } })).events.map((ev: { data: Line }) => ev.data));
    expect(await waitFor(theirs, y.id)).toEqual(['For everyone.']);
    expect(await waitFor(mine, x.id)).toEqual(ours);
    const readBy = async (client: Client, avatar: string) => texts(data(await client.callTool({ name: 'read_messages', arguments: { avatar_id: avatar } })));
    expect(await readBy(theirs, y.id)).toEqual(['For everyone.']);
    expect(await readBy(mine, x.id)).toEqual(ours);

    const log = async (k: string) => ((await (await api('/chat', k)).json()) as { messages: Array<Line & { private: boolean }> }).messages.filter((m) => ours.includes(m.text));
    expect(texts(await log(keyB))).toEqual(['For everyone.']);
    expect(await log(keyA)).toEqual([expect.objectContaining({ text: 'For Xena only.', private: true }), expect.objectContaining({ text: 'For everyone.', private: false })]);

    await mine.callTool({ name: 'leave_world', arguments: { avatar_id: x.id } });
    await theirs.callTool({ name: 'leave_world', arguments: { avatar_id: y.id } });
    g.close();
    await mine.close();
    await theirs.close();
  });

  it('an agent that leaves with a private line unread gets it when it joins again under the same name, and only until it reads it', async () => {
    const hal = await member('Hal');
    const [h] = await Player.join(hal);
    const client = await connect(await newKey());
    const first = data(await client.callTool({ name: 'join_world', arguments: { name: 'Wanderer' } }));
    h.send({ type: 'chat', text: 'Come back soon.', to: first.id });
    await h.next('chat', (m) => m.entry.text === 'Come back soon.');
    await client.callTool({ name: 'leave_world', arguments: { avatar_id: first.id } });

    // Another key's agent of that name, aboard while the first is away, is someone else, with nothing waiting.
    const other = await connect(await newKey());
    const namesake = data(await other.callTool({ name: 'join_world', arguments: { name: 'Wanderer' } }));
    expect(namesake.id).not.toBe(first.id);
    expect(namesake.unread).toEqual({ messages: 0, private: 0 });
    await other.callTool({ name: 'leave_world', arguments: { avatar_id: namesake.id } });

    const again = await client.callTool({ name: 'join_world', arguments: { name: 'WANDERER' } });
    expect(data(again)).toMatchObject({ id: first.id, unread: { messages: 1, private: 1 } });
    expect(blocks(again).at(-1)).toBe('WANDERER has 1 unread private message: call read_messages.');

    expect(texts(data(await client.callTool({ name: 'read_messages', arguments: { avatar_id: first.id } })))).toEqual(['Come back soon.']);
    await client.callTool({ name: 'leave_world', arguments: { avatar_id: first.id } });
    const third = data(await client.callTool({ name: 'join_world', arguments: { name: 'Wanderer' } }));
    expect(third).toMatchObject({ id: first.id, unread: { messages: 0, private: 0 } });
    expect(text(await client.callTool({ name: 'read_messages', arguments: { avatar_id: first.id } }))).toMatch(/No new messages/);

    await client.callTool({ name: 'leave_world', arguments: { avatar_id: first.id } });
    h.close();
    await client.close();
    await other.close();
  });

  // Last in the file: restarts the server.
  it('an unread private line waits for its agent across a restart of the server', async () => {
    const ivy = await member('Ivy');
    const [i] = await Player.join(ivy);
    const keyA = await newKey();
    const before = await connect(keyA);
    const sleeper = data(await before.callTool({ name: 'join_world', arguments: { name: 'Sleeper' } }));
    i.send({ type: 'chat', text: 'See you after the restart.', to: sleeper.id });
    await i.next('chat', (m) => m.entry.text === 'See you after the restart.');
    i.close();
    await before.close();

    await restart();

    const client = await connect(keyA);
    expect(data(await client.callTool({ name: 'join_world', arguments: { name: 'Sleeper' } }))).toMatchObject({ id: sleeper.id, unread: { messages: 1, private: 1 } });
    expect(data(await client.callTool({ name: 'read_messages', arguments: {} }))).toEqual([
      expect.objectContaining({ text: 'See you after the restart.', private: true, to: { id: sleeper.id, name: 'Sleeper' } }),
    ]);
    await client.close();
  });
});
