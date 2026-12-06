# Technology Stack

Verified on 2026-12-06 at commit `81739b3`.

## Core Sections (Required)

### 1) Runtime Summary

| Area | Value | Evidence |
|------|-------|----------|
| Primary language | TypeScript 7.0.2, ES modules (`"type": "module"`), target ES2024 | `package.json`, `tsconfig.base.json` |
| Runtime + version | Node >= 24 (`engines`); image `node:24-slim`; CI Node 24. The server runs its `.ts` sources directly, with no build step | `package.json`, `Dockerfile`, `.github/workflows/check.yml` |
| Package manager | pnpm 12.11.2 (`packageManager`), workspace of `packages/*` and `apps/*` | `package.json`, `pnpm-workspace.yaml` |
| Module/build system | Vite 8.3.8 builds the client only (`apps/client/dist/client`, four HTML entries, Brotli copies written beside text files). `tsc` is used with `noEmit` for type checking only | `apps/client/vite.config.ts`, `tsconfig.base.json` |

Workspace packages: `@oilrig/client` (`apps/client`), `@oilrig/server` (`apps/server`), `@oilrig/shared` (`packages/shared`, exported as source `.ts`: `"." -> ./src/index.ts`).

### 2) Production Frameworks and Dependencies

| Dependency | Version | Role in system | Evidence |
|------------|---------|----------------|----------|
| `three` | 0.187.0 | Client renderer (`WebGPURenderer` + TSL) | `apps/client/package.json` |
| `@dimforge/rapier3d` | 0.21.0 | Physics in the browser (WASM) | `apps/client/package.json` |
| `@dimforge/rapier3d-compat` | 0.21.0 | The same physics in Node (server, shared, tests). The client's tsconfig maps this name to the browser package's types | `apps/server/package.json`, `packages/shared/package.json`, `apps/client/tsconfig.json` |
| `hono` + `@hono/node-server` | 4.13.19 / ^2.1.11 | HTTP routing, static files, the Node listener | `apps/server/package.json`, `apps/server/src/server.ts` |
| `@hono/zod-openapi` | 1.6.3 | REST routes and the OpenAPI 3.1 document from zod schemas | `apps/server/package.json`, `apps/server/src/api/rest.ts` |
| `ws` | ^8.23.0 | The game WebSocket (`/ws`) | `apps/server/package.json`, `apps/server/src/server.ts` |
| `@modelcontextprotocol/server` | 2.4.0 | MCP over Streamable HTTP at `/mcp` | `apps/server/package.json`, `apps/server/src/api/mcp.ts` |
| `@recast-navigation/core`, `/generators`, `/wasm` | 0.44.0 | Navmesh for server-simulated agents | `apps/server/package.json`, `apps/server/src/agents/navmesh.ts` |
| `zod` | 4.6.7 | Protocol, account and API schemas (client, server, shared) | all three `package.json` files, `packages/shared/src/protocol/` |
| `node:sqlite` (built in) | Node 24 | The one database, synchronous | `apps/server/src/db/database.ts` |
| `@fontsource*` (Instrument Sans, Instrument Serif, JetBrains Mono) | 5.3.0 | UI fonts bundled with the client | `apps/client/package.json` |

### 3) Development Toolchain

| Tool | Purpose | Evidence |
|------|---------|----------|
| `typescript` 7.0.2 | Type check (five `tsc -p` projects) | `package.json` `typecheck` |
| `vitest` 5.1.1 | Test runner, projects `unit` and `server` | `vitest.config.ts` |
| `@playwright/test` 1.65.1 | Browser suites with installed Chrome + WebGPU flags | `playwright.config.ts` |
| `vite` 8.3.8 | Client dev server and build; second config for Design Studio | `apps/client/vite.config.ts`, `apps/client/vite.studio.config.ts` |
| `@modelcontextprotocol/client` 2.4.0 | MCP client used by tests and `scripts/smoke.ts` | `package.json`, `scripts/smoke.ts` |
| `scripts/check.ts` | Repo rules types cannot express (one rule: `name-case`) | `scripts/check.ts` |
| `scripts/verify-auth.ts` | Interleaving checker for the `/auth` code | `scripts/verify-auth.ts` |
| Linter / formatter | None configured | scan "LINTING AND FORMATTING CONFIG" found only tsconfig files |

### 4) Key Commands

```bash
pnpm install                 # install
pnpm dev                     # Node server (8787) + Vite (5173), scripts/dev.ts
pnpm build                   # Vite build of the client
pnpm start                   # node apps/server/src/main.ts (serves the built client)
pnpm check                   # scripts/check.ts + typecheck + vitest + verify:auth (what CI runs)
pnpm typecheck               # tsc for root, client, server, tests/unit, tests/server
pnpm test                    # vitest run (both projects)
pnpm test:render             # Playwright render suite (needs a GPU)
docker compose up -d --build # the container
```

### 5) Environment and Config

- Config sources: environment variables only, parsed in `apps/server/src/config.ts`. No `.env.example` exists; `.env` is gitignored and docker-compose reads one if present.
- Required env vars: none (every variable has a default). `PUBLIC_ORIGIN` is required in practice behind a TLS-terminating proxy.
- World variables: `ALLOW_SIGNUPS`, `DAY_LENGTH_MINUTES`, `REAL_TIME`, `TIME_OFFSET_HOURS`, `WEATHER_SEED`, `DRONE_AWAY_MINUTES`, `DRONE_STAY_MINUTES`, `DRONE_FIRST_ARRIVAL_MINUTES`, `DRONE_START_AWAY`, `AGENTS_PER_KEY`, `MAX_AGENTS`, `AGENT_IDLE_MINUTES`.
- Server variables: `PORT` (8787), `HOST` (`localhost`; image sets `0.0.0.0`), `DATA_DIR` (`apps/server/data` or `:memory:`), `STATIC_DIR`, `PUBLIC_ORIGIN`.
- Dev and tooling variables: `CLIENT_PORT`, `SERVER_PORT` (`scripts/dev.ts`); `PW_BASE_URL`, `PW_CLOSED_URL`, `PERF`, `PERF_QUALITY`, `TRACE*`, `SHOTS` (Playwright); `SMOKE_*` (`scripts/smoke.ts`); `BOT_*` (`scripts/bot.ts`); `ELEVENLABS_API_KEY`, `FFMPEG`, `TAKES`, `CLARITY` (`scripts/sfx.ts`).
- Deployment/runtime constraints: one process, one SQLite file on a volume at `/data`; runs as user `node`; healthcheck on `/healthz`; WebGPU needs HTTPS, so a proxy (optional Caddy profile) terminates TLS and must pass WebSockets and not buffer `/api/v1/events` and `/mcp`.

### 6) Evidence

- `package.json`, `pnpm-workspace.yaml`, `apps/client/package.json`, `apps/server/package.json`, `packages/shared/package.json`
- `tsconfig.base.json`, `tsconfig.json`, `apps/client/tsconfig.json`, `apps/server/tsconfig.json`
- `apps/server/src/config.ts`, `apps/client/vite.config.ts`, `scripts/dev.ts`
- `Dockerfile`, `docker-compose.yaml`, `.github/workflows/check.yml`
- Terminal: `node -v` -> v24.22.1, `pnpm -v` -> 12.11.2
