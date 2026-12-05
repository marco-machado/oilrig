---
name: verify-auth-races
description: Checks the account code (sign-up, sign-in and its lock, sessions, password changes, API key creation from the Account panel) against every order in which simultaneous requests can interleave at its awaits. Use after any change to apps/server/src/db/accounts.ts, auth/routes.ts, auth/password.ts, api/keys.ts or db/database.ts, when adding an /auth route or an await to one, and when asked whether a race in accounts or sessions is possible.
---

# Verify the account code against request races

`apps/server/src/db/accounts.ts` promises that requests arriving at once cannot slip between its
awaits: each method hashes first, then reads the rows again and writes without awaiting. Tests
send one request at a time, so they never reach the orders that break this. This check reaches
all of them, for a few requests at a time.

## Run it

```bash
node scripts/verify-auth.ts              # all five properties, about 15 s
node scripts/verify-auth.ts lock         # one property (ids below)
node scripts/verify-auth.ts --mutants    # proves the checks can fail, about 5 s; expect "9 of 9"
```

Nothing is installed and nothing is served: it needs only Node and the repo's dependencies, and
uses an in-memory database. It does not touch the dev server or `apps/server/data`.

Exit status 0: every property held. 1: a property is broken and the order of steps is printed.
2: the checker no longer fits the code (see "CHECKER ERROR" below).

## When a change needs it

Run it when the diff touches any of these (the coverage record):

| Code | What the check relies on |
| --- | --- |
| `apps/server/src/db/accounts.ts`, whole file | The subject. Every `await` in it is a place where requests swap. |
| `apps/server/src/auth/routes.ts`, whole file | Run for real through `authRoutes(...)`. The session check (`requireUser`, `currentSession`) and `body()` are waits too. A handler that awaits and then writes asks `accounts.sessionOpen` again just before the write. |
| `apps/server/src/auth/password.ts` `derive` | Its two WebCrypto calls are replaced: `importKey` returns at once, `deriveBits` is a gate. |
| `apps/server/src/api/keys.ts` `sha256Hex`, `createApiKey` | `crypto.subtle.digest` is a gate. `createApiKey` runs for real. |
| `apps/server/src/db/database.ts` | Every call must stay synchronous: that is why the code between two waits is one indivisible step. |
| `apps/server/src/db/world-store.ts`, the API key methods | Run for real. |
| `apps/server/src/server.ts`, the `keys:` object passed to `authRoutes` | Copied into `makeEnv` in the script. Change both together. |
| `MAX_FAILURES`, `LOCK_MS` in `accounts.ts` | Repeated in the script (they are not exported). |
| The `nameAboard` hook of `Accounts` (set in `server.ts`) | Not exercised: the script builds `Accounts` without it, so nobody is ever aboard. It must stay synchronous, so that asking it adds no wait. |

Last confirmed against the code at commit `7f35ed7`. If `git log 7f35ed7.. -- <those paths>`
shows commits and nobody has moved this line, the check may describe older code: read the diff against the table before trusting a pass. Move
the commit forward only after you have run the check and confirmed that the table and the
scenarios still describe the code at the new commit.

## What it checks

Each property is checked in every order of its requests' steps. A step is what one request does
between two waits (its body arriving, a password hash, a token hash).

| id | Promise | Requests explored together | Orders |
| --- | --- | --- | --- |
| `signup` | Of sign-ups made at once for the same username or display name, exactly one gets the account; the others are told "taken" (never a 500). | 3 sign-ups: two share a username, two share a display name that differs only in character width | 1,722 |
| `lock` | After 5 wrong passwords in a row the account is locked, and until the lock runs out every sign-in is refused unjudged, the right password included. A lock is never lifted early. | An account with 4 failures; 2 wrong sign-ins, 1 right one, and a minute passing | 15,128 |
| `old-password` | After a password change, the only sessions left are the changer's and ones opened with the new password. | The change, a sign-in with the old password, a sign-in with the new one | 9,240 |
| `two-changes` | Of two password changes made at once from two sessions, exactly one goes through, and its password and session are what remain. | 2 changes | 252 |
| `evicted` | A request made with a session that a password change has already ended changes nothing. | The change from session 1; a rename and an API key creation from session 2 | 2,472 |

