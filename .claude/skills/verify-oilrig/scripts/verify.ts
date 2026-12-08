#!/usr/bin/env node
/**
 * verify-oilrig's helper: starts an Oilrig of its own (the dev server on free ports with an empty
 * database, and a headless Chrome with WebGPU), drives it one command at a time, and keeps what it
 * saw. ../SKILL.md says when to use each command.
 *
 *   verify.ts up [--no-browser] [--headed] [--beside] [--attach <url>] [--run <name>] [--env KEY=VALUE]…
 *   verify.ts doctor
 *   verify.ts browser [--as <who>] <action> …        goto click fill press hold keydown keyup type look eval wait text visible count aria shot console resize url close
 *   verify.ts api <METHOD> <path> [json] [--expect <status>] [--no-key] [--key <key>] [--stream <seconds>]
 *   verify.ts env
 *   verify.ts down
 *
 * Everything a run makes is under output/verify/<run>/ (gitignored): the evidence stays there,
 * and scratch/ (the database) goes when the run is taken down.
 */
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { type IncomingMessage, createServer as httpServer } from 'node:http';
import { type AddressInfo, createConnection, createServer as tcpServer } from 'node:net';
import path from 'node:path';
import type { Browser, BrowserContext, FrameLocator, Locator, Page } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const SELF = import.meta.filename;
const OUT = path.join(ROOT, 'output/verify');
const CURRENT = path.join(OUT, '.current');
/** The person's own dev server (CLAUDE.md: use theirs, do not start another unasked). */
const THEIR_PORT = 5173;

/** What `up` puts in the empty database. Fixture values, for a database that `down` deletes. */
const SEED = {
  password: 'harbour lights 2026',
  users: [
    { username: 'verifier', displayName: 'Verifier' },
    { username: 'second', displayName: 'Second' },
  ],
  keyName: 'verify',
};

interface State {
  run: string;
  dir: string;
  base: string;
  /** Driving a server this run did not start: offline scenes and static pages only. */
  attached: boolean;
  startedAt: string;
  head: string;
  token: string;
  stack?: { pid: number; clientPort: number; serverPort: number; dataDir: string };
  driver?: { pid: number; port: number; chrome?: string };
  seed?: { users: Array<{ username: string; displayName: string; cookie: string }>; key: string; keyId: string };
  warmup?: { frames: number; seconds: number };
  stoppedAt?: string;
}

type Flags = Record<string, string | true | undefined>;
interface Cmd {
  who: string;
  action: string;
  pos: string[];
  flags: Flags;
}

const BOOLEAN = new Set(['exact', 'no-wait', 'errors', 'all', 'no-key', 'headed', 'no-browser', 'beside', 'full']);

function parse(argv: string[]) {
  const pos: string[] = [];
  const flags: Flags = {};
  const env: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--') || a.length === 2) {
      pos.push(a);
      continue;
    }
    const k = a.slice(2);
    if (BOOLEAN.has(k)) flags[k] = true;
    else if (k === 'env') {
      const [name, ...rest] = (argv[++i] ?? '').split('=');
      env[name] = rest.join('=');
    } else flags[k] = argv[++i];
  }
  return { pos, flags, env };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clock = () => new Date().toTimeString().slice(0, 8);
const rel = (p: string) => path.relative(ROOT, p) || '.';

