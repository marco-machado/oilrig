import { beforeAll, describe, expect, it } from 'vitest';
import { type ServerMessage, WEATHER_CHANGE_MS } from '@oilrig/shared';
import { type Member, Player, createKey, member, readEvents, request, server } from './helpers.ts';

// The REST + SSE API with users' keys, while a browser-like player watches the same world.

let owner: Member;
let key: string;

beforeAll(async () => {
  owner = await member('Owner');
  key = (await createKey(owner)).key;
});

function api(p: string, init: RequestInit & { key?: string | null; json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  const k = init.key === undefined ? key : init.key;
  if (k) headers.set('authorization', `Bearer ${k}`);
  return request(`/api/v1${p}`, { ...init, headers });
}

const post = (p: string, json: unknown, k?: string) => api(p, { method: 'POST', json, key: k });

describe('REST API', () => {
  it('rejects missing, malformed and revoked keys; the OpenAPI document is public and complete', async () => {
    expect((await api('/world', { key: null })).status).toBe(401);
    expect((await api('/world', { key: 'ork_nothing' })).status).toBe(401);
    const k = await createKey(owner, 'short-lived');
    expect((await api('/world', { key: k.key })).status).toBe(200);
    expect((await request(`/auth/keys/${k.info.id}`, { method: 'DELETE', cookie: owner.cookie })).status).toBe(200);
    const r = await api('/world', { key: k.key });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toMatch(/Bearer/);
    expect(((await r.json()) as { error: { message: string } }).error.message).toMatch(/Account panel/);

    const doc = (await (await api('/openapi.json', { key: null })).json()) as { openapi: string; paths: object; components: { securitySchemes: { ApiKey: { scheme: string } } } };
    expect(doc.openapi).toBe('3.1.0');
    for (const p of ['/world', '/places', '/avatars', '/avatars/{id}/actions', '/avatars/{id}/perception', '/avatars/{id}/chat', '/events']) {
      expect(Object.keys(doc.paths), p).toContain(p);
    }
    expect(doc.components.securitySchemes.ApiKey.scheme).toBe('bearer');
  });

  it('reports the same seas to agents and players, rounded to tenths of a metre', async () => {
    await api('/world'); // Start the world before setting its weather.
    const world = server.runtime!.world;
    const previous = world.weatherMode;
    world.setEnvironment({ weather: 'storm' }, Date.now() - WEATHER_CHANGE_MS);
    try {
      const [player, { weather }] = await Player.join(owner);
      player.close();
      const report = await (await api('/world')).json() as { weather: { waveHeightM: number } };
      expect(report.weather.waveHeightM).toBe(Math.round(weather.waveHeight * 10) / 10);
    } finally {
      world.setEnvironment({ weather: previous }, Date.now() - WEATHER_CHANGE_MS);
    }
  });

  it('never stores a key in plain text', async () => {
    const k = await createKey(owner, 'secretive');
    const rows = JSON.stringify(server.db.all('SELECT * FROM api_keys'));
    expect(rows).not.toContain(k.key.split('_').slice(2).join('_'));
    expect(rows).toContain(k.info.id);
    expect(rows).toContain(owner.account.id);
  });

  it('rate-limits each key on its own (120/min, bursts of 30)', async () => {
    const other = await member('Burst');
    const burst = (await createKey(other, 'burst')).key;
    const statuses: number[] = [];
    for (let i = 0; i < 34; i++) statuses.push((await api('/places', { key: burst })).status);
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(30)).toContain(429);
    const limited = await api('/places', { key: burst });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await api('/places')).status).toBe(200);
  });

  it('spawns an avatar a browser player sees, walks it with move_to, and streams the events', async () => {
    const sse = await api('/events');
    expect(sse.headers.get('content-type')).toMatch(/text\/event-stream/);
    const [person] = await Player.join(await member('Marina'));

    const spawned = await post('/avatars', { name: 'Navigator', place: 'terrace' });
    expect(spawned.status).toBe(201);
    const avatar = (await spawned.json()) as { id: string };
    expect((await person.next('join', (m) => m.player.id === avatar.id)).player).toMatchObject({ name: 'Navigator', kind: 'agent' });

    const outcome = (await (await post(`/avatars/${avatar.id}/actions`, { action: { type: 'move_to', place: 'east-terrace' } })).json()) as {
      status: string;
      avatar: { position: number[] };
    };
    expect(outcome.status).toBe('arrived');
    const spot = ((await (await api('/places')).json()) as { places: Array<{ id: string; position: number[] }> }).places.find((p) => p.id === 'east-terrace')!;
    expect(Math.hypot(outcome.avatar.position[0] - spot.position[0], outcome.avatar.position[2] - spot.position[2])).toBeLessThan(0.6);
    await person.next('snapshot', (m) => m.players.some((p) => p.id === avatar.id && Math.hypot(p.p[0] - spot.position[0], p.p[2] - spot.position[2]) < 0.7));

    expect((await post(`/avatars/${avatar.id}/chat`, { text: 'Water looks lovely.' })).status).toBe(200);
    expect((await person.next('chat', (m) => m.entry.from === avatar.id)).entry.text).toBe('Water looks lovely.');

    const events = await readEvents(sse, (es) => es.some((e) => e.event === 'chat' && e.data.text === 'Water looks lovely.'));
    const kinds = events.map((e) => e.event);
    expect(kinds).toContain('join');
    expect(kinds.indexOf('join')).toBeLessThan(kinds.lastIndexOf('chat'));
    const ids = events.map((e) => Number(e.id));
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);

    const replay = await readEvents(await api('/events', { headers: { 'last-event-id': String(ids[0]) } }), (es) => es.some((e) => e.event === 'chat' && e.data.text === 'Water looks lovely.'));
    expect(replay.map((e) => Number(e.id))).toEqual(ids.slice(1).filter((i) => i <= Number(replay.at(-1)!.id)));
    expect((await api(`/avatars/${avatar.id}`, { method: 'DELETE' })).status).toBe(200);
    person.close();
  });

  it('shows a walking avatar moving at an even pace: each snapshot has it one snapshot interval further on', async () => {
    const [person] = await Player.join(await member('Watcher'));
    const avatar = (await (await post('/avatars', { name: 'Pacer', place: 'terrace' })).json()) as { id: string };
    const seen: Array<{ t: number; p: readonly number[]; speed: number }> = [];
    person.ws.on('message', (data) => {
      const m = JSON.parse(data.toString()) as ServerMessage;
      const a = m.type === 'snapshot' ? m.players.find((p) => p.id === avatar.id) : undefined;
      if (m.type === 'snapshot' && a) seen.push({ t: m.t, p: a.p, speed: a.speed });
    });
    expect((await post(`/avatars/${avatar.id}/actions`, { action: { type: 'move_to', place: 'east-terrace' } })).status).toBe(200);
    const top = Math.max(...seen.map((s) => s.speed));
    expect(top).toBeGreaterThan(1);
    // While it walks at full pace: the distance between two snapshots, against what that pace covers in the time between them.
    const ratios: number[] = [];
    for (let i = 1; i < seen.length; i++) {
      const [a, b] = [seen[i - 1], seen[i]];
      if (a.speed < top * 0.95 || b.speed < top * 0.95) continue;
      ratios.push(Math.hypot(b.p[0] - a.p[0], b.p[2] - a.p[2]) / ((top * (b.t - a.t)) / 1000));
    }
    expect(ratios.length).toBeGreaterThan(20);
    expect(ratios.filter((r) => r > 0.8 && r < 1.2).length / ratios.length).toBeGreaterThan(0.7);
    expect((await api(`/avatars/${avatar.id}`, { method: 'DELETE' })).status).toBe(200);
    person.close();
  });

  it('reports perception, keeps avatars private to their key, and explains bad requests', async () => {
    const a = (await (await post('/avatars', { name: 'Looker', place: 'bridge' })).json()) as { id: string };
    const p = (await (await api(`/avatars/${a.id}/perception`)).json()) as { self: { zone: string; area: { id: string; name: string } }; visible: unknown };
    expect(p.self.zone).toBe('bridge');
    expect(p.self.area).toMatchObject({ id: 'bridge', name: 'The Bridge' });
    // The Bridge is one place: the rooms it was once named by are not places any more.
    const places = ((await (await api('/places')).json()) as { places: Array<{ id: string; name: string }> }).places;
    expect(places.find((q) => q.id === 'bridge')?.name).toBe('The Bridge');
    for (const old of ['living-room', 'kitchen', 'bedroom']) {
      expect(places.some((q) => q.id === old)).toBe(false);
      expect((await post('/avatars', { name: 'Latecomer', place: old })).status).toBe(404);
      expect((await post(`/avatars/${a.id}/actions`, { action: { type: 'move_to', place: old } })).status).toBe(404);
    }
    expect(Array.isArray(p.visible)).toBe(true);

    const other = await createKey(await member('Stranger'), 'someone else');
    expect((await post(`/avatars/${a.id}/actions`, { action: { type: 'stop' } }, other.key)).status).toBe(404);

    const bad = await post(`/avatars/${a.id}/actions`, { action: { type: 'fly', to: 'moon' } });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { error: { message: string } }).error.message).toMatch(/action/);

    const farDoor = await post(`/avatars/${a.id}/actions`, { action: { type: 'interact', target: 'door-east' } });
    expect(farDoor.status).toBe(422);
    expect(((await farDoor.json()) as { error: { message: string } }).error.message).toMatch(/too far/i);

    expect((await api(`/avatars/${a.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await api(`/avatars/${a.id}`)).status).toBe(404);
  });

  it("refuses an agent name that is a registered person's display name", async () => {
    const r = await post('/avatars', { name: owner.account.displayName.toUpperCase() });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('name-taken');
  });

  it('judges a name by how it is shown: a control character neither makes another avatar nor gets past a person’s name', async () => {
    const first = await post('/avatars', { name: 'Wan\nderer' });
    expect(first.status).toBe(201);
    const shown = (await first.json()) as { id: string; name: string };
    expect(shown.name).toBe('Wan derer');
    const again = await post('/avatars', { name: 'Wan derer' });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { id: string }).id).toBe(shown.id);
    expect((await api(`/avatars/${shown.id}`, { method: 'DELETE' })).status).toBe(200);

    // A registered person who is not aboard keeps their name.
    const ana = await member('Ana');
    const r = await post('/avatars', { name: `${ana.account.displayName}\u0001` });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('name-taken');
  });

  it('refuses a name another avatar aboard goes by, in any case, until that avatar has left', async () => {
    const rival = await createKey(await member('Rival'), 'rival');
    const first = (await (await post('/avatars', { name: 'Lookout' })).json()) as { id: string };
    const clash = await post('/avatars', { name: 'LOOKOUT' }, rival.key);
    expect(clash.status).toBe(409);
    expect(((await clash.json()) as { error: { code: string } }).error.code).toBe('name-taken');
    expect((await api(`/avatars/${first.id}`, { method: 'DELETE' })).status).toBe(200);
    const second = await post('/avatars', { name: 'LOOKOUT' }, rival.key);
    expect(second.status).toBe(201);
    expect((await api(`/avatars/${((await second.json()) as { id: string }).id}`, { method: 'DELETE', key: rival.key })).status).toBe(200);
  });

  it("revoking a key sends that key's avatars away at once", async () => {
    const k = await createKey(owner, 'revoke me');
    const [person] = await Player.join(await member('Witness'));
    const a = (await (await post('/avatars', { name: 'Ephemeral' }, k.key)).json()) as { id: string };
    await person.next('join', (m) => m.player.id === a.id);
    expect((await request(`/auth/keys/${k.info.id}`, { method: 'DELETE', cookie: owner.cookie })).status).toBe(200);
    expect((await person.next('leave', (m) => m.id === a.id)).id).toBe(a.id);
    person.close();
  });
});
