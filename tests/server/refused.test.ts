import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../../apps/server/src/server.ts';
import { request, startTestServer } from './helpers.ts';

// The page reports each visitor it turned away for want of WebGPU, and the server writes one
// log line. Each test has a server of its own whose lines it reads; three an hour is its limit.

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const report = { cause: 'no-adapter', webgl2: true, gpu: 'ANGLE (AMD, Radeon RX 6600 (radeonsi), OpenGL 4.6)' };

let rig: RunningServer;
let lines: string[];
const post = (init: Parameters<typeof request>[1] = {}) => request('/refused', { method: 'POST', server: rig, ...init });

beforeEach(async () => {
  lines = [];
  rig = await startTestServer({}, {}, { perHour: 3, write: (line) => lines.push(line) });
});

afterEach(() => rig.close());

describe('/refused', () => {
  it('writes one line for a report from the page, without building the world', async () => {
    const r = await post({ json: report, headers: { origin: rig.url, 'user-agent': UA } });
    expect(r.status).toBe(204);
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith('[refused] ')).toBe(true);
    expect(JSON.parse(lines[0].slice('[refused] '.length))).toEqual({ ...report, ua: UA });
    expect(rig.booted).toBe(false);
  });

  it('writes one for a browser with no WebGL2', async () => {
    expect((await post({ json: { cause: 'no-api', webgl2: false, gpu: null } })).status).toBe(204);
    expect(lines).toHaveLength(1);
  });

  it('refuses a page on another site', async () => {
    expect((await post({ json: report, headers: { origin: 'https://elsewhere.example' } })).status).toBe(403);
    expect(lines).toEqual([]);
  });

  it('refuses what is not a report', async () => {
    expect((await post({ json: { ...report, cause: 'bored' } })).status).toBe(400);
    expect((await post({ body: 'no-api', headers: { 'content-type': 'application/json' } })).status).toBe(400);
    expect(lines).toEqual([]);
  });

  it('reads no more than a report needs', async () => {
    expect((await post({ json: { ...report, padding: 'x'.repeat(4096) } })).status).toBe(413);
    expect(lines).toEqual([]);
  });

  it('stops writing once the hour has had its share', async () => {
    for (let i = 0; i < 3; i++) expect((await post({ json: report })).status).toBe(204);
    expect((await post({ json: report })).status).toBe(429);
    expect(lines).toHaveLength(3);
  });

  it('counts only reports towards the hour', async () => {
    for (let i = 0; i < 5; i++) await post({ json: { cause: 'bored' } });
    expect((await post({ json: report })).status).toBe(204);
  });

  it('is not a page', async () => {
    expect((await request('/refused', { server: rig })).status).toBe(404);
  });
});
