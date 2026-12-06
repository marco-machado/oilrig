# Codebase Concerns

Verified on 2026-12-06 at commit `81739b3`. Production code contains no `TODO`, `FIXME` or `HACK` markers (grep over `apps/*/src`, `packages/shared/src`, `scripts`, `tests`); the scan's hits were all inside the scan script itself.

## Core Sections (Required)

### 1) Top Risks (Prioritized)

| Severity | Concern | Evidence | Impact | Suggested action |
|----------|---------|----------|--------|------------------|
| med | Client code overrides or mirrors private three.js internals and fails silently on upgrade | `apps/client/src/render/stableClusteredLighting.ts`, `world/interiorLight.ts`, `env/ocean/simulation.ts`; CLAUDE.md "Rendering rules" | Wrong lighting, slow cold start or doubled GPU buffers with no error | Follow the upgrade checklist in `docs/startup-shader-compile.md`; run `pnpm test:render` and `pnpm bench count` on every three upgrade |
| med | Rendering regressions cannot fail CI | `.github/workflows/check.yml` comment: Playwright suites need a GPU | A broken render reaches main unless someone runs the suites by hand | Decide on a GPU runner or a pre-merge habit (question 1) |
| med | Single process, state in memory, one SQLite file | `apps/server/src/world/runtime.ts`, `api/keys.ts` `RateLimiter`, `db/database.ts` | No horizontal scaling; a restart drops everyone aboard; the volume is the only copy of the data | Automate a backup of `/data`; accept the single-instance limit explicitly |
| med | Invariants enforced by review only | CLAUDE.md rule table rows with "Nothing" (store before memory, test independence, light `intensity` only) | The same mistakes can recur (the table cites e313131, cbf6a96, f2d9169) | Enforce per CLAUDE.md's own rule: architecture, then types, then `check.ts` or a test |
| low | A `check-allow` exception is "approved by pending", valid until 2027-01-31 | `apps/server/src/agents/manager.ts:47` | The exception was never approved by a named person; it starts failing `pnpm check` on 2027-02-01 | Question 2 |
| low | No HTTP security headers | grep for `Content-Security-Policy`, `X-Frame-Options`, `Strict-Transport`, `secureHeaders` in `apps/server/src`: no matches; the Caddyfile in `docker-compose.yaml` adds none | No CSP, clickjacking or HSTS protection unless a proxy adds it | Add Hono's secure-headers middleware or set them in the proxy (question 3) |

### 2) Technical Debt

| Debt item | Why it exists | Where | Risk if ignored | Suggested fix |
|-----------|---------------|-------|-----------------|---------------|
| Leftovers of the workerd era | The server once ran in Cloudflare workerd | `.gitignore` ("delete the directory and this line"), `apps/client/.wrangler/` (61 MB on disk), comment "The Worker's /auth API" in `apps/client/src/net/auth.ts:3`, "Workers project in workerd" in `docs/performance.md:435` | Misleads a reader about the platform | Delete the directory and the ignore line; fix the comment |
| Unused constant `NET.tickHz` | [TODO] origin unknown | `packages/shared/src/config.ts:25`; grep finds no reader in `apps`, `packages`, `tests` | Suggests a 30 Hz tick that does not exist (agents step at 60 Hz, snapshots at 20 Hz) | Remove it |
| `NET.sessionTtlMs` (10 min) is a player-memory TTL, not the 30-day auth session | Name predates accounts | `packages/shared/src/config.ts:33`, used at `apps/server/src/world/world.ts:346`; auth uses `SESSION_MS` in `db/accounts.ts` | Confusion between the two "sessions" | Rename (for example `placeTtlMs`) |
| Ad hoc schema migration | Small schema, one developer | `apps/server/src/db/world-store.ts` (`PRAGMA table_info` + `ALTER TABLE ADD COLUMN`) | Harder to make a change that is not an added column | Add `PRAGMA user_version` steps when the next non-additive change comes |
| `verify-auth.ts` repeats the `keys` wiring of `server.ts` | The checker needs its own environment | `scripts/verify-auth.ts` header and `makeEnv` | The checker can pass against wiring the server no longer uses | Export the wiring from one place |
| Very large single files | Deliberate for the drone ("one file", CLAUDE.md) | `apps/client/src/world/drone.ts` (2,214 lines), `scripts/bench.ts` (1,884), `apps/client/src/ui/ui.ts` (1,116), `packages/shared/src/sim/drone.ts` (997), `apps/server/src/world/world.ts` (908) | Slow review; merge conflicts in high-churn files | Question 4 |
| No formatter or linter | Not set up | scan "LINTING AND FORMATTING CONFIG" | Style drifts with more contributors | Question 5 |
| Two e2e specs without scripts or README mention | Added with the map and Design Studio | `tests/e2e/map.spec.ts`, `tests/e2e/design-studio.spec.ts`, `package.json` | They are forgotten | Add `test:map` / `test:studio` scripts |

