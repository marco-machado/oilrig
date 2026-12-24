# Codebase Structure

Verified on 2026-12-15 at commit `4bd0048` (focus: MCP server implementation). 537 tracked files.

Platform paths and boundaries verified on 2026-12-24 at `6f68c5c`.

## Core Sections (Required)

### 1) Top-Level Map

| Path | Purpose | Evidence |
|------|---------|----------|
| `packages/shared/` | `@oilrig/shared`: world layout as data, Rapier colliders, character motor, deterministic sims, zod protocol, snapshot interpolation. Imported as source by client, server and tests | `packages/shared/src/index.ts` |
| `packages/shared/geometry/` | Shared Three.js helpers, independent of the simulation | `packages/shared/geometry/index.ts` |
| `packages/models/` | Private model workspaces grouped by category | `aircraft/`, `characters/`, `world/`, `environment/` |
| [`packages/models/world/platform/`](../../packages/models/world/platform/) | Platform dimensions, drawing, renderer, elevator and sounds | [Public entry points](../../packages/models/world/platform/package.json) |
| `packages/model-api/` | Model contract, presets and registry | `packages/model-api/src/index.ts` |
| `packages/model-studio/` | Reusable inspector, player and file support | `packages/model-studio/src/index.ts` |
| `apps/design-studio/` | Independent neutral viewer and editor | `apps/design-studio/src/main.ts` |
| `apps/server/` | `@oilrig/server`: the one Node process (HTTP, `/ws`, `/auth`, `/api/v1`, `/mcp`, static files, SQLite) | `apps/server/src/server.ts` |
| `apps/client/` | `@oilrig/client`: Vite app (game, sign-up, map, object viewer) | `apps/client/vite.config.ts` |
| `tests/unit/` | Vitest project `unit`: shared code and the world driven directly | `vitest.config.ts` |
| `tests/server/` | Vitest project `server`: the real server over HTTP and WebSockets | `tests/server/helpers.ts` |
| `tests/e2e/` | Playwright specs (render, auth, map, design-studio, perf, trace, screenshots) | `playwright.config.ts` |
| `scripts/` | Node-run TypeScript tools: `dev`, `check`, `verify-auth`, `bench`, `smoke`, `bot`, `sfx`, `trace-report` | `package.json` scripts |
| `docs/` | Guides (`controls.md`, `agents.md`, `deployment.md`, `development.md`), performance notes, postmortems, cloud-session setup, Design Studio guide, place pictures, UI design reference | `docs/*.md` |
| `assets/` | Sound masters (`assets/sfx`), encoded by `pnpm sfx --encode` into the package that plays each sound | `docs/development.md`, `scripts/sfx.ts` |
| `.github/workflows/check.yml` | CI runs `pnpm check` and `pnpm build` on PRs and pushes to main | the file |
| `.claude/` | Agent settings, the dev-server guard hook, launch configs, skills (ten `threejs-*` skills pinned in `skills-lock.json`, plus `verify-auth-races`) | `.claude/settings.json`, `skills-lock.json` |
| `Dockerfile` | The container image | the file |
| `AGENTS.md`, `README.md` | Agent rules and browser-test notes in `AGENTS.md`. Overview and doc index in `README.md` (guides in `docs/`) | the files |

Not source (gitignored): `node_modules`, `dist`, `bench-results/` (1.1 GB), `output/` (106 MB), `test-results/`, `apps/server/data*`, `.idea/`. `.claude/worktrees/` (1.5 GB, three git worktrees) is excluded locally through `.git/info/exclude`, not `.gitignore`.

### 2) Entry Points

