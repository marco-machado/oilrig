import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { findPlace } from '@oilrig/shared';
import type { RunningServer } from '../../apps/server/src/server.ts';
import { Player, createKey, member, request, server, startTestServer } from './helpers.ts';

// MCP tool calls over Streamable HTTP, the way Claude or any other MCP client drives an
// avatar with a user's key, while a browser-like player watches.

let key: string;

beforeAll(async () => {
  key = (await createKey(await member('Mcp'), 'mcp-tests')).key;
});

async function connect(k = key, to: RunningServer = server) {
  const client = new Client({ name: 'oilrig-tests', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${to.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${k}` } } }),
  );
  return client;
}

/** A browser-like player with a fresh account; `name` is its display name. */
async function watcher(display: string) {
  const m = await member(display);
  const [p] = await Player.join(m);
  return { p, name: m.account.displayName };
}

type Result = Awaited<ReturnType<Client['callTool']>>;
const blocks = (r: Result) => (r.content as Array<{ type: string; text: string }>).map((c) => c.text);
const text = (r: Result) => blocks(r).join('\n');
/** The JSON payload that follows the one-line summary (in the first block: a line about unread chat may follow it). */
const data = (r: Result) => JSON.parse(blocks(r)[0].slice(blocks(r)[0].indexOf('\n') + 1));

describe('MCP server', () => {
  it('refuses clients without an API key', async () => {
    const res = await request('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(res.status).toBe(401);
  });

  it('offers the fourteen world tools', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'get_world_status', 'interact', 'join_world', 'leave_world', 'list_places', 'look', 'move_to', 'read_messages', 'recall_drone', 'say', 'stop', 'turn', 'wait_for_events', 'walk',
      ].sort(),
    );
    const move = tools.find((t) => t.name === 'move_to')!;
    expect(Object.keys((move.inputSchema as { properties: object }).properties)).toEqual(expect.arrayContaining(['place', 'object', 'position', 'run', 'elevator']));
    await client.close();
  });

  it('join → move_to the helipad → say hello, while a browser player watches it happen', async () => {
    const { p: person, name: helena } = await watcher('Helena');
    const client = await connect();

    const joined = data(await client.callTool({ name: 'join_world', arguments: { name: 'Claude' } }));
    const seenJoin = await person.next('join', (m) => m.player.id === joined.id);
    expect(seenJoin.player).toMatchObject({ name: 'Claude', kind: 'agent' });

    const pad = findPlace('helipad').position;
    // On its own level, elevator: true changes nothing: it walks there.
    const moved = await client.callTool({ name: 'move_to', arguments: { place: 'helipad', elevator: true } });
    expect(moved.isError).toBeFalsy();
    expect(data(moved).status).toBe('arrived');
    const snap = await person.next('snapshot', (m) => m.players.some((p) => p.id === joined.id && Math.hypot(p.p[0] - pad[0], p.p[2] - pad[2]) < 0.7));
    expect(snap.players.find((p) => p.id === joined.id)!.p[1]).toBeCloseTo(pad[1], 0);

    await client.callTool({ name: 'say', arguments: { text: 'Hello from the helipad!' } });
    const chat = await person.next('chat', (m) => m.entry.from === joined.id);
    expect(chat.entry).toMatchObject({ name: 'Claude', text: 'Hello from the helipad!' });

    // look: it stands on the helipad and can see the person if they are in view.
    const seen = data(await client.callTool({ name: 'look', arguments: {} }));
    expect(seen.self.zone).toBe('helipad');
    expect(seen.avatars.map((a: { name: string }) => a.name)).toContain(helena);

    // read_messages: hears what the person says, once.
    person.send({ type: 'chat', text: 'Welcome aboard, Claude.' });
    await person.next('chat', (m) => m.entry.text === 'Welcome aboard, Claude.');
    const first = data(await client.callTool({ name: 'read_messages', arguments: {} }));
    expect(first.map((m: { text: string }) => m.text)).toContain('Welcome aboard, Claude.');
    expect(text(await client.callTool({ name: 'read_messages', arguments: {} }))).toMatch(/No new messages/);

    // leave_world: the person sees the agent go.
    await client.callTool({ name: 'leave_world', arguments: {} });
    expect((await person.next('leave', (m) => m.id === joined.id)).id).toBe(joined.id);
    person.close();
    await client.close();
  });

  it('turn, walk and interact behave like a person would: the doors open by themselves, and by hand only within reach', async () => {
    const { p: person, name: tomas } = await watcher('Tomás');
    const client = await connect();
    await client.callTool({ name: 'join_world', arguments: { name: 'Doorman', place: 'terrace' } });

    const far = await client.callTool({ name: 'interact', arguments: { target: 'door-east' } });
    expect(far.isError).toBe(true);
    expect(text(far)).toMatch(/too far/i);

    await client.callTool({ name: 'move_to', arguments: { object: 'door-south-2' } });
    const turned = data(await client.callTool({ name: 'turn', arguments: { heading: 0 } }));
    expect(turned.avatar.heading).toBe(0);
    // The door it walked up to opened by itself, and will not be shut on it.
    expect(await person.next('door', (m) => m.id === 'door-south-2')).toMatchObject({ open: true });
    const opened = await client.callTool({ name: 'interact', arguments: { target: 'door-south-2', action: 'open' } });
    expect(opened.isError).toBeFalsy();
    expect(text(opened)).toMatch(/already open/);
    const shut = await client.callTool({ name: 'interact', arguments: { target: 'door-south-2', action: 'close' } });
    expect(shut.isError).toBeFalsy();
    expect(text(shut)).toMatch(/automatic/);

    const before = data(await client.callTool({ name: 'look', arguments: {} })).self.position;
    const walked = data(await client.callTool({ name: 'walk', arguments: { direction: 'forward', distance: 2 } }));
    expect(walked.status).toBe('done');
    // Facing north, walking forward goes toward -z.
    expect(before[2] - walked.avatar.position[2]).toBeGreaterThan(1.7);

    const unknown = await client.callTool({ name: 'move_to', arguments: { place: 'the-moon' } });
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toMatch(/No place or object/);

    const status = data(await client.callTool({ name: 'get_world_status', arguments: {} }));
    expect(status.doors['door-south-2']).toBe('open');
    expect(status.avatars.map((a: { name: string }) => a.name)).toEqual(expect.arrayContaining([tomas, 'Doorman']));
    person.close();
    await client.close();
  });

  it('stop halts a move_to that was started without waiting, and the avatar stays put', async () => {
    const client = await connect();
    const { id } = data(await client.callTool({ name: 'join_world', arguments: { name: 'Stopper', place: 'terrace' } }));
    const started = data(await client.callTool({ name: 'move_to', arguments: { place: 'helipad', wait: false, avatar_id: id } }));
    expect(started.status).toBe('moving');
    const stopped = data(await client.callTool({ name: 'stop', arguments: { avatar_id: id } }));
    expect(stopped.message).toBe('Stopped move_to.');
    expect(stopped.avatar.task).toBeNull();
    expect(stopped.avatar.lastResult).toMatchObject({ task: 'move_to', status: 'interrupted' });
    // Half a second later it has not walked on (at a walk it would have gone most of a metre).
    await new Promise((r) => setTimeout(r, 500));
    const again = data(await client.callTool({ name: 'stop', arguments: { avatar_id: id } }));
    expect(again.message).toBe('Already standing still.');
    const [x0, , z0] = stopped.avatar.position;
    const [x1, , z1] = again.avatar.position;
    expect(Math.hypot(x1 - x0, z1 - z0)).toBeLessThan(0.2);
    await client.callTool({ name: 'leave_world', arguments: { avatar_id: id } });
    await client.close();
  });

  it('wait_for_events hears what a person says, waits out its timeout when nothing more comes, and ends when the avatar leaves', async () => {
    const { p: person } = await watcher('Inês');
    const client = await connect();
    const { id } = data(await client.callTool({ name: 'join_world', arguments: { name: 'Listener' } }));
    const waiting = client.callTool({ name: 'wait_for_events', arguments: { types: ['chat'], avatar_id: id } });
    person.send({ type: 'chat', text: 'Anyone listening?' });
    const heard = data(await waiting);
    expect(heard.events.map((e: { type: string; data: { text: string } }) => [e.type, e.data.text])).toEqual([['chat', 'Anyone listening?']]);
    expect(heard.cursor).toBe(heard.events[0].id);
    // The avatar's cursor has moved past that line: the next wait has nothing, and says so once its time is up.
    const t0 = Date.now();
    const quiet = data(await client.callTool({ name: 'wait_for_events', arguments: { types: ['chat'], timeout_seconds: 1, avatar_id: id } }));
    expect(quiet).toEqual({ events: [], cursor: heard.cursor, unread: { messages: 1, private: 0 } });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(950);
    // A long wait ends as soon as its avatar leaves, though its own leaving is not what it waits for.
    const other = await connect();
    const cut = client.callTool({ name: 'wait_for_events', arguments: { types: ['chat'], timeout_seconds: 30, avatar_id: id } });
    await new Promise((r) => setTimeout(r, 300));
    const t1 = Date.now();
    await other.callTool({ name: 'leave_world', arguments: { avatar_id: id } });
    expect(data(await cut).events).toEqual([]);
    expect(Date.now() - t1).toBeLessThan(5000);
    person.close();
    await other.close();
    await client.close();
  });

  it('a wait_for_events whose client goes away moves nothing: the avatar’s next wait returns what was said after', async () => {
    const { p: person } = await watcher('Nadia');
    const k = (await createKey(await member('Dropper'), 'dropped-wait')).key;
    const gone = await connect(k);
    const { id } = data(await gone.callTool({ name: 'join_world', arguments: { name: 'Dropper' } }));
    const dropped = gone.callTool({ name: 'wait_for_events', arguments: { types: ['chat'], timeout_seconds: 10, avatar_id: id } });
    dropped.catch(() => undefined);
    await new Promise((r) => setTimeout(r, 300));
    // The client goes away mid-wait (the HTTP request it waited on is dropped): the line said
    // next is for the avatar's next wait, not for the abandoned one.
    await gone.close();
    await expect(dropped).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 100));
    person.send({ type: 'chat', text: 'Still there?' });
    await new Promise((r) => setTimeout(r, 300));
    const back = await connect(k);
    const next = data(await back.callTool({ name: 'wait_for_events', arguments: { types: ['chat'], timeout_seconds: 1, avatar_id: id } }));
    expect(next.events.map((e: { data: { text: string } }) => e.data.text)).toEqual(['Still there?']);
    await back.callTool({ name: 'leave_world', arguments: { avatar_id: id } });
    person.close();
    await back.close();
  });

  it('ends an answer with the unread chat of the avatar the tool acted on, though the key joins another meanwhile', async () => {
    const k = (await createKey(await member('Juggler'), 'two-avatars')).key;
    const client = await connect(k);
    const other = await connect(k);
    const { p: person } = await watcher('Talker');
    const first = data(await client.callTool({ name: 'join_world', arguments: { name: 'First' } }));
    // Without avatar_id, the wait acts on the key's most recent avatar when it starts: First.
    const waiting = client.callTool({ name: 'wait_for_events', arguments: { types: ['elevator'], timeout_seconds: 2 } });
    await new Promise((r) => setTimeout(r, 300));
    person.send({ type: 'chat', text: 'Anyone there?' });
    await person.next('chat', (m) => m.entry.text === 'Anyone there?');
    const second = data(await other.callTool({ name: 'join_world', arguments: { name: 'Second' } }));
    expect(second.unread).toEqual({ messages: 0, private: 0 });

    const waited = await waiting;
    expect(data(waited)).toMatchObject({ events: [], unread: { messages: 1, private: 0 } });
    expect(blocks(waited).at(-1)).toBe('First has 1 unread message: call read_messages.');
    for (const id of [first.id, second.id]) await client.callTool({ name: 'leave_world', arguments: { avatar_id: id } });
    person.close();
    await other.close();
    await client.close();
  });

  it('interact takes a seat in the drone on the pad and climbs out of it again', async () => {
    // A server of its own, where the drone starts on the pad.
    const landed = await startTestServer({ DRONE_START_AWAY: 'false' });
    try {
      const k = (await createKey(await member('Rider', undefined, landed), 'mcp-drone', landed)).key;
      const client = await connect(k, landed);
      await client.callTool({ name: 'join_world', arguments: { name: 'Rider', place: 'helipad' } });
      const look = data(await client.callTool({ name: 'look', arguments: {} }));
      expect(look.self.body).toEqual({ kind: 'walking' });

      const boarded = await client.callTool({ name: 'interact', arguments: { target: 'drone' } });
      expect(boarded.isError).toBeFalsy();
      expect(data(boarded)).toMatchObject({ status: 'boarded', avatar: { body: { kind: 'seated', seat: 1 } } });
      expect(data(await client.callTool({ name: 'get_world_status', arguments: {} })).drone).toMatchObject({ phase: 'landed', pilot: null, passengers: 1 });
      const walked = await client.callTool({ name: 'walk', arguments: { distance: 1 } });
      expect(walked.isError).toBe(true);
      expect(text(walked)).toMatch(/Leave the drone first/);

      const left = await client.callTool({ name: 'interact', arguments: { target: 'drone' } });
      expect(left.isError).toBeFalsy();
      expect(data(left)).toMatchObject({ status: 'left', avatar: { body: { kind: 'walking' } } });
      expect(data(await client.callTool({ name: 'get_world_status', arguments: {} })).drone.passengers).toBe(0);
      await client.close();
    } finally {
      await landed.close();
    }
  });

  // Last in the file: from here on the drone is on its way in.
  it('recall_drone calls the drone in from out at sea: it sets out at once, everyone hears of it, and it says when it will land', async () => {
    const { p: person } = await watcher('Rui');
    const client = await connect();
    const { id } = data(await client.callTool({ name: 'join_world', arguments: { name: 'Dispatcher' } }));
    const away = data(await client.callTool({ name: 'get_world_status', arguments: {} })).drone;
    expect(away.phase).toBe('away');
    expect(Date.parse(away.nextArrival) - Date.now()).toBeGreaterThan(60 * 60_000); // not due for hours

    const called = data(await client.callTool({ name: 'recall_drone', arguments: { avatar_id: id } }));
    expect(called.status).toBe('coming');
    const eta = Date.parse(called.eta) - Date.now();
    expect(eta).toBeGreaterThan(60_000); // a couple of minutes in from far out at sea
    expect(eta).toBeLessThan(5 * 60_000);
    expect(data(await client.callTool({ name: 'get_world_status', arguments: {} })).drone).toMatchObject({ phase: 'approach', nextArrival: null });
    expect((await person.next('drone', (m) => m.state.phase === 'approach')).state.phase).toBe('approach');
    const heard = data(await client.callTool({ name: 'wait_for_events', arguments: { types: ['drone'], timeout_seconds: 1, avatar_id: id } }));
    expect(heard.events.map((e: { data: { phase: string } }) => e.data.phase)).toEqual(['approach']);

    // Called again on its way in, it just says when it will land.
    expect(data(await client.callTool({ name: 'recall_drone', arguments: { avatar_id: id } }))).toMatchObject({ status: 'already-coming', eta: called.eta });
    await client.callTool({ name: 'leave_world', arguments: { avatar_id: id } });
    person.close();
    await client.close();
  });
});