If the number of orders changes after your edit, the code gained or lost a wait. That is
expected when you meant it and worth a look when you did not.

## What it has found

`evicted` failed on the code at `120eba1`: `requireUser` checked the session once, before the
handler read the request body, so a request from a session that a password change had just
ended could still rename the account or create an API key when its body arrived. The fix is
`Accounts.sessionOpen`, asked without awaiting just before the write (in `PATCH /auth/me`, and
inside `createApiKey` through its `allowed` argument). A new route that reads a body or hashes
and then writes needs the same question, and a request in `evicted` to prove it.

A full run now exits 0. Any `FAIL` is new.

## Reading a failure

A failure prints the promise, what broke, why it matters, and the order of steps, for example:

```
 5. rename to "Mallory" (session 2): goes on after the token hash, from db/accounts.ts:163
 6. change password (session 1): goes on after the token hash, from db/accounts.ts:185  ->  answered 200
 7. rename to "Mallory" (session 2): goes on after its body, from auth/routes.ts:131  ->  answered 200
```

Read each line as: this request's wait at that file and line finished, and the request then ran
without interruption to its next wait or to its answer. Open the lines named and follow the
order by hand. It is a real bug when the printed order is one the server could produce: two
requests, each resuming after a body read or a WebCrypto call. It always is unless the script
models a wait wrongly, so check these before blaming the code:

- **`CHECKER ERROR … waiting for something the checker does not control`**: the code has a new
  `await` on real I/O (a timer, a fetch, a file, another WebCrypto method). Add a gate for it
  beside the three in the script (`subtle.deriveBits`, `subtle.digest`, the request's `text`),
  then run again. Never make the error go away by skipping the wait.
- **`CHECKER ERROR … used the database before its first wait`**: a route now reads or writes
  before any wait, so the order in which requests arrive matters. Give the scenario's requests
  an arrival gate (`await gate('arriving')` at the start of each op's `run`) and say so here.
- **`Setting up: …`**: a scenario's preparation no longer works (for `lock`, usually
  `MAX_FAILURES` changed). Update the constants at the top of the scenarios.
- **`The broken variant … no longer fits`** (from `--mutants`): the line a variant removes was
  reworded. Update its `find` text in `MUTANTS` so it removes the same safeguard again.

## When you change the code on purpose

- **A new `/auth` route, or a new method on `Accounts` that awaits.** Add its requests to the
  scenario whose promise it could break, or add a scenario (`SCENARIOS` in the script): the
  promise and the harm in one plain sentence each, a `setup`, two to four `ops`, and a `check`
  that returns a sentence saying what went wrong. `check` sees every reply, the database before
  every step (`snaps`) and the step in which each request finished (`last`). Keep a scenario
  under about 50,000 orders: the count multiplies with every request and every wait.
- **A new safeguard** (a re-read after an await). Add a variant to `MUTANTS` that removes it and
  names the property that must catch it, then run `--mutants`. A safeguard with no variant that
  fails is unproven.
- **A changed promise** (for example a different lock rule). Change the scenario's `promise`
  and `check` together, and the table above.

After any of these, run both commands, update the tables, and move the sync commit.

## What a pass does not cover

- Only the requests in each scenario, two to four at a time. Five simultaneous sign-ins, or a
  sign-out racing a rename, are not explored.
- Only `/auth` over HTTP. The WebSocket upgrade in `server.ts` (`upgrade`) checks the session
  the same way and then awaits `ensureRuntime()`; it is not run here. Nor is the fact that a
  socket already open stays open when its session ends.
- Not the hashing itself (PBKDF2 and SHA-256 are replaced), not cookies' attributes, not the
  origin check, not the REST/MCP API's key check (`bearerKey`), not time beyond one "a minute
  passes" step.
- One process and one database connection, as deployed. A second server process on the same
  file would add orders this does not see.

`/pstack:maintain-formal-verification-skill` brings this skill back in line when the covered
code changed without the check being rerun.