Test-side debt (not production): no coverage measurement (`vitest.config.ts`); no TODOs in `tests/`.

### 3) Security Concerns

| Risk | OWASP category (if applicable) | Evidence | Current mitigation | Gap |
|------|--------------------------------|----------|--------------------|-----|
| Cross-site requests to `/auth` and `/ws` | A01 | `auth/origin.ts`, `server.ts` `upgrade()` | Origin must equal the site's own; cookie is SameSite=Lax, HttpOnly, Secure on https | `same()` accepts a request with no `Origin` header (by design for non-browser clients) |
| Wrong `PUBLIC_ORIGIN` behind a proxy | A05 | `auth/origin.ts`, `docker-compose.yaml` | Compose derives it from `DOMAIN`; README warns in bold | Unset behind TLS, the cookie is not `Secure` and the origin check goes by `Host` |
| Password and token storage | A02 | `auth/password.ts`, `api/keys.ts` | PBKDF2-SHA256 600k with constant-time compare; keys and sessions stored as SHA-256 | No password reset, no admin tools (README) |
| Brute force and abuse | A07 | `db/accounts.ts` (`MAX_FAILURES` 5, `LOCK_MS` 60 s), `api/keys.ts`, `world/budget.ts` | Account lock, per-key rate limit, per-message budgets, 16 KiB message cap | The lock is per account; no per-IP limit on `/auth` or sign-up (sign-ups are closed by default) |
| Missing security headers | A05 | grep, see Top Risks | none | CSP, frame and HSTS headers |
| Error detail leakage | A09 | `api/rest.ts` `onError`, `server.ts` | Generic message to the client, detail to the console | No access or audit log |
| Dependency vulnerabilities | A06 | scan "SECURITY & COMPLIANCE": none detected | Exact-pinned versions for most dependencies | No Dependabot, audit step or SECURITY.md |
| Container | A05 | `Dockerfile` | Runs as `node`, production deps only, healthcheck | none noted |

### 4) Performance and Scaling Concerns

| Concern | Evidence | Current symptom | Scaling risk | Suggested improvement |
|---------|----------|-----------------|-------------|-----------------------|
| World build cost | Comment in `server.ts`: about 0.2 s of event loop and over 100 MB, kept for the process lifetime | First joiner waits; memory stays allocated | Fixed cost per instance | Already mitigated: built lazily, key checked first, `/healthz` never builds it |
| One event loop for physics, agents and I/O | `MAX_AGENTS` default 24 at 60 Hz with Rapier and recast (`config.ts`) | [TODO] no server-side load figures in the repo | Agent count and player count share one core | Measure with `pnpm bot` under load before raising limits |
| Synchronous SQLite on the event loop | `db/database.ts` | None reported; chat pruned to bounded windows (README) | A slow disk blocks everything | Keep writes small; WAL is on |
| Slow or frozen sockets | `server.ts` `sendRaw` | Handled: droppable messages skipped above 256 KiB, socket closed above 2 MiB | n/a | n/a |
| Client GPU cost | README "Performance": the ocean is the largest cost, then ambient occlusion | Automatic resolution drops to half under about 54 fps | Weak GPUs | Covered by quality presets and `?off=` |
| Shader recompilation freezes | `docs/postmortem-stutter.md`, CLAUDE.md "Rendering rules" | 0.5 to 3 s freezes if a light's `visible` / `castShadow` is toggled | Any new light or render path | Follow the rendering rules; cover new objects in `precompile()` |

### 5) Fragile/High-Churn Areas

Churn is commits touching the file in the last 90 days (the repository has 94 commits, 2026-10-16 to 2026-12-05).

