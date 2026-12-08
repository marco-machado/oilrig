// `node scripts/verify-auth.ts`: runs the real /auth routes and the real `Accounts` class against
// an in-memory database through EVERY order in which a few simultaneous requests can interleave,
// and checks the promises the account code makes in each one.
//
//   node scripts/verify-auth.ts                 all properties
//   node scripts/verify-auth.ts lock evicted    only these
//   node scripts/verify-auth.ts --mutants       proves each check can fail: breaks the code in memory, one way at a time
//   node scripts/verify-auth.ts --break <name> [property…]   one of those broken variants
//
// Exit status: 0 every property held, 1 a property was broken (the order of steps is printed),
// 2 the checker itself no longer fits the code.
//
// How it works. On the server two requests can only swap places where one of them waits for
// something outside JavaScript: reading its body, or a WebCrypto call (the password hash, the
// token hash). Everything between two such waits runs to the end without interruption, the
// database included (`node:sqlite` is synchronous). The checker replaces exactly those waits with
// "gates" it opens itself, one at a time, and repeats the scenario from an empty database once
// for every possible order of openings. If the code ever waits for something that is not a gate,
// or touches the database before its first gate, the run stops with status 2: the checker must
// learn about the new wait before its result means anything.
//
// What is not real: the hash functions (a quick SHA-256 stands in for PBKDF2; their results are
// never what is being checked), the clock (`Date.now()` is a variable, moved only by the "a
// minute passes" step), and the wiring of `keys` that server.ts hands to `authRoutes`, which is
// repeated in `makeEnv` below.

import { AsyncLocalStorage } from 'node:async_hooks';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

// ---------- broken variants of the code, applied in memory when the file is loaded ----------

interface Mutant {
  name: string;
  /** The property that must catch it. */
  breaks: string;
  /** Set when the right answer is not a broken property but the checker refusing to go on (status 2). */
  refuses?: true;
  what: string;
  file: string;
  find: string;
  replace: string;
}

const ACCOUNTS = 'apps/server/src/db/accounts.ts';

const MUTANTS: Mutant[] = [
  {
    name: 'signup-no-recheck',
    breaks: 'signup',
    what: 'signUp does not look again for the names after hashing',
    file: ACCOUNTS,
    find: '    const late = this.taken(o.username, o.displayName);\n    if (late) return late;\n',
    replace: '',
  },
  {
    name: 'signin-no-lock-recheck',
    breaks: 'lock',
    what: 'signIn does not look again for the lock after hashing',
    file: ACCOUNTS,
    find: '    const late = this.locked(r, now);\n    if (late) return late;\n',
    replace: '',
  },
  {
    name: 'signin-stale-row',
    breaks: 'lock',
    what: 'signIn counts the failure against the row it read before hashing',
    file: ACCOUNTS,
    find: '    const r = this.row(userId);\n    if (!r) return BAD_CREDENTIALS;\n    const now = Date.now();',
    replace: '    const r = before;\n    const now = Date.now();',
  },
  {
    name: 'signin-no-password-recheck',
    breaks: 'old-password',
    what: 'signIn does not notice that the password changed while it hashed',
    file: ACCOUNTS,
    find: 'if (!right || r.password !== before.password) {',
    replace: 'if (!right) {',
  },
  {
    name: 'change-keeps-sessions',
    breaks: 'old-password',
    what: "changePassword does not end the account's other sessions",
    file: ACCOUNTS,
    find: "      this.db.run('DELETE FROM sessions WHERE user_id = ? AND hash != ?', userId, keep);\n",
    replace: '',
  },
  {
    name: 'change-no-recheck',
    breaks: 'two-changes',
    what: 'changePassword does not look again at the password after hashing',
    file: ACCOUNTS,
    find: '    if (this.row(userId)?.password !== before.password) return bad;\n',
    replace: '',
  },
  {
    name: 'rename-no-session-recheck',
    breaks: 'evicted',
    what: 'the rename route does not look again for the session after reading its body',
    file: 'apps/server/src/auth/routes.ts',
    find: '    if (!accounts.sessionOpen(session)) return signedOut(c);\n',
    replace: '',
  },
  {
    name: 'key-no-session-recheck',
    breaks: 'evicted',
    what: 'createApiKey does not ask whether the session is still there after hashing',
    file: 'apps/server/src/api/keys.ts',
    find: '  if (!allowed()) return null;\n',
    replace: '',
  },
  {
    name: 'signin-new-wait',
    breaks: 'lock',
    refuses: true,
    what: 'signIn waits for something the checker has no gate for',
    file: ACCOUNTS,
    find: '    const token = base64url(randomBytes(32));\n',
    replace: '    await new Promise((r) => setTimeout(r, 1));\n    const token = base64url(randomBytes(32));\n',
  },
];

