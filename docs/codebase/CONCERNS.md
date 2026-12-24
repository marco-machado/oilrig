# Codebase Concerns

Verified on 2026-12-15 at commit `4bd0048` (focus: MCP server implementation; full repo baseline originally verified on 2026-12-06 at `81739b3`, and questions 2, 8, 9 answered on 2026-12-07). Production code contains no `TODO`, `FIXME` or `HACK` markers (scan.py hits on 2026-12-15 were only inside `.claude/skills/acquire-codebase-knowledge/scripts/scan.py`, `.claude/worktrees/`, and `.idea/workspace.xml`).

## Core Sections (Required)

### 1) Top Risks (Prioritized)

| Severity | Concern | Evidence | Impact | Suggested action |
|----------|---------|----------|--------|------------------|
| med | Client code overrides or mirrors private three.js internals and fails silently on upgrade | `apps/client/src/render/stableClusteredLighting.ts`, `world/interiorLight.ts`, `packages/models/environment/ocean/src/simulation.ts`; AGENTS.md "Rendering rules" | Wrong lighting, slow cold start or doubled GPU buffers with no error | Follow the upgrade checklist in `docs/startup-shader-compile.md`; run `pnpm test:render` and `pnpm bench count` on every three upgrade |
| med | Rendering regressions cannot fail CI | `.github/workflows/check.yml` comment: Playwright suites need a GPU | A broken render reaches main unless someone runs the suites by hand | Decide on a GPU runner or a pre-merge habit (question 1) |
| med | Single process, state in memory, one SQLite file | `apps/server/src/world/runtime.ts`, `api/keys.ts` `RateLimiter`, `db/database.ts` | No horizontal scaling; a restart drops everyone aboard; the volume is the only copy of the data | Automate a backup of `/data`; accept the single-instance limit explicitly |
| med | Invariants enforced by review only | AGENTS.md rule table rows with "Nothing" (store before memory, test independence, light `intensity` only) | The same mistakes can recur (the table cites e313131, cbf6a96, f2d9169) | Enforce per AGENTS.md's own rule: architecture, then types, then `check.ts` or a test |
| med | REST and MCP input validation, parameter exposure, and error detail can drift | `apps/server/src/api/mcp.ts:41,69,115,131,180,215,230`, `api/rest.ts:32,149,229`, `tests/server/mcp.test.ts:50-54`; `docs/audits/2026-12-14-agent-mistake-proofing.md` A2/T5 | Changing `NET.nameMaxLength` or `NET.chatMaxLength`, or adding an `Action`, can silently desync MCP vs REST; MCP hides `AgentError.code` and `timeoutSeconds` | Share name/chat/query schemas in `api/schemas.ts`, derive MCP tool parity checks from `Action.options`, and decide whether MCP should expose `timeoutSeconds` / structured error codes (questions 10–11) |
| low | A `check-allow` exception expires on 2027-01-31 | `formerAgentId` in `apps/server/src/agents/manager.ts` | `pnpm check` fails from 2027-02-01 until the function is removed | Remove `formerAgentId` and its call in `spawn` by then: no line is left under a former id after 30 days |
| low | No HTTP security headers | grep for `Content-Security-Policy`, `X-Frame-Options`, `Strict-Transport`, `secureHeaders` in `apps/server/src`: no matches; the production site's responses carry none either (checked 2026-12-07) | No CSP, clickjacking or HSTS protection unless a proxy adds it | Add Hono's secure-headers middleware or set them in the proxy (question 3) |

### 2) Technical Debt

