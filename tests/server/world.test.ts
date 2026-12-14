import { describe, expect, it } from 'vitest';
import { CLOSE, PROTOCOL_VERSION, type Vec3 } from '@oilrig/shared';
import { Player, member, request } from './helpers.ts';

// The game socket through the server into the world, as browsers use it.

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Walks in small legal steps (1.5 m/s at 20 Hz) and returns the final point. */
async function walkTo(c: Player, from: Vec3, to: Vec3) {
  const dist = Math.hypot(to[0] - from[0], to[2] - from[2]);
  const n = Math.max(1, Math.ceil(dist / 0.075));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const p: Vec3 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
    c.send({ type: 'pose', seq: i, p, v: [1.5, 0, 0], yaw: 0, pitch: 0, grounded: true });
    await new Promise((r) => setTimeout(r, 50));
  }
  return to;
}

describe('world socket', () => {
  it('refuses a socket without a session (4401) and one from another site (403)', async () => {
    const anon = await Player.connect();
    expect((await anon.next('error')).code).toBe('signed-out');
    expect((await anon.closed).code).toBe(CLOSE.unauthorized);

    const m = await member('Origin');
    expect(await Player.refused(m.cookie, { origin: 'https://evil.example' })).toBe(403);
    // Not a WebSocket upgrade at all.
    expect((await request('/ws', { cookie: m.cookie })).status).toBe(426);
  });

  it('survives a barrage of malformed messages and keeps serving', async () => {
    const m = await member('Storm');
    const c = await Player.connect(m.cookie);
    const rand = mulberry(77);
    const junk = () => {
      const r = rand();
      if (r < 0.15) return '{not json';
      if (r < 0.3) return JSON.stringify({ type: 'pose', p: [NaN, 'x', null] });
      if (r < 0.45) return JSON.stringify({ type: 'chat', text: 'x'.repeat(5000) });
      if (r < 0.6) return JSON.stringify({ type: ['hello'], name: { a: 1 } });
      if (r < 0.7) return JSON.stringify({ type: 'door', id: 42, open: 'yes' });
      if (r < 0.8) return JSON.stringify([1, 2, 3]);
      if (r < 0.9) return JSON.stringify({ type: 'hello', version: 999 });
      return String.fromCharCode(0xff, 0x00, 0x13);
    };
    for (let i = 0; i < 40; i++) c.send(junk());
    await c.next('error');
    c.close();

    const [ok, welcome] = await Player.join(m);
    expect(welcome.you).toMatchObject({ id: m.account.id, name: m.account.displayName, kind: 'human' });
    ok.send({ type: 'ping', t: 1 });
    expect((await ok.next('pong')).t).toBe(1);
    expect(((await (await request('/healthz')).json()) as { ok: boolean }).ok).toBe(true);
    ok.close();
  });

  it('shares movement, chat and the automatic doors between two people, and puts them back where they were on reconnect', async () => {
    const ana = await member('Ana');
    const bruno = await member('Bruno');
    const [a, wa] = await Player.join(ana);
    const [b] = await Player.join(bruno);
    await a.next('join', (m) => m.player.id === bruno.account.id);

    const end = await walkTo(a, wa.pose.p, [-6.5, 20.06, 4]);
    const snap = await b.next('snapshot', (m) => m.players.some((p) => p.id === ana.account.id && Math.abs(p.p[2] - end[2]) < 0.05));
    expect(snap.players.find((p) => p.id === ana.account.id)!.p[0]).toBeCloseTo(-6.5, 1);

    // Poses go out rounded to a millimetre and a thousandth of a radian, not at full precision.
    a.send({ type: 'pose', seq: 10_000, p: [end[0] + 0.0004321987, end[1], end[2]], v: [0, 0, 0], yaw: 1.2345678912, pitch: -0.3141592653, grounded: true });
    const turned = await b.next('snapshot', (m) => m.players.some((p) => p.id === ana.account.id && p.yaw !== 0));
    expect(turned.players.find((p) => p.id === ana.account.id)).toMatchObject({ p: [-6.5, 20.06, 4], yaw: 1.235, pitch: -0.314 });

    a.send({ type: 'chat', text: 'Sunset on the terrace?' });
    const chat = await b.next('chat', (m) => m.entry.from === ana.account.id);
    expect(chat.entry).toMatchObject({ name: ana.account.displayName, text: 'Sunset on the terrace?' });

    // The sliding door Ana walked up to opened for her by itself, and everyone was told.
    expect(await b.next('door', (m) => m.id === 'door-south-1')).toMatchObject({ open: true, by: ana.account.id });

    // By hand, a door can only be worked from within reach.
    b.send({ type: 'door', id: 'door-east', open: true });
    expect((await b.next('error')).code).toBe('too-far');

    // Ana drops: the door shuts behind her. She comes back with the same id, at the same place,
    // the chat still there, and the door she stands at opens for her again.
    // (A message that was waited for stays in the inbox: forget the doors' before each wait.)
    const forgetDoors = () => b.inbox.splice(0, b.inbox.length, ...b.inbox.filter((m) => m.type !== 'door'));
    a.close();
    expect((await b.next('leave', (m) => m.id === ana.account.id)).id).toBe(ana.account.id);
    expect(await b.next('door', (m) => m.id === 'door-south-1')).toMatchObject({ open: false, by: '' });
    forgetDoors();
    const [again, wa2] = await Player.join(ana);
    expect(wa2.you.id).toBe(ana.account.id);
    expect(wa2.pose.p[2]).toBeCloseTo(4, 1);
    expect(wa2.chat.some((c) => c.text === 'Sunset on the terrace?')).toBe(true);
    expect((await b.next('join', (m) => m.player.id === ana.account.id)).player.id).toBe(ana.account.id);
    expect(await b.next('door', (m) => m.id === 'door-south-1')).toMatchObject({ open: true, by: ana.account.id });
    forgetDoors();

    // And shuts once she has gone, as it is for the other tests.
    again.close();
    expect(await b.next('door', (m) => m.id === 'door-south-1')).toMatchObject({ open: false });
    b.close();
  });

  it('corrects an impossible move back to the last accepted position', async () => {
    const [c, w] = await Player.join(await member('Speedy'));
    c.send({ type: 'pose', seq: 1, p: [40, 20, 0], v: [0, 0, 0], yaw: 0, pitch: 0, grounded: true });
    expect((await c.next('correct')).p).toEqual(w.pose.p);
    c.close();
  });

  it('one person cannot flood the others: changes sent faster than a hand can make them are dropped', async () => {
    const [flood] = await Player.join(await member('Flood'));
    const [other] = await Player.join(await member('Bystander'));
    // 60 changes of weather at once, each of which would be stored and announced to everyone.
    for (let i = 0; i < 60; i++) flood.send({ type: 'setenv', weather: i % 2 ? 'rain' : 'fog' });
    // Then something else, which still goes through: the limits are per kind of message.
    flood.send({ type: 'chat', text: 'Done.' });
    await other.next('chat', (m) => m.entry.text === 'Done.');
    const heard = other.inbox.filter((m) => m.type === 'envctl').length;
    expect(heard).toBeGreaterThan(0);
    expect(heard).toBeLessThanOrEqual(5);
    // The sender is told, once, not sixty times.
    expect(flood.inbox.filter((m) => m.type === 'error' && m.code === 'rate-limited').length).toBe(1);
    // The same for doors (too far away to move one, so each accepted try is answered with "too far").
    for (let i = 0; i < 60; i++) flood.send({ type: 'door', id: 'door-north', open: i % 2 === 0 });
    flood.send({ type: 'chat', text: 'Done again.' });
    await other.next('chat', (m) => m.entry.text === 'Done again.');
    const tries = flood.inbox.filter((m) => m.type === 'error' && m.code === 'too-far').length;
    expect(tries).toBeGreaterThan(0);
    expect(tries).toBeLessThanOrEqual(8);
    // Back to the forecast for the other tests, once the allowance has refilled.
    await new Promise((r) => setTimeout(r, 2100));
    flood.send({ type: 'setenv', weather: 'auto' });
    expect((await other.next('envctl', (m) => m.weatherMode === 'auto')).weatherMode).toBe('auto');
    flood.close();
    other.close();
  });

  it('newest connection wins: the older one is told and closed, nobody sees a leave', async () => {
    const watcher = await member('Watcher');
    const twin = await member('Twin');
    const [w] = await Player.join(watcher);
    const [first] = await Player.join(twin);
    await w.next('join', (m) => m.player.id === twin.account.id);

    const [second, welcome] = await Player.join(twin);
    expect(welcome.you.id).toBe(twin.account.id);
    expect((await first.next('error')).code).toBe('replaced');
    expect((await first.closed).code).toBe(CLOSE.replaced);

    // The new connection is the player now: it moves, chats, and the watcher sees it.
    second.send({ type: 'chat', text: 'Still me.' });
    expect((await w.next('chat', (m) => m.entry.from === twin.account.id)).entry.text).toBe('Still me.');
    await new Promise((r) => setTimeout(r, 300));
    expect(w.inbox.some((m) => m.type === 'leave' && m.id === twin.account.id)).toBe(false);
    second.close();
    w.close();
  });

  it('a new display name shows for everyone at once; old chat lines keep the old one', async () => {
    const lia = await member('Lia');
    const ref = await member('Ref');
    const [l] = await Player.join(lia);
    const [r] = await Player.join(ref);
    l.send({ type: 'chat', text: 'Before.' });
    await r.next('chat', (m) => m.entry.text === 'Before.');

    const name = `Lia New ${Date.now() % 10000}`;
    const res = await request('/auth/me', { method: 'PATCH', cookie: lia.cookie, json: { displayName: name } });
    expect(res.status).toBe(200);
    expect((await r.next('player', (m) => m.player.id === lia.account.id)).player.name).toBe(name);
    expect((await l.next('player', (m) => m.player.id === lia.account.id)).player.name).toBe(name);

    l.send({ type: 'chat', text: 'After.' });
    expect((await r.next('chat', (m) => m.entry.text === 'After.')).entry.name).toBe(name);
    l.close();
    const [l2, w2] = await Player.join({ ...lia });
    expect(w2.you.name).toBe(name);
    const lines = w2.chat.filter((c) => c.from === lia.account.id);
    expect(lines.find((c) => c.text === 'Before.')!.name).toBe(lia.account.displayName);
    expect(lines.find((c) => c.text === 'After.')!.name).toBe(name);
    l2.close();
    r.close();

    // Someone else's name is taken.
    expect((await request('/auth/me', { method: 'PATCH', cookie: ref.cookie, json: { displayName: name.toLowerCase() } })).status).toBe(409);
  });

  it('tells a page from before a deploy to reload, and does not let it aboard; the current version is welcomed', async () => {
    const m = await member('Old');
    const c = await Player.connect(m.cookie);
    c.send({ type: 'hello', version: PROTOCOL_VERSION - 1, name: 'Old client' });
    expect(await c.next('error')).toEqual({ type: 'error', code: 'outdated', message: 'This page is out of date. Reload it to come aboard.' });
    c.send({ type: 'hello', version: PROTOCOL_VERSION, aircraft: 'mismatch' });
    expect((await c.next('error')).code).toBe('outdated');
    // Not aboard: anything else is answered as from a socket that has not said hello.
    c.send({ type: 'ping', t: 1 });
    await c.next('error', (e) => e.code === 'not-joined');
    expect(c.inbox.filter((msg) => msg.type !== 'error')).toEqual([]);
    c.send({ type: 'hello', version: PROTOCOL_VERSION });
    expect((await c.next('welcome')).you.id).toBe(m.account.id);
    c.close();
  });
});