class CheckerError extends Error {}

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const [, value] = args.splice(i, 2);
  return value ?? '';
};
const runMutants = args.includes('--mutants');
const breakName = flag('--break');
const only = args.filter((a) => !a.startsWith('--'));

if (breakName !== null) {
  const m = MUTANTS.find((x) => x.name === breakName);
  if (!m) {
    console.error(`No broken variant called "${breakName}". There are: ${MUTANTS.map((x) => x.name).join(', ')}`);
    process.exit(2);
  }
  let applied = false;
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (!url.endsWith(`/${m.file}`) || loaded.source == null) return loaded;
      const source = typeof loaded.source === 'string' ? loaded.source : Buffer.from(loaded.source as Uint8Array).toString('utf8');
      if (source.split(m.find).length !== 2) {
        console.error(`The broken variant "${m.name}" no longer fits ${m.file}: its text was expected exactly once. Update MUTANTS in scripts/verify-auth.ts.`);
        process.exit(2);
      }
      applied = true;
      return { ...loaded, source: source.replace(m.find, () => m.replace) };
    },
  });
  process.on('exit', () => {
    if (!applied) console.error(`The broken variant "${m.name}" was never applied: ${m.file} was not loaded.`);
  });
  console.log(`Broken on purpose (in memory only): ${m.what}.\n`);
}

// ---------- the gates ----------

interface Parked {
  task: number;
  /** What the request is waiting for. */
  kind: string;
  /** Where in the server's code it waits (only when a trace is being recorded). */
  site: string;
  open: () => void;
}

interface Run {
  parked: Parked[];
  /** Whether each task has reached its first gate. */
  gated: boolean[];
  trace: boolean;
  error: string | null;
}

let run: Run | null = null;
const tasks = new AsyncLocalStorage<number>();

const SERVER_SRC = '/apps/server/src/';
/** Helpers whose callers say more than they do. */
const HELPERS = /\b(derive|hashPassword|verifyPassword|sha256Hex|hashKey|body)\b/;

function site() {
  const frames = (new Error().stack ?? '').split('\n').filter((l) => l.includes(SERVER_SRC));
  const frame = frames.find((l) => !HELPERS.test(l)) ?? frames[0];
  const m = frame ? /apps\/server\/src\/(.+?):(\d+):\d+/.exec(frame) : null;
  return m ? `${m[1]}:${m[2]}` : 'unknown';
}

function gate(kind: string): Promise<void> {
  const task = tasks.getStore();
  const r = run;
  if (!r || task === undefined) return Promise.resolve(); // setting a scenario up, or checking it afterwards
  r.gated[task] = true;
  return new Promise<void>((open) => {
    r.parked.push({ task, kind, site: r.trace ? site() : '', open });
  });
}