function die(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function commandOf(pid: number) {
  try {
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

/** Whether `pid` is still the process this run started (a pid can be handed to another after a reboot). */
const ours = (pid: number, mark: string) => alive(pid) && commandOf(pid).includes(mark);

const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = createConnection({ host: 'localhost', port });
    s.setTimeout(400, () => (s.destroy(), resolve(false)));
    s.on('connect', () => (s.end(), resolve(true))).on('error', () => resolve(false));
  });

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = tcpServer();
    s.once('error', reject);
    s.listen(0, 'localhost', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

/** `root` and every process under it. pnpm starts Vite in a process group of its own, so groups do not say whose a process is. */
function tree(root: number): number[] {
  const kids = new Map<number, number[]>();
  for (const line of execFileSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    kids.set(ppid, [...(kids.get(ppid) ?? []), pid]);
  }
  const out = [root];
  for (let i = 0; i < out.length; i++) out.push(...(kids.get(out[i]) ?? []));
  return out;
}

/** The processes listening on a port, or null where lsof cannot say. */
function listeners(port: number): number[] | null {
  try {
    return execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number);
  } catch (err) {
    // lsof exits 1 when nothing listens there.
    return (err as { status?: number }).status === 1 ? [] : null;
  }
}

const statePath = (dir: string) => path.join(dir, 'state.json');
const save = (s: State) => writeFileSync(statePath(s.dir), `${JSON.stringify(s, null, 2)}\n`);

function load(): State | null {
  const run = process.env.OILRIG_VERIFY_RUN ?? (existsSync(CURRENT) ? readFileSync(CURRENT, 'utf8').trim() : '');
  if (!run || !existsSync(statePath(path.join(OUT, run)))) return null;
  return JSON.parse(readFileSync(statePath(path.join(OUT, run)), 'utf8')) as State;
}

function need(): State {
  const s = load();
  if (!s || s.stoppedAt) die(`No run is up. Start one: ${rel(SELF)} up`, 2);
  return s;
}

function journal(s: State, line: string) {
  // A key the page showed once, or one passed to --key, is not for the record.
  appendFileSync(path.join(s.dir, 'journal.md'), `- ${clock()} ${line.replace(/\bork_[\w-]{12,}/g, 'ork_…')}\n`);
}

const brief = (v: unknown, max = 300) => {
  const t = (typeof v === 'string' ? v : (JSON.stringify(v) ?? '')).replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

function tail(file: string, lines = 25) {
  try {
    return readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines).join('\n');
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------- up

async function up(argv: string[]) {
  const { flags, env } = parse(argv);
  const before = load();
  if (before && !before.stoppedAt && ((before.stack && ours(before.stack.pid, 'scripts/dev.ts')) || (before.driver && ours(before.driver.pid, '__driver')))) {
    die(`Run ${before.run} is still up (${before.base}). Use it, or take it down first: ${rel(SELF)} down`, 2);
  }
  const attach = typeof flags.attach === 'string' ? new URL(flags.attach).origin : null;
  if (!attach && !flags.beside && (await listening(THEIR_PORT))) {
    die(
      `A dev server answers on ${THEIR_PORT}, probably the person's (CLAUDE.md: use theirs, start no other unasked).\n` +
        `  ${rel(SELF)} up --attach http://localhost:${THEIR_PORT}   drives theirs: offline scenes and static pages only, nothing signed in\n` +
        `  ${rel(SELF)} up --beside                              a server of this run's own beside it: only once the person has said so`,
      2,
    );
  }

  const now = new Date();
  // OILRIG_VERIFY_RUN names a run to work with beside the current one; such a run never becomes the current one.
  const pinned = process.env.OILRIG_VERIFY_RUN;
  const run = typeof flags.run === 'string' ? flags.run : (pinned ?? `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${now.toTimeString().slice(0, 8).replaceAll(':', '')}`);
  if (pinned && run !== pinned) die(`OILRIG_VERIFY_RUN is "${pinned}" but --run is "${run}": later commands would not find this run.`, 2);
  const dir = path.join(OUT, run);
  if (existsSync(statePath(dir))) die(`${rel(dir)} already holds a run. Pick another --run name.`, 2);
  mkdirSync(path.join(dir, 'scratch'), { recursive: true });
  const state: State = {
    run,
    dir,
    base: attach ?? '',
    attached: !!attach,
    startedAt: now.toISOString(),
    head: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
    token: randomBytes(16).toString('hex'),
  };

  try {
    if (attach) {
      const res = await fetch(`${attach}/healthz`).catch(() => null);
      if (!res?.ok) throw new Error(`${attach}/healthz does not answer: nothing to attach to.`);
      save(state);
      if (!pinned) writeFileSync(CURRENT, run);
    } else {
      const clientPort = await freePort();
      const serverPort = await freePort();
      const dataDir = path.join(dir, 'scratch/data');
      mkdirSync(dataDir);
      const log = openSync(path.join(dir, 'server.log'), 'a');
      const childEnv: NodeJS.ProcessEnv = { ...process.env, CLIENT_PORT: String(clientPort), SERVER_PORT: String(serverPort), DATA_DIR: dataDir, ALLOW_SIGNUPS: 'true', ...env };
      // The person's shell may carry these for a deployment; here they would break the origin check.
      for (const k of ['PUBLIC_ORIGIN', 'HOST', 'STATIC_DIR', 'PORT']) if (!(k in env)) delete childEnv[k];
      const child = spawn(process.execPath, ['scripts/dev.ts'], { cwd: ROOT, env: childEnv, detached: true, stdio: ['ignore', log, log] });
      child.unref();
      state.base = `http://localhost:${clientPort}`;
      state.stack = { pid: child.pid!, clientPort, serverPort, dataDir };
      save(state);
      if (!pinned) writeFileSync(CURRENT, run);
      console.log(`starting the dev server on ${state.base} (server ${serverPort}) …`);
      // Ready once Vite passes requests on to a server that answers, as playwright.config.ts waits.
      await until(async () => (await fetch(`${state.base}/healthz`).catch(() => null))?.ok === true, 90_000, () => alive(child.pid!), 'the dev server to answer /healthz');
      await seed(state);
      save(state);
    }
    if (!flags['no-browser']) {
      console.log('starting Chrome …');
      const log = openSync(path.join(dir, 'browser.log'), 'a');
      const driver = spawn(process.execPath, [SELF, '__driver', dir, ...(flags.headed ? ['--headed'] : [])], { cwd: ROOT, detached: true, stdio: ['ignore', log, log] });
      driver.unref();
      const ready = path.join(dir, 'scratch/driver.json');
      await until(async () => existsSync(ready), 60_000, () => alive(driver.pid!), 'Chrome to start');
      state.driver = { pid: driver.pid!, ...(JSON.parse(readFileSync(ready, 'utf8')) as { port: number; chrome: string }) };
      save(state);
      // The first load makes Vite bundle the dependencies and proves that this Chrome renders the world.
      const t0 = Date.now();
      await send(state, { who: 'warmup', action: 'goto', pos: ['/?offline&q=low'], flags: {} });
      const frames = (await send(state, { who: 'warmup', action: 'eval', pos: ['__oilrig.stats.frames'], flags: {} })) as number;
      await send(state, { who: 'warmup', action: 'close', pos: [], flags: {} });
      state.warmup = { frames, seconds: Math.round((Date.now() - t0) / 1000) };
      save(state);
    }
  } catch (err) {
    console.error(`up failed: ${(err as Error).message}`);
    for (const f of ['server.log', 'browser.log']) {
      const t = tail(path.join(dir, f));
      if (t) console.error(`--- ${f}\n${t}`);
    }
    await down(state);
    process.exit(1);
  }

  journal(state, `up: ${state.base}${state.attached ? ' (attached)' : ''}, HEAD ${state.head}`);
  console.log(`\nrun       ${run}`);
  console.log(`url       ${state.base}${state.attached ? '   attached: offline scenes and static pages only' : ''}`);
  if (state.seed) console.log(`accounts  ${state.seed.users.map((u) => `${u.username} ("${u.displayName}")`).join(', ')}, password "${SEED.password}"; API key "${SEED.keyName}" (the api command sends it)`);
  if (state.driver) console.log(`browser   Chrome ${state.driver.chrome}, the world rendered ${state.warmup?.frames} frames (${state.warmup?.seconds} s to load)`);
  console.log(`evidence  ${rel(dir)}/`);
}

async function until(test: () => Promise<boolean>, ms: number, stillAlive: () => boolean, what: string) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return;
    if (!stillAlive()) throw new Error(`the process stopped while waiting for ${what}`);
    await sleep(300);
  }
  throw new Error(`gave up after ${ms / 1000} s waiting for ${what}`);
}

/** Two accounts and an API key, made the way the pages make them. */
async function seed(state: State) {
  const post = (p: string, json: unknown, cookie?: string) =>
    // As a page of the site would send it: the server refuses other origins.
    fetch(`${state.base}${p}`, { method: 'POST', headers: { origin: state.base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(json) });
  const users = [];
  for (const u of SEED.users) {
    const res = await post('/auth/signup', { ...u, password: SEED.password });
    if (res.status !== 201) throw new Error(`seeding the account ${u.username}: ${res.status} ${await res.text()}`);
    users.push({ ...u, cookie: /oilrig_session=[^;]*/.exec(res.headers.get('set-cookie') ?? '')?.[0] ?? '' });
  }
  const made = await post('/auth/keys', { name: SEED.keyName }, users[0].cookie);
  if (made.status !== 201) throw new Error(`seeding the API key: ${made.status} ${await made.text()}`);
  const { key, info } = (await made.json()) as { key: string; info: { id: string } };
  // Usable, not only answering: this builds the world (colliders, navmesh) for the first time.
  const world = await fetch(`${state.base}/api/v1/world`, { headers: { authorization: `Bearer ${key}` } });
  if (!world.ok) throw new Error(`the world did not answer the seeded key: ${world.status} ${await world.text()}`);
  state.seed = { users, key, keyId: info.id };
}

// ---------------------------------------------------------------- the browser's driver

async function driver(dir: string, headed: boolean) {
  const state = JSON.parse(readFileSync(statePath(dir), 'utf8')) as State;
  const { chromium } = await import('@playwright/test');
  // The flags of playwright.config.ts: the installed Chrome, with WebGPU.
  const args = ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])];
  const browser: Browser = await chromium.launch({ channel: 'chrome', headless: !headed, args });
  const sessions = new Map<string, { context: BrowserContext; page: Page; lines: string[]; read: number }>();

  async function session(who: string) {
    const had = sessions.get(who);
    if (had && !had.page.isClosed()) return had;
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    // A real pointer lock moves the machine's real mouse pointer, headless or not (CLAUDE.md), so
    // the page gets a pretend one: the same API and events, and Esc ends it as Chrome does, keeping
    // that key press to itself. `look` supplies the mouse movement a locked pointer would report.
    await context.addInitScript(() => {
      let locked: Element | null = null;
      const changed = () => document.dispatchEvent(new Event('pointerlockchange'));
      Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => locked });
      Element.prototype.requestPointerLock = function (this: Element) {
        return Promise.resolve().then(() => {
          if (locked === this) return;
          locked = this;
          changed();
        });
      };
      Document.prototype.exitPointerLock = function () {
        if (!locked) return;
        locked = null;
        changed();
      };
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.key !== 'Escape' || !locked) return;
          e.stopImmediatePropagation();
          e.preventDefault();
          document.exitPointerLock();
        },
        true,
      );
    });
    const page = await context.newPage();
    const s = { context, page, lines: [] as string[], read: 0 };
    const log = (kind: string, text: string) => {
      const line = `${clock()} [${who}] ${kind}: ${text}`;
      s.lines.push(line);
      appendFileSync(path.join(dir, 'console.log'), `${line}\n`);
    };
    page.on('console', (m) => log(m.type(), m.text()));
    page.on('pageerror', (e) => log('pageerror', String(e)));
    sessions.set(who, s);
    return s;
  }

  function target(page: Page, pos: string[], f: Flags): Locator {
    const root: Page | FrameLocator = typeof f.frame === 'string' ? page.frameLocator(f.frame) : page;
    const exact = !!f.exact;
    if (typeof f.role === 'string') return root.getByRole(f.role as Parameters<Page['getByRole']>[0], typeof f.name === 'string' ? { name: f.name, exact } : {});
    if (typeof f.label === 'string') return root.getByLabel(f.label, { exact });
    if (typeof f.text === 'string') return root.getByText(f.text, { exact });
    const css = pos.shift();
    if (!css) throw new Error('Say what to act on: a CSS selector, or --role <role> --name <name>, --label <label>, --text <text>.');
    return root.locator(css);
  }

  const evidence = (name: string, ext: string) => {
    const file = path.resolve(dir, name.endsWith(ext) ? name : `${name}${ext}`);
    if (!file.startsWith(dir + path.sep) || file.startsWith(path.join(dir, 'scratch'))) throw new Error('Evidence goes inside the run directory, outside scratch/.');
    mkdirSync(path.dirname(file), { recursive: true });
    return file;
  };

  async function act(c: Cmd): Promise<unknown> {
    const s = await session(c.who);
    const { page } = s;
    const f = c.flags;
    const pos = [...c.pos];
    const timeout = Number(f.timeout ?? 15_000);
    switch (c.action) {
      case 'goto': {
        const url = new URL(pos[0] ?? '/', state.base);
        const game = url.pathname === '/' || url.pathname === '/index.html';
        if (state.attached && url.origin === state.base && game && !url.searchParams.has('offline')) {
          throw new Error('This run is attached to a server it did not start: open the game only with ?offline (it then touches nothing shared).');
        }
        await page.goto(url.href, { waitUntil: 'load', timeout: 60_000 });
        if (!game || f['no-wait']) return { url: page.url(), title: await page.title() };
        // Past the loading screen: frames advance, or the page says why it cannot start.
        await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5 || document.querySelector('.fatal'), undefined, { timeout: Number(f.timeout ?? 120_000) });
        const fatal = await page.locator('.fatal').count();
        if (fatal) throw new Error(`The game did not start: ${(await page.locator('.fatal').innerText()).replace(/\s+/g, ' ')}`);
        return { url: page.url(), frames: await page.evaluate(() => (window as any).__oilrig.stats.frames) };
      }
      case 'click':
        await target(page, pos, f).click({ timeout });
        return 'clicked';
      case 'fill': {
        const value = pos.pop();
        if (value === undefined) throw new Error('fill <what> <value>');
        await target(page, pos, f).fill(value, { timeout });
        return 'filled';
      }
      case 'press':
        for (let i = 0; i < Number(f.times ?? 1); i++) await page.keyboard.press(pos[0]);
        return 'pressed';
      case 'hold': {
        const keys = (pos[0] ?? '').split('+');
        for (const k of keys) await page.keyboard.down(k);
        await page.waitForTimeout(Number(pos[1] ?? 1000));
        for (const k of keys.reverse()) await page.keyboard.up(k);
        return `held ${pos[1] ?? 1000} ms`;
      }
      case 'keydown':
        await page.keyboard.down(pos[0]);
        return 'down';
      case 'keyup':
        await page.keyboard.up(pos[0]);
        return 'up';
      case 'look': {
        // Mouse movement as a locked pointer reports it, in ten small moves.
        const [dx, dy] = [Number(pos[0] ?? 0), Number(pos[1] ?? 0)];
        const locked = await page.evaluate(() => !!document.pointerLockElement);
        if (!locked) throw new Error('The pointer is not locked (the menu or the chat is open): the game ignores mouse movement now. Click "Back to the world" first.');
        for (let i = 0; i < 10; i++) {
          await page.evaluate(([x, y]) => document.dispatchEvent(new MouseEvent('mousemove', { movementX: x, movementY: y, bubbles: true })), [dx / 10, dy / 10]);
          await page.waitForTimeout(16);
        }
        return `looked ${dx}, ${dy}`;
      }
      case 'type':
        await page.keyboard.type(pos[0] ?? '', { delay: 15 });
        return 'typed';
      case 'eval':
        return await page.evaluate(`(async () => (${pos[0]}))()`);
      case 'wait':
        await page.waitForFunction(pos[0], undefined, { timeout: Number(f.timeout ?? 30_000) });
        return 'true';
      case 'text':
        return await target(page, pos, f).innerText({ timeout });
      case 'visible':
        return await target(page, pos, f).isVisible();
      case 'count':
        return await target(page, pos, f).count();
      case 'aria': {
        const name = typeof f.out === 'string' ? f.out : null;
        const has = pos.length > 0 || ['role', 'label', 'text'].some((k) => typeof f[k] === 'string');
        const text = await (has ? target(page, pos, f) : page.locator('body')).ariaSnapshot({ timeout });
        if (name) writeFileSync(evidence(name, '.aria.txt'), `${page.url()}\n\n${text}\n`);
        return name ? `${rel(evidence(name, '.aria.txt'))}\n${text}` : text;
      }
      case 'shot': {
        if (!pos[0]) throw new Error('shot <name>');
        const file = evidence(pos[0], '.png');
        if (typeof f.of === 'string') await page.locator(f.of).screenshot({ path: file, timeout });
        else await page.screenshot({ path: file, fullPage: !!f.full });
        return rel(file);
      }
      case 'console': {
        const from = f.all ? 0 : s.read;
        s.read = s.lines.length;
        const lines = s.lines.slice(from).filter((l) => !f.errors || /\] (error|pageerror): /.test(l));
        return lines.length ? lines.join('\n') : f.errors ? 'no errors' : 'nothing logged';
      }
      case 'resize':
        await page.setViewportSize({ width: Number(pos[0]), height: Number(pos[1]) });
        return `${pos[0]}x${pos[1]}`;
      case 'url':
        return page.url();
      case 'close':
        await s.context.close();
        sessions.delete(c.who);
        return 'closed';
      default:
        throw new Error(`Unknown browser action "${c.action}". See the Drive section of SKILL.md.`);
    }
  }

  /** Asks this Chrome for a WebGPU adapter, on a page of its own. */
  async function gpu() {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`${state.base}/healthz`);
      return await page.evaluate(async () => {
        const adapter = await (navigator as any).gpu?.requestAdapter();
        if (!adapter) return null;
        const i = adapter.info ?? {};
        return [i.vendor, i.architecture, i.description].filter(Boolean).join(' ') || 'adapter';
      });
    } finally {
      await context.close();
    }
  }

  const body = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let s = '';
      req.on('data', (d) => (s += d)).on('end', () => resolve(s));
    });

  const server = httpServer(async (req, res) => {
    const reply = (status: number, out: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    };
    if (req.headers['x-verify-token'] !== state.token) return reply(403, { ok: false, error: 'wrong token' });
    try {
      if (req.url === '/ping') return reply(200, { ok: true, result: { chrome: browser.version(), sessions: [...sessions].map(([who, s]) => ({ who, url: s.page.url() })) } });
      if (req.url === '/gpu') return reply(200, { ok: true, result: await gpu() });
      if (req.url === '/shutdown') {
        reply(200, { ok: true });
        await browser.close().catch(() => {});
        process.exit(0);
      }
      if (req.url === '/cmd') return reply(200, { ok: true, result: await act(JSON.parse(await body(req)) as Cmd) });
      reply(404, { ok: false, error: 'no such path' });
    } catch (err) {
      // Playwright's errors end in a long call log; the first lines say what happened.
      reply(200, { ok: false, error: String((err as Error).message ?? err).split('\n').slice(0, 8).join('\n') });
    }
  });
  server.listen(0, '127.0.0.1', () => {
    writeFileSync(path.join(dir, 'scratch/driver.json'), JSON.stringify({ port: (server.address() as AddressInfo).port, chrome: browser.version() }));
  });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => void browser.close().finally(() => process.exit(0)));
}