| Debt item | Why it exists | Where | Risk if ignored | Suggested fix |
|-----------|---------------|-------|-----------------|---------------|
| Unused constant `NET.tickHz` | [TODO] origin unknown | `packages/shared/src/config.ts:25`; grep finds no reader in `apps`, `packages`, `tests` | Suggests a 30 Hz tick that does not exist (agents step at 60 Hz, snapshots at 20 Hz) | Remove it |
| `NET.sessionTtlMs` (10 min) is a player-memory TTL, not the 30-day auth session | Name predates accounts | `packages/shared/src/config.ts:33`, used at `apps/server/src/world/world.ts:346`; auth uses `SESSION_MS` in `db/accounts.ts` | Confusion between the two "sessions" | Rename (for example `placeTtlMs`) |
| Ad hoc schema migration | Small schema, one developer | `apps/server/src/db/world-store.ts` (`PRAGMA table_info` + `ALTER TABLE ADD COLUMN`) | Harder to make a change that is not an added column | Add `PRAGMA user_version` steps when the next non-additive change comes |
| `verify-auth.ts` repeats the `keys` wiring of `server.ts` | The checker needs its own environment | `scripts/verify-auth.ts` header and `makeEnv` | The checker can pass against wiring the server no longer uses | Export the wiring from one place |
| Very large single files | The drone's behaviour is one file on purpose (AGENTS.md); its geometry is in `packages/models/aircraft/manta/` | `scripts/bench.ts` (1,884 lines), `apps/client/src/ui/ui.ts` (1,116), `packages/shared/src/sim/drone.ts` (1,049), `apps/client/src/world/drone.ts` (928), `apps/server/src/world/world.ts` (907) | Slow review; merge conflicts in high-churn files | Question 4 |
| No formatter or linter | Not set up | scan "LINTING AND FORMATTING CONFIG" | Style drifts with more contributors | Question 5 |
| Map test has no package script | Studio tests now run via `pnpm test:studio` | `tests/e2e/map.spec.ts` | Use `pnpm exec playwright test tests/e2e/map.spec.ts` for the map |
| Duplicated limits & schema drift between MCP and REST | Inline `.max(24)` / `.max(280)` instead of `NET.nameMaxLength` / `NET.chatMaxLength`; `since` coerced in REST (`z.coerce.number()`) but raw `z.number()` in MCP; `timeoutSeconds` exposed in REST `ActionRequest` but not in MCP `move_to`/`interact`; `walk` omits `wait` in MCP | `apps/server/src/api/mcp.ts:69,115,131,180,215,230`, `api/rest.ts:32,149,229`, `api/schemas.ts:208` | Subtle client discrepancies and silent drift when `NET` limits or `Action` change | Move shared field schemas into `api/schemas.ts` referencing `NET.*`, and add a REST/MCP parity test |
| Double bearer-key verification on cold boot | `server.ts` checks `bearerKey()` before `ensureRuntime()`, then `runtime.api`'s `apiAuth` checks it again | `apps/server/src/server.ts:174-181`, `apps/server/src/api/rest.ts:59` | Minor wasted SHA-256 + SQLite lookup on the first request of a cold process (harmless at steady state) | Optional: pass verified key or keep simplicity since it runs only once per process |
| `AgentError.code` dropped in MCP responses & no `structuredContent` | `mcp.ts` returns plain text (`err.message` on error; summary + indented JSON string on success) | `apps/server/src/api/mcp.ts:23-25,41` | Programmatic MCP clients cannot switch on machine-readable error codes (`seated`, `too-far`, `ambiguous`) without string-matching | Decide if MCP tools should emit `structuredContent` or include error codes in text (question 10) |

Test-side debt (not production): no coverage measurement (`vitest.config.ts`); no TODOs in `tests/`.

### 3) Security Concerns

| Risk | OWASP category (if applicable) | Evidence | Current mitigation | Gap |
|------|--------------------------------|----------|--------------------|-----|
| Cross-site requests to `/auth` and `/ws` | A01 | `auth/origin.ts`, `server.ts` `upgrade()` | Origin must equal the site's own; cookie is SameSite=Lax, HttpOnly, Secure on https | `same()` accepts a request with no `Origin` header (by design for non-browser clients) |
| Wrong `PUBLIC_ORIGIN` behind a proxy | A05 | `auth/origin.ts` | `README.md` and `docs/deployment.md` warn in bold | Unset behind TLS, the cookie is not `Secure` and the origin check goes by `Host` |
| Password and token storage | A02 | `auth/password.ts`, `api/keys.ts` | PBKDF2-SHA256 600k with constant-time compare; keys and sessions stored as SHA-256 | No password reset, no admin tools (README) |
| Brute force and abuse | A07 | `db/accounts.ts` (`MAX_FAILURES` 5, `LOCK_MS` 60 s), `api/keys.ts`, `world/budget.ts` | Account lock, per-key rate limit, per-message budgets, 16 KiB message cap | The lock is per account; no per-IP limit on `/auth` or sign-up (sign-ups are closed by default) |
| Missing security headers | A05 | grep, see Top Risks | none | CSP, frame and HSTS headers |
| Error detail leakage | A09 | `api/rest.ts` `onError`, `server.ts` | Generic message to the client, detail to the console | No access or audit log |
| Dependency vulnerabilities | A06 | scan "SECURITY & COMPLIANCE": none detected | Exact-pinned versions for most dependencies | No Dependabot, audit step or SECURITY.md |
| Container | A05 | `Dockerfile` | Runs as `node`, production deps only, healthcheck | none noted |
| Large MCP JSON-RPC request bodies | A04 | `apps/server/src/api/mcp.ts:280-287`, `@modelcontextprotocol/server` `DEFAULT_MAX_REQUEST_BODY_SIZE` | SDK caps request body at 4 MiB and requires `application/json` on `POST`; `apiAuth` runs before body parsing so unauthenticated traffic is rejected with 401 | 4 MiB is far larger than any Oilrig MCP tool call (`max(280)` chat, short ids/coords); a tighter `maxRequestBodySize` option (e.g. 64 KiB) is not configured |
| `/mcp` without Origin validation | A01 | `apps/server/src/server.ts:174-188`, `apps/server/src/api/rest.ts:56-77` | Authenticated strictly by `Authorization: Bearer ork_…` (never cookies), so CSRF does not apply | Intentional for CLI/agent MCP clients; no browser cookie auth accepted on `/mcp` |

