# Testing Patterns

Verified on 2026-12-15 at commit `4bd0048` (focus: MCP server implementation). Earlier full Vitest run on 2026-12-06 at `81739b3`: 27 files, 235 tests, all passed, 46.7 s. [TODO] Re-run `pnpm vitest run` outside the sandboxed network environment (loopback `127.0.0.1`/`::1` connect is blocked with `EPERM` in sandboxed runs).

## Core Sections (Required)

### 1) Test Stack and Commands

- Primary test framework: Vitest 5.1.1 (projects `unit` and `server`, `pool: 'forks'`); Playwright 1.65.1 for browser suites.
- Assertion/mocking tools: Vitest `expect`; no mocking library in use. `@modelcontextprotocol/client` and `ws` act as real clients in server tests.
- Commands:

```bash
pnpm test                    # all Vitest projects
pnpm test:unit               # vitest run --project unit
pnpm test:server             # vitest run --project server
pnpm vitest run --project unit tests/unit/weather.test.ts -t "physical bounds"   # one test
pnpm verify:auth             # scripts/verify-auth.ts: every interleaving of the /auth code
pnpm check                   # rules, boundaries, types, tests, auth and isolated model and Studio checks
pnpm test:render             # Playwright: every quality preset renders without errors
pnpm test:auth               # Playwright: accounts end to end
pnpm exec playwright test tests/e2e/map.spec.ts            # no package script
pnpm test:studio             # independent editor and game integration
pnpm perf | pnpm trace | pnpm screenshots | pnpm bench     # measurement, not pass/fail suites
# coverage: [TODO] not configured
```

### 2) Test Layout

- Test file placement pattern: a top-level `tests/` folder, one directory per project; none beside source.
- Naming convention: `tests/unit/<topic>.test.ts` (28 files), `tests/server/<topic>.test.ts` (9 files), `tests/e2e/<topic>.spec.ts` (11 files).
- Setup files and where they run:
  - `tests/server/helpers.ts`: its `beforeAll`/`afterAll` start and stop a real server per test file (port 0, a temp-directory database, `ALLOW_SIGNUPS=true`, `WEATHER_SEED=5`, drone away). Exports `request`, `member`, `createKey`, `restart`, `startTestServer(vars, limits)`.
  - `tests/unit/helpers.ts`: builds the real Rapier world from `getLayout()`, a `CharacterMotor`, and `walk()` through waypoints.
  - `playwright.config.ts`: starts two dev servers (5174 sign-ups open, 5175 closed), each with `DATA_DIR=:memory:`; `PW_BASE_URL` / `PW_CLOSED_URL` point at other servers instead. One worker, installed Chrome with WebGPU flags.
  - Each Vitest project and `tests/e2e` (through the root tsconfig) is type-checked by `pnpm typecheck`.

### 3) Test Scope Matrix

Platform coverage verified on 2026-12-24 at `6f68c5c`. [Package architecture tests](../../tests/unit/package-architecture.test.ts) check the shared dimensions, one static mesh per finish, material ownership and the lift and glass used during probe bakes. [Elevator tests](../../tests/unit/elevator.test.ts) exercise the timeline, gates and passenger movement. [Object viewer tests](../../tests/unit/object-viewer.test.ts) check that each rendered kind remains available in the viewer.

| Scope | Covered? | Typical target | Notes |
|-------|----------|----------------|-------|
| Unit | yes | Shared sims (astronomy, weather, drone, elevator, doors), motor walkability, validation, navigation, perception, chat, gait, interpolation | Behaviour tests against real Rapier and the real `World` with `MemoryWorldStore` |
| Integration | yes | The real server over HTTP and WebSockets: auth, REST/SSE, MCP, private chat, lifecycle, persistence across restart | No mocks; each file has its own server and database |
| Concurrency | yes | `/auth` routes and `Accounts` under every request interleaving, plus mutants proving each check can fail | `scripts/verify-auth.ts`, part of `pnpm check` |
| E2E | yes, local only | Rendering on every quality preset, accounts flow, map page, Design Studio | Needs a GPU; not run in CI or cloud sessions |
| Performance | measured, not gated | `pnpm perf`, `pnpm bench`, `pnpm trace` | Results recorded in `docs/performance.md` and `docs/performance-results.md` |

### 4) Mocking and Isolation Strategy

- Main mocking approach: none. Dependencies are swapped by injection, not mocks: `MemoryWorldStore` for the world's store, `:memory:` or temp-dir SQLite, env vars passed to `serverConfig`. `verify-auth.ts` replaces only the hash functions and the clock, and says so in its header.
- Fake timers: `vi.useFakeTimers` in `tests/unit/snapshots.test.ts`, `riding.test.ts`, `drone.test.ts`.
- Isolation guarantees: Vitest runs files in forked processes; each server test file gets a fresh server and database, removed in `afterAll`. Within a file tests share that server, so uniqueness comes from `uniqueName()` and the rule that a test sets up its own state.
- Common failure mode in tests: a test relying on state left by the one before it (AGENTS.md rule, fixed once in f2d9169; review only). For Playwright: a click on "Come aboard" takes pointer lock and moves the machine's real mouse pointer; the tender views differ by a few pixels run to run.