async function ask(state: State, route: string, cmd?: Cmd): Promise<unknown> {
  if (!state.driver) throw new Error('This run has no browser (it was started with --no-browser).');
  const res = await fetch(`http://127.0.0.1:${state.driver.port}${route}`, { method: 'POST', headers: { 'x-verify-token': state.token }, body: cmd ? JSON.stringify(cmd) : undefined });
  const out = (await res.json()) as { ok: boolean; result?: unknown; error?: string };
  if (!out.ok) throw new Error(out.error);
  return out.result;
}

const send = (state: State, cmd: Cmd) => ask(state, '/cmd', cmd);

async function browserCommand(argv: string[]) {
  const state = need();
  const { pos, flags } = parse(argv);
  const action = pos.shift();
  if (!action) die('browser <action> …: goto click fill press hold keydown keyup type look eval wait text visible count aria shot console resize url close', 2);
  const who = typeof flags.as === 'string' ? flags.as : 'a';
  delete flags.as;
  const said = `[${who}] ${argv.filter((a, i) => !(a === '--as' || argv[i - 1] === '--as')).map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(' ')}`;
  try {
    const result = await send(state, { who, action, pos, flags });
    journal(state, `${said} → ${brief(result)}`);
    console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
  } catch (err) {
    const message = (err as Error).message.includes('fetch failed') ? `The browser of run ${state.run} does not answer. Run: ${rel(SELF)} doctor` : (err as Error).message;
    journal(state, `${said} → FAILED: ${brief(message)}`);
    die(message);
  }
}