### 4) Performance and Scaling Concerns

| Concern | Evidence | Current symptom | Scaling risk | Suggested improvement |
|---------|----------|-----------------|-------------|-----------------------|
| World build cost | Comment in `server.ts`: about 0.2 s of event loop and over 100 MB, kept for the process lifetime | First joiner waits; memory stays allocated | Fixed cost per instance | Already mitigated: built lazily, key checked first, `/healthz` never builds it |
| One event loop for physics, agents and I/O | `MAX_AGENTS` default 24 at 60 Hz with Rapier and recast (`config.ts`); `buildMcpServer` constructs a new `McpServer` and registers 14 Zod tool schemas on every `/mcp` HTTP request (`api/mcp.ts:280-285`) | [TODO] no server-side load figures in the repo | Agent simulation, JSON-RPC schema registration, and SQLite share one core | Measure with `pnpm bot` and concurrent MCP clients before raising limits |
| Synchronous SQLite on the event loop | `db/database.ts` | None reported; chat pruned to bounded windows (README) | A slow disk blocks everything | Keep writes small; WAL is on |
| Slow or frozen sockets | `server.ts` `sendRaw` | Handled: droppable messages skipped above 256 KiB, socket closed above 2 MiB | n/a | n/a |
| Client GPU cost | README "Performance": the ocean is the largest cost, then ambient occlusion | Automatic resolution drops to half under about 54 fps | Weak GPUs | Covered by quality presets and `?off=` |
| Shader recompilation freezes | `docs/postmortem-stutter.md`, AGENTS.md "Rendering rules" | 0.5 to 3 s freezes if a light's `visible` / `castShadow` is toggled | Any new light or render path | Follow the rendering rules; cover new objects in `precompile()` |

### 5) Fragile/High-Churn Areas

Churn is commits touching the file in the last 90 days (re-measured on 2026-12-15 at `4bd0048`).

| Area | Why fragile | Churn signal | Safe change strategy |
|------|-------------|-------------|----------------------|
| `README.md` | Historically carried the full API and test description (now split into `docs/agents.md`, `docs/deployment.md`, `docs/development.md`, `docs/controls.md`) | 58 | Update the corresponding guide in `docs/` with every behaviour change |
| `apps/server/src/world/world.ts` | 907 lines; owns players, chat, drone, elevator, doors | 25 | `pnpm test:unit`; do not replace or round stored `pose.p` (AGENTS.md) |
| `apps/server/src/api/mcp.ts`, `rest.ts`, `service.ts` | Two transports over one service; subtle wait, unread, and cursor semantics | 24 / 17 / 15 | Put behaviour in `ApiService`; keep `forAvatar`/`withUnread` and `ctx.mcpReq.signal` abort handling intact; run `tests/server/mcp.test.ts`, `private-chat.test.ts`, and `api.test.ts` |
| `apps/server/src/agents/manager.ts`, `agent.ts` | Agent tasks as state machines; name and id rules | 18 / 14 | `tests/unit/riding.test.ts`, `navigation.test.ts`, `chat.test.ts` |
| `apps/client/src/world/drone.ts`, `packages/shared/src/sim/drone.ts` | 928 and 1,049 lines; flight model shared with tests | 22 / 16 | `tests/unit/drone.test.ts` |
| `apps/client/src/main.ts`, `ui/ui.ts` | Wiring and a 1,116-line UI module | 21 / 19 | Verify with `?offline&cam=...` URLs and `pnpm test:render` |
| `apps/client/src/net/avatars.ts` | Avatar animation and interpolation | 16 | `tests/unit/gait.test.ts`, `interpolation.test.ts` |
| `apps/server/src/server.ts` | Upgrade path, pre-boot `/mcp` & `/api` auth gate, lifecycle, shutdown | 13 | `tests/server/lifecycle.test.ts`, `world.test.ts` |
| `apps/server/src/db/accounts.ts`, `auth/routes.ts` | Correct only under the hash-then-reread shape | covered by a dedicated checker | Run `pnpm verify:auth` after any change (skill `verify-auth-races`) |

