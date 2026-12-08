---
name: verify-oilrig
description: Starts an Oilrig of its own (the dev server on free ports with an empty database) and drives it the way a person and an AI agent do, in headless Chrome with WebGPU and over the REST/SSE/MCP API, keeping screenshots, page structure, console and server logs as evidence. Use when a change has to be proven in the running game and tests are not enough, after editing the client's interface or rendering, the world's behaviour, accounts or the agents' API, and when asked to verify, demo, reproduce or screenshot something in the game.
---

# Verify Oilrig in the running app

Oilrig has two surfaces a user touches: the **game in a browser** (WebGPU, signed in, pointer locked,
played with keys and mouse) and the **agents' API** (`/api/v1` REST and SSE, `/mcp`), which puts
avatars in the same world. This skill starts one Oilrig for the run, drives both surfaces, and
keeps what it saw. `features/README.md` is the map of what to drive; read it before a proof.

One helper does everything. Shell variables do not last from one command to the next, so begin
each command with:

```bash
V=.claude/skills/verify-oilrig/scripts/verify.ts
```

## Which tool for which question

| Question | Use |
|---|---|
| Does this behaviour work in the running game or API? | This skill |
| Did a rendering change break a preset, or cost frames? | `pnpm test:render`, `pnpm bench` (CLAUDE.md). Two tests of `test:render` take the real mouse pointer |
| Is a deployment healthy? | `SMOKE_URL=https://… pnpm smoke` |
| A quick look at a fixed scene on the person's own server | `up --attach` below, or the Browser pane with `preview_start { name: "running" }` |

In a cloud session there is no GPU: `$V up --no-browser` and the `api` command work, the browser
half does not. Say so in the report; do not report browser journeys as run.

## Launch

```bash
$V up
```

About 5 seconds on a warm machine. It starts `node scripts/dev.ts` (the repo's `pnpm dev`: the Node
server and Vite) on two free ports with `DATA_DIR` in the run's `scratch/` and `ALLOW_SIGNUPS=true`,
everything else as deployed, then waits until all of this is true:

1. `/healthz` answers through Vite's proxy.
2. Two accounts exist, signed up through `/auth/signup`: `verifier` ("Verifier") and `second`
   ("Second"), password `harbour lights 2026`.
3. `verifier` has an API key named `verify`, and `GET /api/v1/world` answers it, which builds the
   world (colliders and navmesh) for the first time.
4. A headless Chrome (the installed one, with the WebGPU flags of `playwright.config.ts`) has
   loaded `/?offline&q=low` and the world has rendered frames in it.

`up` prints the URL and the evidence directory, `output/verify/<run>/` (gitignored). Options:

| Option | For |
|---|---|
| `--env KEY=VALUE` (repeatable) | Any server variable of README "Configuration": `--env DRONE_STAY_MINUTES=1 --env DRONE_AWAY_MINUTES=1`, `--env WEATHER_SEED=5` |
| `--no-browser` | API work only, and cloud sessions |
| `--headed` | A visible Chrome window, when the person wants to watch. The pointer is still not taken |
| `--run <name>` | A name for the evidence directory instead of the date and time |
| `--attach <url>` | Drive a server this run did not start (below) |

**The person's own server.** While something answers on 5173, `up` refuses: CLAUDE.md says to use
their server and start no other unasked. Then either

- `$V up --attach http://localhost:5173` starts only the browser and drives their server.
  It opens the game only with `?offline` (which touches nothing shared) and static pages
  (`/map.html`, `/viewer.html`); `api` is refused. Do not sign in or sign up there. Enough for
  `features/fixed-scenes.md` and `features/platform-map.md`, and for the offline entry of other features.
- `$V up --beside` starts this run's own server next to theirs. Pass it only after the person
  has said so in this conversation.

One run is current at a time; `up` refuses while it is still up. A second run beside it:
prefix every command with `OILRIG_VERIFY_RUN=<name>`.

What changes under a running instance:

- An edit under `apps/server/src` or `packages/shared/src` restarts the server. Everyone aboard is
  dropped and agents are gone; accounts, keys, chat, time and weather stay (they are in the database).
- An edit to a client file reloads every open page: a session that was aboard is back on the start
  screen, signed in. Come aboard again.