// ---------------------------------------------------------------- api

async function api(argv: string[]) {
  const state = need();
  if (state.attached || !state.seed) die('This run is attached to a server it did not start: it has no key there, and nothing of that world is its to change.', 2);
  const { pos, flags } = parse(argv);
  const [method, p, json] = pos;
  if (!method || !p) die("api <METHOD> <path> [json]   e.g. api POST /avatars '{\"name\":\"Scout\"}'", 2);
  const url = `${state.base}${/^\/(api|auth|mcp|healthz|refused)(\/|$)/.test(p) ? p : `/api/v1${p}`}`;
  const headers: Record<string, string> = {};
  if (!flags['no-key']) headers.authorization = `Bearer ${typeof flags.key === 'string' ? flags.key : state.seed.key}`;
  if (json !== undefined) headers['content-type'] = 'application/json';
  const stream = typeof flags.stream === 'string' ? Number(flags.stream) * 1000 : 0;
  const abort = new AbortController();
  if (stream) setTimeout(() => abort.abort(), stream);
  const res = await fetch(url, { method: method.toUpperCase(), headers, body: json, signal: abort.signal });
  let text = '';
  if (stream && res.body) {
    // An event stream never ends by itself: read it for the time asked, then hang up.
    const decoder = new TextDecoder();
    try {
      for await (const chunk of res.body) text += decoder.decode(chunk as Uint8Array, { stream: true });
    } catch {
      // the hang-up
    }
  } else text = await res.text();
  let shown = text;
  try {
    shown = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // not JSON
  }
  const expect = typeof flags.expect === 'string' ? Number(flags.expect) : null;
  const ok = expect === null ? res.status < 400 : res.status === expect;
  journal(state, `api ${method.toUpperCase()} ${p}${json ? ` ${json}` : ''} → ${res.status}${ok ? '' : ' UNEXPECTED'} ${brief(text, 200)}`);
  console.log(`HTTP ${res.status}${expect !== null ? (ok ? ' (as expected)' : ` (expected ${expect})`) : ''}\n${shown}`);
  process.exit(ok ? 0 : 1);
}