- Main runtime entry: `apps/server/src/main.ts` (reads env, calls `startServer`, handles SIGINT/SIGTERM).
- Client entries (Vite `rolldownOptions.input`): `index.html` -> `src/main.ts` (game), `signup.html` -> `src/signup.ts`, `map.html` -> `src/map/`, `viewer.html` -> `src/viewer/`.
- Studio entry at `apps/design-studio/index.html` loads `src/main.ts` and builds to `apps/design-studio/dist/design-studio.html`.
- Secondary entry points: `scripts/dev.ts` (spawns the server under `node --watch-path` plus Vite), `scripts/check.ts`, `scripts/verify-auth.ts`, `scripts/bench.ts`, `scripts/smoke.ts`, `scripts/bot.ts`, `scripts/sfx.ts`, `scripts/trace-report.ts`.
- How entry is selected: `package.json` scripts (`start`, `dev`, `build`, `studio`); the Docker `CMD` is `node apps/server/src/main.ts`.

### 3) Module Boundaries

| Boundary | What belongs here | What must not be here |
|----------|-------------------|------------------------|
| `packages/models/world/platform/src` | `dimensions.ts` and `rig.ts` supply the renderer-free drawing. `factory.ts` and `lift.ts` build the visuals. | Host imports or simulation state |
| `packages/models/world/*/src`, `packages/models/environment/*/src` | One drawing per model, used by its standalone `createModel()` and by the factory a host calls with its own materials and uniforms | Host imports or simulation state |
| `packages/shared/src/layout` | `rig.ts` and `bridge.ts` adapt the packages' drawings and add fixtures. `dims.ts` combines model dimensions with game settings. `getLayout()` assembles elements, places and zones. | A second drawing of the platform or Bridge, rendering or server code |
| `packages/shared/src/physics` | Colliders from the layout (`buildStaticWorld`), `CharacterMotor`, stairs, triangles | A second character controller |
| `packages/shared/src/sim` | Deterministic models evaluated on both sides: astronomy, clock, weather, drone, elevator, doors | State that differs per side |
| `packages/shared/src/protocol` | zod schemas for socket messages (`PROTOCOL_VERSION = 6`) and accounts | Transport code |
| `apps/server/src/server.ts` | Everything platform-specific: HTTP listener, WS upgrade, static files, world lifecycle | World logic (AGENTS.md) |
| `apps/server/src/world` | `World`, `WorldRuntime`, pose validation, budgets, the `WorldStore` interface | HTTP or socket knowledge |
| `apps/server/src/agents` | Navmesh, agent bodies and tasks, perception, elevator rides | REST or MCP specifics |
| `apps/server/src/api` | `ApiService` (shared behaviour), `rest.ts` (REST/SSE/auth middleware), `mcp.ts` (Streamable HTTP MCP server and 14 tools), `schemas.ts` (shared Zod schemas), `keys.ts` (key crypto + `RateLimiter`), `events.ts` (`EventLog`), `interactables.ts` (door/drone/elevator actions) | Behaviour implemented in only one of REST or MCP; direct HTTP listener wiring |
| `apps/server/src/auth`, `db` | `/auth` routes, origin policy, password hashing; `Accounts`, `SqlWorldStore`, `Database` | An `await` between a re-read and its write |
| `apps/client/src/game` | Wiring of the stage, session, messages, interaction and frame loop. `Game.updatePlatform` supplies lift and weather inputs during precompilation and gameplay. | Platform geometry or movement rules |
| `apps/client/src/world`, `env`, `render`, `net`, `player`, `ui` | Meshes from the layout, sky/ocean/weather/audio, post pipeline, socket and avatars, controls, DOM UI | |

### 4) Naming and Organization Rules

- File naming pattern: camelCase `.ts` in the client (`stableClusteredLighting.ts`, `avatarBody.ts`, `chaseCamera.ts`); lower-case single words in server and shared; two kebab-case exceptions (`apps/server/src/db/world-store.ts`, `tests/unit/chat-command.test.ts`). Tests are `<topic>.test.ts` (Vitest) and `<topic>.spec.ts` (Playwright).
- Directory organization pattern: by domain within each package (`world`, `agents`, `api`, `auth`, `db`; `layout`, `physics`, `sim`, `protocol`, `net`), not by technical layer.
- Workspace imports use public entry points. The simulation imports `@oilrig/platform/definition`. The client uses `@oilrig/platform`, `@oilrig/platform/audio` and `@oilrig/platform/elevator`. The shared package exposes `src/*` through `@oilrig/shared/*`. Relative TypeScript imports carry the `.ts` extension. Tests import server code relatively (`../../apps/server/src/...`). One tsconfig `paths` entry maps `@dimforge/rapier3d-compat` to the browser package's types for the client.