## Doctor

```bash
$V doctor
```

Read-only, exit status 0 when the run is worth driving. Run it first whenever anything looks off
(a command hangs, a page is blank, a request is refused), and before a proof. It checks that the
dev server process is the one this run started, that both ports are held by that process tree and
no other, `/healthz`, the seeded account's session, the seeded key (asking for the world, which
builds it if it had paused), that Chrome answers and gives a WebGPU adapter, and it notes whether
`HEAD` moved since `up`. Any `FAIL`: `$V down`, then `$V up`. Do not drive a failing run.

## Drive

### The browser

```bash
$V browser [--as <who>] <action> …
```

`--as <who>` picks a browser session with cookies of its own (default `a`); a new name is a new
person at a new machine. Two accounts aboard at once: `a` signs in as `verifier`, `--as b` as `second`.

| Action | Does |
|---|---|
| `goto <path>` | Opens a path of the run's URL. For the game (`/`), returns once frames advance; fails with the page's own message if it cannot start. `--no-wait` skips that |
| `click <what>` | Clicks |
| `fill <what> <value>` | Types into a field; sets a slider (`fill --label 'Time of day' 18.5`) |
| `press <key>` | One key press, by code: `Escape`, `Enter`, `KeyT`, `KeyE`, `KeyV`, `F3`, `Space`. `--times <n>` repeats |
| `hold <key[+key]> <ms>` | Holds keys down for a time: `hold KeyW 2500` walks, `hold ShiftLeft+KeyW 2000` runs |
| `keydown <key>`, `keyup <key>` | Holds a key across other commands: `keydown Tab`, read who is aboard, `keyup Tab` |
| `type <text>` | Types into whatever has focus (the chat box, once `press KeyT` opened it) |
| `look <dx> <dy>` | Moves the mouse while the pointer is locked. 714 to the right is a quarter turn at the default sensitivity |
| `eval <expression>` | Evaluates JavaScript in the page and prints the result (`await` works) |
| `wait <expression>` | Waits until the expression is true (`--timeout <ms>`, default 30 s) |
| `text <what>`, `visible <what>`, `count <what>` | Reads the page |
| `aria [<what>] [--out <name>]` | The accessibility tree as text; `--out` keeps it as `<name>.aria.txt` |
| `shot <name>` | A screenshot of the page as the person sees it, `<name>.png`. `--of <css>` for one element |
| `console [--errors] [--all]` | What the page logged since the last call |
| `resize <w> <h>`, `url`, `close` | The viewport (1280×720 to start), the address, end the session |

`<what>` is, in order of preference: `--role <role> --name <name>` (add `--exact` when a name is
part of another, as `Leave` is), `--label <label>`, `--text <text>`, or a CSS selector. `--frame <css>`
looks inside an iframe (the in-game map: `--frame 'iframe[title="Platform map"]'`).

The handles that recur, all from the game's own markup:

| Where | Handle |
|---|---|
| Start screen | `#oh-user`, `#oh-pass`, buttons `Sign in`, `Come aboard`, `Sign out`; `.oh-join__who` (who is signed in), `.oh-join__status` (what happened last) |
| Menu (Esc) | `navigation "Menu"` (`.oh-rail`): buttons `Back to the world`, `Account`, `Time & weather`, `Settings`, `Performance`, `Controls`, `Platform map`, `Leave` |
| A menu section | `region "<its title>"`, closed by button `Close <its title>` |
| Confirmation | `.oh-dialog` (an `alertdialog`), with its two buttons |
| Chat | `.oh-chat__log` (role `log`), the field `--label 'Chat message'` |
| Who is aboard | `.oh-aboard`, shown while Tab is held (`keydown Tab` … `keyup Tab`) |
| HUD | `.oh-status` (clock, weather, wind, seas), `.oh-prompt` (what E would do) |

**Pointer lock is emulated.** A real lock moves the machine's real mouse pointer, headless or not,
so each page gets a pretend one: the same API and events, Esc ends it and the page never sees that
key press (as in Chrome), and `look` supplies the movement. So the game behaves as it does for a
person: aboard with the pointer locked and the menu closed, Esc for the menu, `Back to the world`
to lock again. What this cannot prove is that a browser grants the lock. Only the last two tests
of `pnpm test:render` do, and they take the person's pointer: ask first.