// ---------------------------------------------------------------- doctor

async function doctor() {
  const state = load();
  if (!state) die(`No run to examine. Start one: ${rel(SELF)} up`, 2);
  const rows: Array<[boolean | null, string, string]> = [];
  const row = (ok: boolean | null, name: string, detail: string) => rows.push([ok, name, detail]);
  row(!state.stoppedAt, 'run', `${state.run}${state.stoppedAt ? `, taken down at ${state.stoppedAt}` : `, up since ${state.startedAt}`}`);

  if (state.stack) {
    const { pid, clientPort, serverPort } = state.stack;
    const up = ours(pid, 'scripts/dev.ts');
    row(up, 'dev server process', up ? `pid ${pid}, started by this run` : `pid ${pid} is gone or is no longer scripts/dev.ts`);
    const mine = up ? tree(pid) : [];
    for (const [name, port] of [['client port', clientPort], ['server port', serverPort]] as const) {
      const pids = listeners(port);
      if (pids === null) row(null, name, `${port}: lsof cannot say who listens`);
      else if (pids.length === 0) row(false, name, `${port}: nothing listens`);
      else if (pids.every((p) => mine.includes(p))) row(true, name, `${port}: held by this run (pid ${pids.join(', ')})`);
      else row(false, name, `${port}: held by a process this run did not start (pid ${pids.join(', ')})`);
    }
  } else row(null, 'dev server process', `not this run's: attached to ${state.base}`);

  const health = await fetch(`${state.base}/healthz`).catch(() => null);
  row(!!health?.ok, 'healthz', health?.ok ? JSON.stringify(await health.json()) : `${state.base}/healthz ${health ? health.status : 'does not answer'}`);

  if (state.seed?.key) {
    const me = await fetch(`${state.base}/auth/me`, { headers: { cookie: state.seed.users[0].cookie } }).catch(() => null);
    const user = me?.ok ? ((await me.json()) as { user: { displayName: string } | null; signups: boolean }) : null;
    row(!!user?.user, 'seeded account', user?.user ? `signed in as "${user.user.displayName}", sign-ups ${user.signups ? 'open' : 'closed'}` : 'its session is not accepted (was its password changed, or the database lost?)');
    // Builds the world if it was paused; changes nothing stored.
    const world = await fetch(`${state.base}/api/v1/world`, { headers: { authorization: `Bearer ${state.seed.key}` } }).catch(() => null);
    const w = world?.ok ? ((await world.json()) as { time?: { local?: string }; weather?: { kind?: string }; avatars?: unknown[] }) : null;
    row(!!w, 'seeded API key', w ? `the world answers: ${w.time?.local ?? '?'}, ${w.weather?.kind ?? '?'}, ${w.avatars?.length ?? 0} aboard` : `/api/v1/world ${world ? world.status : 'does not answer'}`);
  }

  if (state.driver) {
    const up = ours(state.driver.pid, '__driver');
    const ping = up ? ((await ask(state, '/ping').catch(() => null)) as { chrome: string; sessions: Array<{ who: string; url: string }> } | null) : null;
    row(!!ping, 'browser', ping ? `Chrome ${ping.chrome}; ${ping.sessions.length ? ping.sessions.map((s) => `[${s.who}] ${s.url}`).join(', ') : 'no page open'}` : `pid ${state.driver.pid} does not answer`);
    if (ping) {
      const adapter = (await ask(state, '/gpu').catch(() => null)) as string | null;
      row(!!adapter, 'WebGPU', adapter ? `adapter: ${adapter}` : 'this Chrome gives no adapter: the game cannot start in it');
    }
  } else row(null, 'browser', 'none (started with --no-browser)');

  const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean).length;
  // The dev server serves the working tree as it is now; this only says whether that moved since `up`.
  row(null, 'revision', `HEAD ${head}${head === state.head ? '' : ` (was ${state.head} at up)`}, ${dirty} uncommitted file(s); the dev server serves the working tree as it stands`);

  for (const [ok, name, detail] of rows) console.log(`${ok === null ? 'note' : ok ? 'ok  ' : 'FAIL'}  ${name.padEnd(19)} ${detail}`);
  const failed = rows.filter(([ok]) => ok === false).length;
  console.log(failed ? `\n${failed} check(s) failed: do not drive this run. Take it down and start again.` : '\nworth driving');
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------- env, down