const sha256 = (...parts: (string | Uint8Array)[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};
const sha256Hex = (text: string) => sha256(text).toString('hex');
const bytes = (b: Buffer) => new Uint8Array(b).buffer;

// The server's only waits besides the request body: password.ts `derive` and keys.ts `sha256Hex`.
const subtle = crypto.subtle as unknown as Record<string, unknown>;
subtle.importKey = (_format: string, raw: Uint8Array) => Promise.resolve(raw);
subtle.deriveBits = (params: { salt: Uint8Array }, key: Uint8Array) => gate('the password hash').then(() => bytes(sha256(params.salt, key)));
subtle.digest = (_algorithm: string, data: Uint8Array) => gate('the token hash').then(() => bytes(sha256(data)));

const T0 = Date.UTC(2026, 0, 1);
let clock = T0;
Date.now = () => clock;

// A request that fails with an exception is answered 500 and logged; the 500 is what the checks see.
console.error = () => {};
Error.stackTraceLimit = 40;

// Imported only now: the gates and any broken variant must be in place before the server's code loads.
const { Accounts } = await import('../apps/server/src/db/accounts.ts');
const { Database } = await import('../apps/server/src/db/database.ts');
const { SqlWorldStore } = await import('../apps/server/src/db/world-store.ts');
const { authRoutes, SESSION_COOKIE } = await import('../apps/server/src/auth/routes.ts');
const { originPolicy } = await import('../apps/server/src/auth/origin.ts');
const { createApiKey } = await import('../apps/server/src/api/keys.ts');
const { verifyPassword } = await import('../apps/server/src/auth/password.ts');
const { AgentError } = await import('../apps/server/src/agents/manager.ts');

// ---------- one server, one database ----------

const ORIGIN = 'http://localhost';

type Db = InstanceType<typeof Database>;

interface Env {
  db: Db;
  app: ReturnType<typeof authRoutes>;
}

function makeEnv(): Env {
  const db = new Database(':memory:');
  const raw = db as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const method of ['get', 'all', 'run', 'exec', 'transaction']) {
    const original = raw[method].bind(db);
    raw[method] = (...a: unknown[]) => {
      const task = tasks.getStore();
      if (run && task !== undefined && !run.gated[task]) run.error ??= 'a request used the database before its first wait, so the order in which requests arrive matters and is not explored';
      return original(...a);
    };
  }
  const store = new SqlWorldStore(db);
  const accounts = new Accounts(db);
  const list = (userId: string) => store.activeKeys(userId).map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, ratePerMinute: k.ratePerMinute, created: k.created, lastUsed: k.lastUsed }));
  const app = authRoutes({
    accounts,
    origin: originPolicy(null),
    signupsOpen: true,
    // As in server.ts (`app.route('/auth', authRoutes({ … }))`).
    keys: {
      list,
      async create(userId, name, allowed) {
        try {
          const k = await createApiKey(store, userId, name, allowed);
          if (!k) return { ok: false, code: 'signed-out', message: 'Sign in first.' };
          return { ok: true, key: k.key, info: list(userId).find((i) => i.id === k.id)! };
        } catch (err) {
          if (err instanceof AgentError) return { ok: false, code: err.code, message: err.message };
          throw err;
        }
      },
      revoke: (userId, keyId) => store.revokeApiKey(userId, keyId),
    },
    renamed() {},
  });
  return { db, app };
}

interface Reply {
  status: number;
  /** The Cookie header a browser would send after this answer, if it set a session. */
  cookie: string | null;
  /** The SHA-256 of that session's token: its row in `sessions`. */
  session: string | null;
}