**Reading state.** `window.__oilrig` is the page's own handle for checks (the Playwright specs use
it): `ui.joined`, `stats.frames`, `player.feet.toArray()`, `controls.locked`, `controls.yaw`,
`weatherMode()`, `droneState()`, `crew()`, `liftState()`, `[...avatars.avatars.keys()]` (the others
aboard), `perf.report()`. Read with it. Acting through it (`interact(id)`, `player.teleport(…)`,
`avatars.add(…)`) is not the user's path and proves nothing about it.

### The API

```bash
$V api <METHOD> <path> [json]
```

Sends the seeded key as a bearer token. A path is under `/api/v1` unless it starts with `/api`,
`/auth`, `/mcp` or `/healthz`. Prints the status and the body; exit status 1 on 400 and above.

```bash
$V api GET /world
```

```bash
$V api POST /avatars '{"name":"Scout","place":"terrace"}'
```

```bash
$V api GET /events --stream 6
```

`--stream <seconds>` reads an event stream for that long and prints what came. `--expect <status>`
makes a refusal the expected answer (`$V api GET /world --no-key --expect 401`); `--key <key>` sends
another key. For anything else (`curl`, the MCP client, `pnpm smoke`), `eval "$($V env)"` sets
`OILRIG_URL`, `OILRIG_KEY` and `OILRIG_DIR` in that shell command:

```bash
eval "$($V env)"; SMOKE_URL=$OILRIG_URL node scripts/smoke.ts
```

## Evidence

Everything is in `output/verify/<run>/`, and `down` leaves it there:

| File | What |
|---|---|
| `journal.md` | Every `browser` and `api` command of the run with its result, in order, written as it happens |
| `console.log` | Every console line and uncaught error of every page |
| `server.log` | The dev server's output (the server's own lines, Vite's, a `[refused]` line) |
| `<name>.png`, `<name>.aria.txt` | What `shot` and `aria --out` captured; a name may have folders (`shot weather/02-fog`) |
| `state.json` | Ports, revision at `up`, when it went down |

A proof is not a final screenshot. For each feature driven:

- **Take the user's path.** Click, type and press what a person does, or call the API an agent
  calls. No `__oilrig` setters, no direct database edits, no request a page would not make.
- **Capture the action and the state it left**: a `shot` or `aria --out` before and after, named
  in order (`01-…`, `02-…`). The journal already holds the commands.
- **Check the side effect from a second view**: what `$V api GET /world` (or `/chat`, or an event
  stream) says, what a second person (`--as b`) sees, a line in `server.log`. A change that only
  the acting page shows has not been shown to reach the server.
- **End with `$V browser console --errors`** for each session used. An error there is a finding,
  even when the journey passed.
- **Cover the entry points the map lists.** A feature proven through one of them is proven for
  that one; name the others as not driven.
- A step that cannot be reached is reported as failed or not run, with the command tried and what
  was missing. Never swap in an easier step and report the feature.

Name the run directory in the report, and link the pictures that carry the claim.

## Cleanup

```bash
$V down
```

Stops the dev server and Chrome this run started (by process id and their children, checked to
still be the same processes; nothing is killed by name), deletes `scratch/` (the database), blanks
the key and session in `state.json`, and lists the evidence it kept. Run it after every run, a
failed one too; a failed `up` does it itself. `server.log` ends with
`ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL`: that is Vite being stopped, not a failure.

Old runs are only evidence. Remove one with `rm -r output/verify/<run>` once nobody needs it.

## Helpers

`scripts/verify.ts` is the only one. It runs under Node directly, as the repo's `scripts/*.ts` do,
and needs nothing installed beyond the repo's dependencies and Google Chrome.

```bash
$V up [--no-browser] [--headed] [--beside] [--attach <url>] [--run <name>] [--env KEY=VALUE]…
$V doctor
$V browser [--as <who>] <action> …
$V api <METHOD> <path> [json] [--expect <status>] [--no-key] [--key <key>] [--stream <seconds>]
$V env
$V down
```

When the game's markup changes and a handle in this file or in `features/` stops matching, fix
the file in the same change: `$V browser aria` shows the current names.