function env() {
  const s = need();
  console.log(`export OILRIG_URL='${s.base}'`);
  console.log(`export OILRIG_DIR='${s.dir}'`);
  if (s.seed) console.log(`export OILRIG_KEY='${s.seed.key}'`);
}

/** Stops what this run started, and only that: the process it spawned and the processes under it. */
async function stopTree(root: number, mark: string) {
  if (!ours(root, mark)) return;
  const pids = tree(root);
  const left = () => pids.filter(alive);
  const signal = (targets: number[], sig: NodeJS.Signals) => {
    for (const pid of targets) {
      try {
        process.kill(pid, sig);
      } catch {
        // already gone
      }
    }
  };
  // The root stops its own children when asked (scripts/dev.ts, and Playwright for Chrome).
  signal([root], 'SIGTERM');
  for (let i = 0; i < 40 && left().length; i++) await sleep(200);
  if (left().length) signal(left(), 'SIGTERM');
  for (let i = 0; i < 10 && left().length; i++) await sleep(200);
  signal(left(), 'SIGKILL');
}

async function down(given?: State) {
  const state = given ?? load();
  if (!state) die('No run to take down.', 2);
  if (state.driver) {
    await ask(state, '/shutdown').catch(() => {});
    await sleep(300);
    await stopTree(state.driver.pid, '__driver');
  }
  if (state.stack) {
    await stopTree(state.stack.pid, 'scripts/dev.ts');
    for (const port of [state.stack.clientPort, state.stack.serverPort]) {
      if (await listening(port)) console.error(`warning: something still listens on ${port}; it is not a process of this run, so it was left alone.`);
    }
  }
  rmSync(path.join(state.dir, 'scratch'), { recursive: true, force: true });
  if (!state.stoppedAt) {
    state.stoppedAt = new Date().toISOString();
    // The database they opened is gone; no reason to keep them.
    if (state.seed) state.seed = { users: state.seed.users.map((u) => ({ ...u, cookie: '' })), key: '', keyId: state.seed.keyId };
    state.token = '';
    save(state);
    journal(state, 'down');
  }
  if (existsSync(CURRENT) && readFileSync(CURRENT, 'utf8').trim() === state.run) rmSync(CURRENT);
  const kept = readdirSync(state.dir, { recursive: true }).map(String).filter((f) => !/(^|\/)scratch(\/|$)/.test(f)).sort();
  console.log(`run ${state.run} is down. Evidence kept in ${rel(state.dir)}/:\n${kept.map((f) => `  ${f}`).join('\n')}`);
}

// ---------------------------------------------------------------- main

const [command, ...rest] = process.argv.slice(2);
switch (command) {
  case 'up':
    await up(rest);
    break;
  case 'doctor':
    await doctor();
    break;
  case 'browser':
    await browserCommand(rest);
    break;
  case 'api':
    await api(rest);
    break;
  case 'env':
    env();
    break;
  case 'down':
    await down();
    break;
  case '__driver':
    await driver(rest[0], rest.includes('--headed'));
    break;
  default:
    die('verify.ts up | doctor | browser <action> … | api <METHOD> <path> [json] | env | down   (see .claude/skills/verify-oilrig/SKILL.md)', 2);
}