### 6) `[ASK USER]` Questions

1. [ASK USER] The browser suites never run in CI. Is running them by hand before merging the intended process, or do you want a GPU runner (or a scheduled local run)?
2. Answered 2026-12-07: agent ids are hashed from `displayKey`; `spawn` moves the chat kept under the former ids, one for each spelling the name was joined under (`formerAgentId`, an exception approved until 2027-01-31); `check.ts` refuses a placeholder such as "pending" as an approver.
3. [ASK USER] Should the server set security headers (CSP, `X-Frame-Options`, HSTS) itself, or is that left to the proxy in front of each deployment? Finding: the proxy in front of production adds none today. A CSP has to be tried in a WebGPU browser (WASM, workers) before it is enforced.
4. [ASK USER] `drone.ts` keeps the drone's behaviour in one 928-line file on purpose (AGENTS.md), with the Manta's geometry in `packages/models/aircraft/manta/`. Is there a size at which you want it, `ui.ts` or `world.ts` split, or is one file per feature the rule?
5. [ASK USER] There is no formatter or linter. Is that deliberate, or should one be added?
6. [ASK USER] Do you want test coverage measured (and a threshold), or are behaviour tests without a coverage number the intent?
7. [ASK USER] Is a weekly backup of the production `/data` volume enough? Finding: the host takes a weekly backup of the whole server; nothing copies the volume by itself, and the deployment has no scheduled task. A daily `VACUUM INTO` copy would narrow the loss to a day.
8. Answered 2026-12-07: the worktrees that were merged (`agent-api-improvements`, `pstack-correct-2941d4`, `refused-beacon`) were removed. Two are kept: `webgl2-probe` (uncommitted changes to the ocean and the precompile) and `drone-cabin-review` (three commits not in main).
9. Answered 2026-12-07: `docs/codebase/` is committed and AGENTS.md points to it.
10. [ASK USER] Should MCP tool responses stay text-only (summary + JSON string, error message without `AgentError.code`), or adopt MCP `structuredContent` / include machine-readable error codes?
11. [ASK USER] Are the intentional omissions on MCP vs. REST (`GET /avatars`, `GET /avatars/{id}`, `GET /chat`, `timeoutSeconds` on `move_to`/`interact`, `wait` on `walk`) deliberate to keep the LLM tool surface small, or should they be aligned?
12. [ASK USER] Should `createMcpEndpoint` tighten `maxRequestBodySize` below the SDK's 4 MiB default and enforce a static import-boundary rule preventing `mcp.ts`/`rest.ts` from bypassing `ApiService`?

### 7) Evidence

- scan.py output: "TODO / FIXME / HACK", "HIGH-CHURN FILES", "SECURITY & COMPLIANCE", "CODE METRICS"
- `AGENTS.md` (rule table, "Rendering rules"), `docs/postmortem-stutter.md`, `docs/startup-shader-compile.md`, `docs/performance.md`, `docs/audits/2026-12-14-agent-mistake-proofing.md`
- `apps/server/src/server.ts`, `auth/origin.ts`, `auth/password.ts`, `api/keys.ts`, `api/rest.ts`, `api/mcp.ts`, `api/service.ts`, `api/schemas.ts`, `db/accounts.ts`, `db/world-store.ts`, `agents/manager.ts`
- `apps/server/node_modules/@modelcontextprotocol/server/dist/index.mjs` (`DEFAULT_MAX_REQUEST_BODY_SIZE`, `createMcpHandler`)
- `packages/shared/src/config.ts`, `apps/client/src/net/auth.ts`, `.gitignore`, `Dockerfile`, `.github/workflows/check.yml`
- Terminal: `git log --since="90 days ago"` churn counts (2026-12-15), `git ls-files`, greps for security headers and `NET.*` uses