| Area | Why fragile | Churn signal | Safe change strategy |
|------|-------------|-------------|----------------------|
| `README.md` | Carries the full API and test description; must track code | 43 | Update with every behaviour change; it is the API reference |
| `apps/server/src/api/mcp.ts`, `rest.ts`, `service.ts` | Two transports over one service; subtle wait and cursor semantics | 22 / 16 / 15 | Put behaviour in `ApiService`; run `tests/server/mcp.test.ts` and `api.test.ts` |
| `apps/server/src/world/world.ts` | 908 lines; owns players, chat, drone, elevator, doors | 20 | `pnpm test:unit`; do not replace or round stored `pose.p` (CLAUDE.md) |
| `apps/server/src/agents/manager.ts`, `agent.ts` | Agent tasks as state machines; name and id rules | 16 / 13 | `tests/unit/riding.test.ts`, `navigation.test.ts`, `chat.test.ts` |
| `apps/client/src/main.ts`, `ui/ui.ts` | Wiring and a 1,116-line UI module | 17 / 16 | Verify with `?offline&cam=...` URLs and `pnpm test:render` |
| `apps/client/src/world/drone.ts`, `packages/shared/src/sim/drone.ts` | 2,214 and 997 lines; flight model shared with tests | 15 / 10 | `tests/unit/drone.test.ts` (766 lines) |
| `apps/client/src/net/avatars.ts` | Avatar animation and interpolation | 15 | `tests/unit/gait.test.ts`, `interpolation.test.ts` |
| `apps/server/src/server.ts` | Upgrade path, lifecycle, shutdown | 12 | `tests/server/lifecycle.test.ts`, `world.test.ts` |
| `apps/server/src/db/accounts.ts`, `auth/routes.ts` | Correct only under the hash-then-reread shape | covered by a dedicated checker | Run `pnpm verify:auth` after any change (skill `verify-auth-races`) |

### 6) `[ASK USER]` Questions

1. [ASK USER] The browser suites never run in CI. Is running them by hand before merging the intended process, or do you want a GPU runner (or a scheduled local run)?
2. [ASK USER] `apps/server/src/agents/manager.ts:47` has a `check-allow name-case` exception "approved by pending" until 2027-01-31. Do you approve it (and should `check.ts` refuse "pending" as an approver), or should the id hashing move to `displayKey` with a migration?
3. [ASK USER] Should the server set security headers (CSP, `X-Frame-Options`, HSTS) itself, or is that left to the proxy in front of each deployment?
4. [ASK USER] `drone.ts` is one 2,214-line file on purpose (CLAUDE.md). Is there a size at which you want it, `ui.ts` or `world.ts` split, or is one file per feature the rule?
5. [ASK USER] There is no formatter or linter. Is that deliberate, or should one be added?
6. [ASK USER] Do you want test coverage measured (and a threshold), or are behaviour tests without a coverage number the intent?
7. [ASK USER] Is there a backup of the production `/data` volume outside this repository? Nothing here automates one.
8. [ASK USER] Three git worktrees sit under `.claude/worktrees/` (1.5 GB: `code/agent-api-improvements` and `code/pstack-correct-2941d4` are merged into main per `git branch --merged main`; `code/drone-cabin-review` at 6c4fee7 is not). Are any still needed? Also `apps/client/.wrangler/` (61 MB), which `.gitignore` says to delete.
9. [ASK USER] Should `docs/codebase/` be committed, and should CLAUDE.md point to it? (`docs/` is tracked; `.dockerignore` already keeps it out of the image.)

### 7) Evidence

- scan.py output: "TODO / FIXME / HACK", "HIGH-CHURN FILES", "SECURITY & COMPLIANCE", "CODE METRICS"
- `CLAUDE.md` (rule table, "Rendering rules"), `docs/postmortem-stutter.md`, `docs/startup-shader-compile.md`, `docs/performance.md`
- `apps/server/src/server.ts`, `auth/origin.ts`, `auth/password.ts`, `api/keys.ts`, `api/rest.ts`, `db/accounts.ts`, `db/world-store.ts`, `agents/manager.ts`
- `packages/shared/src/config.ts`, `apps/client/src/net/auth.ts`, `.gitignore`, `Dockerfile`, `docker-compose.yaml`, `.github/workflows/check.yml`
- Terminal: `git log` counts, `git worktree list`, `du -sh`, `wc -l` per file, greps for security headers and `NET.*` uses