### 5) Coverage and Quality Signals

- Coverage tool + threshold: [TODO] none configured (no `coverage` key in `vitest.config.ts`, no coverage script).
- Current reported coverage: [TODO] never measured in the repo.
- CI: `.github/workflows/check.yml` runs `pnpm check` and `pnpm build` on PRs and pushes to main (20-minute timeout). Playwright suites are not in CI.
- Known gaps/flaky areas:
  - Browser suites run only by hand on a GPU machine; a rendering regression cannot fail CI.
  - `tests/e2e/map.spec.ts` has no package script and is absent from the README's test section.
  - The client's rendering code has no Node-side tests apart from `tests/unit/audio.test.ts`, `drone-view.test.ts`, `gait.test.ts`, `chat-command.test.ts` and `environment.test.ts`; it is covered by Playwright.
  - MCP-specific gaps: `tests/server/mcp.test.ts` (10 tests), `tests/server/private-chat.test.ts` (6 tests), `tests/server/lifecycle.test.ts` (1 unauthenticated `/mcp` probe check), and `scripts/smoke.ts` cover core tool workflows, auth rejection, dropped `wait_for_events`, unread suffixes, drone boarding, and private chat persistence — but do not test `/mcp` rate-limiting (`429`), malformed JSON-RPC / `415` / `413` responses, `list_places`, elevator button `interact` over MCP, or REST-vs-MCP differential/schema parity (also noted in `docs/audits/2026-12-14-agent-mistake-proofing.md` T5/T6).
  - Timeouts are long (unit 120 s, server 60 s, Playwright 120 s), so a hang is slow to surface.

### 6) Evidence

- `vitest.config.ts`, `playwright.config.ts`, `package.json` scripts
- `tests/server/helpers.ts`, `tests/server/mcp.test.ts`, `tests/server/private-chat.test.ts`, `tests/server/lifecycle.test.ts`, `tests/unit/helpers.ts`, `tests/unit/tsconfig.json`
- `scripts/verify-auth.ts` (header), `scripts/smoke.ts`, `.github/workflows/check.yml`, `docs/audits/2026-12-14-agent-mistake-proofing.md`
- `AGENTS.md` ("Commands", rule table), `README.md`
- Terminal: `ls tests/unit/*.test.ts | wc -l` (28), `ls tests/server/*.test.ts | wc -l` (9), `ls tests/e2e/*.spec.ts | wc -l` (11) (2026-12-15); `pnpm vitest run` (2026-12-06)

## Extended Sections (Optional)

### MCP Server Test Coverage Breakdown

| File | MCP coverage | Client mechanism |
|------|--------------|------------------|
| `tests/server/mcp.test.ts` (10 tests) | 401 without API key; exact 14 tool names + `move_to` schema keys; `join_world` → `move_to` → `say` → `look` → `read_messages` → `leave_world` observed by WS player; `turn`, `walk`, automatic doors, `interact` range check, `get_world_status`; `move_to(wait:false)` + `stop`; `wait_for_events` delivery, timeout, and abort on `leave_world`; dropped HTTP request during `wait_for_events` not advancing cursor; `forAvatar` unread suffix isolation when a second avatar joins mid-call; boarding/leaving drone via `interact`; `recall_drone` + ETA + `already-coming`. | Real `@modelcontextprotocol/client` (`Client` + `StreamableHTTPClientTransport`) + raw `fetch` against `startTestServer` |
| `tests/server/private-chat.test.ts` (6 tests) | Private `say(to)` errors (`unknown-recipient`, self-whisper); unread private suffix on `look` and immediate wakeup of `wait_for_events` even when `types` excludes `chat`; `read_messages` clearing unread; cross-key isolation across SSE, `wait_for_events`, `read_messages`, and `/api/v1/chat`; persistence of unread private messages across `leave_world` + rejoin (case-insensitive) and across full server `restart()`. | Real `@modelcontextprotocol/client` + REST `fetch` + WS `Player` |
| `tests/server/lifecycle.test.ts` (`:51`) | Verifies `POST /mcp` without an API key returns `401` (`unauthorized`) without booting `WorldRuntime`. | Raw `fetch` against cold `startTestServer` |
| `scripts/smoke.ts` (`:152-157`) | Live-deployment smoke check calling `get_world_status` over Streamable HTTP against `SMOKE_URL/mcp`. | `@modelcontextprotocol/client` |