/** One request to /auth. Reading its JSON body is a wait, as it is on the server. */
async function call(env: Env, method: string, path: string, o: { cookie?: string | null; json?: unknown } = {}): Promise<Reply> {
  const headers = new Headers({ origin: ORIGIN });
  if (o.cookie) headers.set('cookie', o.cookie);
  const req = new Request(ORIGIN + path, { method, headers });
  if (o.json !== undefined) {
    const text = JSON.stringify(o.json);
    Object.defineProperty(req, 'text', { value: () => gate('its body').then(() => text) });
  }
  const res = await env.app.request(req);
  const set = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`) && !c.startsWith(`${SESSION_COOKIE}=;`));
  const value = set ? decodeURIComponent(set.slice(SESSION_COOKIE.length + 1).split(';')[0]) : null;
  const token = value?.split('.')[1] ?? null;
  return { status: res.status, cookie: value ? `${SESSION_COOKIE}=${value}` : null, session: token ? sha256Hex(token) : null };
}

interface Snap {
  clock: number;
  users: number;
  /** The account every scenario is about (username `ana`), once it exists. */
  failures: number;
  lockedUntil: number;
  password: string;
  sessions: Set<string>;
}

function snap(env: Env): Snap {
  const u = env.db.get<{ failures: number; locked_until: number; password: string }>("SELECT failures, locked_until, password FROM users WHERE username = 'ana'");
  return {
    clock,
    users: env.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')!.n,
    failures: u?.failures ?? 0,
    lockedUntil: u?.locked_until ?? 0,
    password: u?.password ?? '',
    sessions: new Set(env.db.all<{ hash: string }>('SELECT hash FROM sessions').map((r) => r.hash)),
  };
}

const locked = (s: Snap) => s.lockedUntil > s.clock;

// ---------- scenarios ----------

interface Op<C> {
  name: string;
  run(env: Env, ctx: C): Promise<Reply>;
}

interface Outcome<C> {
  env: Env;
  ctx: C;
  replies: Reply[];
  /** The step in which each request finished: what it decided on is `snaps[last[i]]`. */
  last: number[];
  /** `snaps[s]` is the database just before step `s`; the last one is the end. */
  snaps: Snap[];
}

interface Scenario<C> {
  id: string;
  promise: string;
  harm: string;
  setup(env: Env): Promise<C>;
  ops: Op<C>[];
  /** A sentence saying what went wrong, or null. */
  check(o: Outcome<C>): string | null | Promise<string | null>;
}

const OLD = 'old password';
const NEW = 'new password';
const WRONG = 'wrong password';
/** `MAX_FAILURES` and `LOCK_MS` in accounts.ts (not exported). `lock`'s setup notices if the first one changes. */
const MAX_FAILURES = 5;
const LOCK_MS = 60_000;

async function must(reply: Promise<Reply>, status: number, what: string) {
  const r = await reply;
  if (r.status !== status) throw new CheckerError(`Setting up: ${what} was answered ${r.status}, not ${status}.`);
  return r;
}

const signUp = (env: Env, username: string, displayName: string) => call(env, 'POST', '/signup', { json: { username, displayName, password: OLD } });
const signIn = (env: Env, password: string) => call(env, 'POST', '/signin', { json: { username: 'ana', password } });
const changePassword = (env: Env, cookie: string | null, next: string) => call(env, 'POST', '/password', { cookie, json: { current: OLD, password: next } });

/** Ana, signed in twice (two browsers). */
async function anaTwice(env: Env) {
  const first = await must(signUp(env, 'ana', 'Ana'), 201, 'signing Ana up');
  const second = await must(signIn(env, OLD), 200, 'signing Ana in again');
  return { first, second };
}

const scenario = <C>(s: Scenario<C>) => s as Scenario<unknown>;

const SCENARIOS = [
  scenario<null>({
    id: 'signup',
    promise: 'Of sign-ups made at once for the same username or the same display name, exactly one gets the account and the others are told the name is taken.',
    harm: 'Two accounts would share a name, or a sign-up would fail with a server error and leave someone unsure whether the account exists.',
    setup: async () => null,
    ops: [
      { name: 'sign up ana / "Ana"', run: (env) => signUp(env, 'ana', 'Ana') },
      { name: 'sign up ana / "Bea"', run: (env) => signUp(env, 'ana', 'Bea') },
      { name: 'sign up cai / "ＡＮＡ"', run: (env) => signUp(env, 'cai', 'ＡＮＡ') },
    ],
    check({ replies, snaps }) {
      const end = snaps[snaps.length - 1];
      const [a, b, c] = replies.map((r) => r.status === 201);
      const odd = replies.find((r) => r.status !== 201 && r.status !== 409);
      if (odd) return `a sign-up was answered ${odd.status}, neither "created" nor "taken"`;
      if (a && b) return 'two accounts got the username ana';
      if (a && c) return 'two accounts got the display name Ana';
      if (!a && !b && !c) return 'nobody got an account';
      if (end.users !== replies.filter((r) => r.status === 201).length) return `${end.users} accounts exist, but ${replies.filter((r) => r.status === 201).length} sign-ups were told "created"`;
      if (replies.some((r) => r.status === 201 && !(r.session && end.sessions.has(r.session)))) return 'a new account was not signed in';
      return null;
    },
  }),

  scenario<null>({
    id: 'lock',
    promise: `After ${MAX_FAILURES} wrong passwords in a row the account is locked, and until the lock runs out every sign-in is refused without being judged, the right password included.`,
    harm: 'Someone guessing passwords with many requests at once would get more answers than the lock allows, or learn the password from a request the lock should have refused.',
    async setup(env) {
      await must(signUp(env, 'ana', 'Ana'), 201, 'signing Ana up');
      for (let i = 1; i < MAX_FAILURES; i++) await must(signIn(env, WRONG), 401, `wrong password ${i}`);
      const s = snap(env);
      if (s.failures !== MAX_FAILURES - 1 || locked(s)) throw new CheckerError(`Setting up: after ${MAX_FAILURES - 1} wrong passwords the account has ${s.failures} failures${locked(s) ? ' and is locked' : ''}. Did MAX_FAILURES change in accounts.ts?`);
      return null;
    },
    ops: [
      { name: 'sign in, wrong password (A)', run: (env) => signIn(env, WRONG) },
      { name: 'sign in, wrong password (B)', run: (env) => signIn(env, WRONG) },
      { name: 'sign in, right password', run: (env) => signIn(env, OLD) },
      {
        name: 'a minute passes',
        async run() {
          await gate('the clock');
          clock += LOCK_MS;
          return { status: 0, cookie: null, session: null };
        },
      },
    ],
    check({ replies, last, snaps }) {
      for (let i = 0; i < 3; i++) {
        const at = snaps[last[i]];
        const want = locked(at) ? 429 : i === 2 ? 200 : 401;
        if (replies[i].status !== want) {
          return locked(at)
            ? `"${this.ops[i].name}" was answered ${replies[i].status} while the account was locked (it should be refused with 429)`
            : `"${this.ops[i].name}" was answered ${replies[i].status} with the account not locked (expected ${want})`;
        }
        if (i < 2 && replies[i].status === 401 && at.failures === MAX_FAILURES - 1 && !locked(snaps[last[i] + 1])) return `wrong password number ${MAX_FAILURES} in a row did not lock the account`;
      }
      for (let s = 0; s + 1 < snaps.length; s++) {
        if (locked(snaps[s]) && snaps[s + 1].clock === snaps[s].clock && snaps[s + 1].lockedUntil !== snaps[s].lockedUntil) return 'a lock was lifted before its time';
      }
      return null;
    },
  }),

  scenario<{ first: Reply; second: Reply }>({
    id: 'old-password',
    promise: "Once a password change has gone through, the only sessions left are the one that made the change and ones opened with the new password.",
    harm: 'Changing a password to shut someone out would leave them signed in, or let a sign-in with the old password that was already under way finish afterwards.',
    setup: async (env) => {
      const first = await must(signUp(env, 'ana', 'Ana'), 201, 'signing Ana up');
      return { first, second: first };
    },
    ops: [
      { name: 'change password (session 1)', run: (env, c) => changePassword(env, c.first.cookie, NEW) },
      { name: 'sign in, old password', run: (env) => signIn(env, OLD) },
      { name: 'sign in, new password', run: (env) => signIn(env, NEW) },
    ],
    async check({ ctx, replies, snaps }) {
      const end = snaps[snaps.length - 1];
      if (replies[0].status !== 200) return `the password change was answered ${replies[0].status}`;
      if (!(await verifyPassword(NEW, end.password))) return 'the new password is not the stored one';
      const allowed = new Set([ctx.first.session, replies[2].session]);
      if (replies[1].session && end.sessions.has(replies[1].session)) return 'a session opened with the old password is still valid after the change';
      if ([...end.sessions].some((h) => !allowed.has(h))) return 'a session other than the changer\'s and the new password\'s is still valid after the change';
      if (!end.sessions.has(ctx.first.session!)) return 'the session that made the change was ended';
      if (replies[2].status === 200 && !end.sessions.has(replies[2].session!)) return 'a session opened with the new password was ended';
      return null;
    },
  }),

  scenario<{ first: Reply; second: Reply }>({
    id: 'two-changes',
    promise: 'Of two password changes made at once from two sessions, exactly one goes through: its password is the stored one and its session is the only one left.',
    harm: 'Both people would be told their new password was set, and one of them would be locked out of the account without knowing why.',
    setup: anaTwice,
    ops: [
      { name: 'change password to X (session 1)', run: (env, c) => changePassword(env, c.first.cookie, 'password X') },
      { name: 'change password to Y (session 2)', run: (env, c) => changePassword(env, c.second.cookie, 'password Y') },
    ],
    async check({ ctx, replies, snaps }) {
      const end = snaps[snaps.length - 1];
      const won = replies.map((r) => r.status === 200);
      if (won[0] === won[1]) return won[0] ? 'both changes were told they went through' : `neither change went through (${replies[0].status}, ${replies[1].status})`;
      const loser = replies[won[0] ? 1 : 0].status;
      if (loser !== 403 && loser !== 401) return `the change that lost was answered ${loser}`;
      if (!(await verifyPassword(won[0] ? 'password X' : 'password Y', end.password))) return "the stored password is not the winner's";
      const keep = (won[0] ? ctx.first : ctx.second).session!;
      if (end.sessions.size !== 1 || !end.sessions.has(keep)) return "the sessions left are not exactly the winner's";
      return null;
    },
  }),

  scenario<{ first: Reply; second: Reply }>({
    id: 'evicted',
    promise: 'A request made with a session that a password change has already ended changes nothing.',
    harm: 'Someone who was just shut out by a password change could still rename the account or create an API key, which keeps working after the change, with a request they had started earlier.',
    setup: anaTwice,
    ops: [
      { name: 'change password (session 1)', run: (env, c) => changePassword(env, c.first.cookie, NEW) },
      { name: 'rename to "Mallory" (session 2)', run: (env, c) => call(env, 'PATCH', '/me', { cookie: c.second.cookie, json: { displayName: 'Mallory' } }) },
      { name: 'create an API key (session 2)', run: (env, c) => call(env, 'POST', '/keys', { cookie: c.second.cookie, json: { name: 'mine' } }) },
    ],
    check({ ctx, replies, last, snaps }) {
      if (replies[0].status !== 200) return `the password change was answered ${replies[0].status}`;
      for (const [i, done, did] of [[1, 200, 'renamed the account'], [2, 201, 'created an API key']] as const) {
        if (replies[i].status === done && !snaps[last[i]].sessions.has(ctx.second.session!)) return `session 2 ${did} after the password change had ended it`;
      }
      return null;
    },
  }),
];

// ---------- every order ----------

const drain = () => new Promise<void>((r) => setImmediate(r));

interface Step {
  task: number;
  kind: string;
  site: string;
}

interface Result {
  choices: number[];
  widths: number[];
  steps: Step[];
  replies: Reply[];
  violation: string | null;
}

/** Runs a scenario once. `prefix` says which waiting request goes next at each step; past its end, the first one. */
async function once(sc: Scenario<unknown>, prefix: number[], trace: boolean): Promise<Result> {
  clock = T0;
  const env = makeEnv();
  const ctx = await sc.setup(env);
  const n = sc.ops.length;
  const r: Run = { parked: [], gated: new Array<boolean>(n).fill(false), trace, error: null };
  const replies = new Array<Reply | undefined>(n);
  const last = new Array<number>(n).fill(0);
  const steps: Step[] = [];
  const snaps: Snap[] = [];
  const choices: number[] = [];
  const widths: number[] = [];
  let failed: unknown = null;
  run = r;
  try {
    sc.ops.forEach((op, i) => {
      tasks.run(i, () => {
        void (async () => op.run(env, ctx))().then(
          (reply) => {
            replies[i] = reply;
            last[i] = Math.max(0, steps.length - 1);
          },
          (err) => {
            failed ??= err;
          },
        );
      });
    });
    await drain();
    while (r.parked.length > 0) {
      if (failed) throw failed;
      if (r.error) throw new CheckerError(r.error);
      r.parked.sort((a, b) => a.task - b.task);
      const k = prefix[steps.length] ?? 0;
      const g = r.parked[k];
      if (!g) throw new CheckerError('A replayed order did not meet the same waits: the scenario is not deterministic.');
      snaps.push(snap(env));
      r.parked.splice(k, 1);
      steps.push({ task: g.task, kind: g.kind, site: g.site });
      widths.push(r.parked.length + 1);
      choices.push(k);
      g.open();
      await drain();
      if (replies[g.task] === undefined && !failed && !r.parked.some((p) => p.task === g.task)) {
        throw new CheckerError(`"${sc.ops[g.task].name}" is waiting for something the checker does not control (after ${g.kind}). A new await on I/O needs a gate in scripts/verify-auth.ts.`);
      }
    }
    if (failed) throw failed;
    if (r.error) throw new CheckerError(r.error);
    if (replies.some((x) => x === undefined)) throw new CheckerError('A request never finished.');
    snaps.push(snap(env));
  } finally {
    run = null;
  }
  const violation = await sc.check({ env, ctx, replies: replies as Reply[], last, snaps });
  env.db.close();
  return { choices, widths, steps, replies: replies as Reply[], violation };
}

async function explore(sc: Scenario<unknown>) {
  let prefix: number[] = [];
  let orders = 0;
  for (;;) {
    const r = await once(sc, prefix, false);
    orders++;
    if (r.violation) return { orders, failure: await once(sc, r.choices, true) };
    let i = r.choices.length - 1;
    while (i >= 0 && r.choices[i] + 1 >= r.widths[i]) i--;
    if (i < 0) return { orders, failure: null };
    prefix = [...r.choices.slice(0, i), r.choices[i] + 1];
  }
}

function wrap(text: string, indent: string) {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && (line + word).length > 96) {
      out.push(indent + line.trimEnd());
      line = '';
    }
    line += `${word} `;
  }
  if (line) out.push(indent + line.trimEnd());
  return out.join('\n');
}

async function main() {
  const chosen = SCENARIOS.filter((s) => only.length === 0 || only.includes(s.id));
  const unknown = only.filter((id) => !SCENARIOS.some((s) => s.id === id));
  if (unknown.length > 0 || chosen.length === 0) throw new CheckerError(`No property called ${unknown.join(', ') || '(none)'}. There are: ${SCENARIOS.map((s) => s.id).join(', ')}`);
  let broken = 0;
  const started = performance.now();
  for (const sc of chosen) {
    const { orders, failure } = await explore(sc);
    if (!failure) {
      console.log(`PASS  ${sc.id}  (${orders} orders of ${sc.ops.length} requests)`);
      console.log(`${wrap(sc.promise, '      ')}\n`);
      continue;
    }
    broken++;
    console.log(`FAIL  ${sc.id}  (order ${orders} of those tried)`);
    console.log(wrap(sc.promise, '      '));
    console.log(wrap(`Broken: ${failure.violation}.`, '      '));
    console.log(wrap(`Why it matters: ${sc.harm}`, '      '));
    console.log('      The order of steps (each runs without interruption up to its request\'s next wait):');
    failure.steps.forEach((s, i) => {
      const lastOf = failure.steps.findLastIndex((x) => x.task === s.task) === i;
      const reply = failure.replies[s.task];
      const answered = lastOf ? `  ->  ${reply.status === 0 ? 'done' : `answered ${reply.status}`}` : '';
      console.log(`      ${String(i + 1).padStart(2)}. ${sc.ops[s.task].name}: goes on after ${s.kind}${s.site === 'unknown' ? '' : `, from ${s.site}`}${answered}`);
    });
    console.log('');
  }
  console.log(`${chosen.length - broken} of ${chosen.length} properties held  (${((performance.now() - started) / 1000).toFixed(1)} s)`);
  return broken > 0 ? 1 : 0;
}

function mutants() {
  const script = fileURLToPath(import.meta.url);
  let missed = 0;
  for (const m of MUTANTS) {
    const r = spawnSync(process.execPath, [script, '--break', m.name, m.breaks], { encoding: 'utf8' });
    const caught = m.refuses ? r.status === 2 && r.stdout.includes('CHECKER ERROR') : r.status === 1 && r.stdout.includes(`FAIL  ${m.breaks}`);
    if (!caught) missed++;
    console.log(`${caught ? 'caught' : 'MISSED'}  ${m.name}: ${m.what}  ->  ${m.refuses ? 'the checker stops' : m.breaks}`);
    if (!caught) console.log(`${r.stdout}${r.stderr}`.replace(/^/gm, '        '));
  }
  console.log(`\n${MUTANTS.length - missed} of ${MUTANTS.length} broken variants were caught`);
  return missed > 0 ? 2 : 0;
}

try {
  process.exitCode = runMutants ? mutants() : await main();
} catch (err) {
  console.log(err instanceof CheckerError ? `CHECKER ERROR  ${err.message}` : err);
  process.exitCode = 2;
}