### 5) Evidence

- scan.py output ("DIRECTORY TREE", "MONOREPO SIGNALS"), `git ls-files`, `git worktree list`, `git check-ignore -v`, `du -sh`
- `package.json`, `apps/client/vite.config.ts`, `apps/design-studio/vite.config.ts`, `.gitignore`
- `packages/shared/src/index.ts`, `packages/shared/package.json`
- `apps/server/src/main.ts`, `apps/server/src/server.ts`, `apps/server/src/world/runtime.ts`
- `apps/server/src/api/mcp.ts`, `apps/server/src/api/service.ts`, `apps/server/src/api/rest.ts`, `apps/server/src/api/schemas.ts`, `apps/server/src/api/keys.ts`, `apps/server/src/api/events.ts`, `apps/server/src/api/interactables.ts`
- `AGENTS.md` (stated boundaries, cross-checked against the imports in the files above)

## Extended Sections (Optional)

### MCP Server File Map (`apps/server/src/`)

| File | Role in MCP server implementation |
|------|-----------------------------------|
| `apps/server/src/server.ts` | Mounts `app.all('/mcp', api)` (`:188`), runs pre-boot `bearerKey` check so unauthenticated probes never boot the world (`:174-184`), calls `updateActivity()` after each response, and awaits `runtime?.close()` on shutdown (`:381`). |
| `apps/server/src/world/runtime.ts` | Creates `EventLog`, `ApiService`, shared `apiAuth` middleware, and `createMcpEndpoint(service)`; mounts `this.api.all('/mcp', auth, ...)` (`:45-53`) and awaits `this.mcp.close()` on `close()` (`:106`). |
| `apps/server/src/api/mcp.ts` | Defines `INSTRUCTIONS`, `buildMcpServer(service, keyId)` (14 `server.registerTool` calls), `forAvatar` + `withUnread` helpers, `run` error wrapper, and `createMcpEndpoint(service)` wrapping `createMcpHandler`. |
| `apps/server/src/api/service.ts` | Shared `ApiService` operations called by both MCP tools and REST routes (`worldStatus`, `places`, `join`, `leave`, `perception`, `avatarFor`, `unread`, `say`, `readMessages`, `waitEvents`, `act`). |
| `apps/server/src/api/schemas.ts` | Shared Zod field definitions (`MoveToFields`, `WalkFields`, `TurnFields`, `InteractFields`) spread into MCP `inputSchema` objects and REST `Action` discriminated union. |
| `apps/server/src/api/rest.ts` | Exports `bearerKey`, `unauthorized`, and `apiAuth(store, limiter)` shared across REST, SSE, and MCP (`:44-77`). |
| `apps/server/src/api/keys.ts` | `ork_<id>_<secret>` format check, SHA-256 verification (`verifyApiKey`), and per-key token bucket (`RateLimiter`). |
| `apps/server/src/api/events.ts` | `EventLog` ring buffer (`KEEP = 500`), `WORLD_EVENT_TYPES`, audience visibility (`visibleTo`), and `wait()` backing `wait_for_events`. |
| `apps/server/src/api/interactables.ts` | Registry of `door`, `drone`, and `elevator-button` (`lift-call-0`, `lift-call-1`, `lift-car`) actions invoked by the `interact` tool. |
| `apps/server/src/agents/manager.ts`, `agent.ts` | `AgentManager` (per-key/global limits, deterministic `agentId`, spawning, target resolution) and `Agent` (60 Hz `CharacterMotor` tasks, unread inbox, `eventCursor`, `gone` `AbortSignal`). |
| `apps/client/vite.config.ts` | Dev proxy forwarding `^/(mcp|healthz|refused)$` to the Node server with `changeOrigin: false` (`:11-12,50`). |
