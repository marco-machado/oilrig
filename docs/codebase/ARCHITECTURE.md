# Architecture

Verified on 2026-12-15 at commit `4bd0048` (focus: MCP server implementation; full repo baseline originally verified on 2026-12-06 at `81739b3`).

Platform integration verified on 2026-12-24 at `6f68c5c`. See [Platform in the game](../design-studio/architecture.md#platform-in-the-game) for the client and model entry points.

## Core Sections (Required)

### 1) Architectural Style

- Primary style: a shared-kernel monorepo. One data-driven core (`packages/shared`) is consumed by a single-process authoritative server and a predicting browser client; inside the server the code is modular by domain with the platform edge isolated in one file.
- Why this classification: `packages/shared/src/index.ts` re-exports layout, physics, sims and protocol, and both apps depend on `@oilrig/shared` as source. `apps/server/src/world/runtime.ts` takes Rapier, config and a store as options and imports nothing from `server.ts`.
- Primary constraints:
  - One Node process with a synchronous SQLite database: code between two `await`s is atomic, and requests interleave only at an `await` (`apps/server/src/db/database.ts`, `scripts/verify-auth.ts`).
  - Client and server use the same layout, movement rules and simulation clock. The shared layout and client renderer read the same structural drawing from `@oilrig/platform`.
  - The world is expensive to build (comment in `server.ts`: about a fifth of a second of the event loop and over a hundred megabytes), so it is built on first need and its clocks run only while something needs them.

### 2) System Flow

```text
browser --/auth (cookie)--> Hono authRoutes --> Accounts --> SQLite
browser --/ws upgrade--> server.ts upgrade() [origin + session] --> World.handle --> validation (Rapier) --> snapshots to all sockets
agent   --/api/v1 | /mcp (Bearer ork_...)--> server.ts api() --> WorldRuntime.api --> ApiService --> AgentManager / World --> EventLog --> SSE + inboxes
```

1. `main.ts` builds `ServerConfig` from the environment and calls `startServer` (`apps/server/src/main.ts`, `config.ts`).
2. `startServer` opens the `Database`, creates `SqlWorldStore` and `Accounts`, mounts `/healthz`, `/refused`, `/auth`, `/api/*`, `/mcp` and the static client on one Hono app, and listens (`server.ts`).
3. A `/ws` upgrade bypasses Hono: `upgrade()` checks the origin and the session cookie, awaits `ensureRuntime()` (which builds `WorldRuntime` once), then `attach()` parses each message with the `ClientMessage` zod schema and hands it to `World.handle`.
4. The world accepts a person's pose only if `world/validation.ts` finds it physically plausible, otherwise it sends a correction; agents are stepped by the server with the same `CharacterMotor`. Snapshots go out from the world's timers; droppable messages are skipped for a socket with too much queued (`cfg.socket`).
5. An API or MCP request is checked for a valid key before the world is built, then served by `runtime.api` (REST from `createRestApi`, MCP from `createMcpEndpoint`), both calling `ApiService`.
6. Chat, API keys, the saved clock and weather mode and last presence persist through `WorldStore` (`SqlWorldStore` in the server, `MemoryWorldStore` in unit tests). `checkIdle` (30 s timer) pauses the runtime when nothing is active; `close()` is the separate shutdown path.

### 3) Layer/Module Responsibilities

| Layer or module | Owns | Must not own | Evidence |
|-----------------|------|--------------|----------|
| `buildRig` | The world packages' visuals built with the game's materials, still geometry collected into one mesh per finish | Movement, sensors, lights' levels | [Client rig](../../apps/client/src/world/rig.ts) |
| `@oilrig/platform` | Platform dimensions and drawing, static meshes, moving lift and lift sounds | Rapier world, navigation or lift scheduling | [Definition](../../packages/models/world/platform/src/definition.ts), [factory](../../packages/models/world/platform/src/factory.ts), [audio](../../packages/models/world/platform/audio/index.ts) |
| `packages/shared` | Layout data, colliders, motor, sims, protocol schemas, constants (`WORLD`, `PLAYER`, `NET`) | Anything side-specific | `packages/shared/src/index.ts`, `config.ts` |
| `server.ts` | Listener, WS upgrade and heartbeat, static files with ETag/Brotli, world boot/idle/close | World rules | `apps/server/src/server.ts` |
| `WorldRuntime` | Composition of `World`, `AgentManager`, `EventLog`, `ApiService`, the API Hono app; `active`/`listening` | HTTP listener or sockets | `apps/server/src/world/runtime.ts` |
| `World` | Players, chat, doors, drone, elevator, clock and weather, snapshot timers | Persistence details (goes through `WorldStore`) | `apps/server/src/world/world.ts`, `store.ts` |
| `agents/` | Navmesh, agent tasks, perception | Transport | `apps/server/src/agents/` |
| `api/` | `ApiService`, REST, MCP, keys, rate limiter, event log | Divergent REST vs MCP behaviour | `apps/server/src/api/service.ts` |
| `auth/` + `db/accounts.ts` | Sign-up, sign-in, sessions, lock, origin policy, PBKDF2 | Awaits between re-read and write | `apps/server/src/auth/routes.ts`, `db/accounts.ts` |
| Client `game/` | Wiring of renderer, scene, session, messages, frame loop | Geometry and movement rules | `apps/client/src/main.ts`, `apps/client/src/game/` |

#### From platform geometry to gameplay

1. `getLayout()` calls [buildRig](../../packages/shared/src/layout/rig.ts), which runs the package’s `buildPlatform` with a layout builder. The game adds fixtures at the mounting points and keeps the element IDs used by the map and agent perception.
2. [buildStaticWorld](../../packages/shared/src/physics/colliders.ts) creates Rapier colliders from that layout. The server derives the navigation mesh from collider triangles. The [elevator timeline](../../packages/shared/src/sim/elevator.ts) drives the moving floor and gates.
3. The [client](../../apps/client/src/game/stage.ts) renders the platform once through `createPlatform`. The map and object viewer can still select individual elements from the complete layout.

### 4) Reused Patterns

| Pattern | Where found | Why it exists |
|---------|-------------|---------------|
| Dependency injection through an options object | `WorldRuntime.create(RuntimeOptions)`, `authRoutes(AuthDeps)`, `startServer(cfg)` | Tests build the same objects with a memory store or a temp database |
| Repository behind an interface | `WorldStore` / `KeyStore` with `SqlWorldStore` and `MemoryWorldStore` | Unit tests without SQLite; world code free of SQL |
| Async static factory + private constructor | `WorldRuntime.create`, `World.create`, `AgentManager.create` | Construction needs awaited WASM (Rapier, recast) |
| Lazy singleton with a shared in-flight promise | `ensureRuntime()` / `booting` in `server.ts` | Build the world once, on first need; retry after a failed boot |
| Token bucket | `RateLimiter` (`api/keys.ts`), `MessageBudget` (`world/budget.ts`) | Per-key API limits and per-person message limits |
| Typed emitter / in-process event bus | `world/emitter.ts`, `api/events.ts` (`EventLog`) | Feeds SSE, `wait_for_events` and agents' inboxes |
| Hash first, then re-read and write with no await between | `createApiKey` (`allowed()` callback), `Accounts` | Atomicity under interleaving; checked by `scripts/verify-auth.ts` |
| Schema-first protocol | zod in `packages/shared/src/protocol`, `api/schemas.ts`, OpenAPI via `@hono/zod-openapi` | One definition for validation, types and docs |
| Result objects for expected failures | `{ ok: false, code, message }` in `Accounts` and key creation; `AgentError(code, message, status)` for the API | Uniform `{ error: { code, message } }` answers |

### 5) Known Architectural Risks

- Single process and in-memory state: the world, rate-limit buckets, event log subscribers and sockets live in one process, so the server cannot be scaled horizontally and a restart drops everyone aboard (chat, clock, weather and keys survive in SQLite).
- Two client pieces override or mirror private three.js internals and fail silently on an upgrade (`render/stableClusteredLighting.ts`, `InteriorLight.compileAsync()`), and a third depends on them (`packages/models/environment/ocean/src/simulation.ts` `deviceArray`) (AGENTS.md "Rendering rules", `docs/startup-shader-compile.md`).
- Several invariants are enforced only by review (AGENTS.md rule table rows marked "Nothing"): store-before-memory outside `/auth`, test independence, lights changing `intensity` only.
- `verify-auth.ts` repeats the `keys` wiring from `server.ts` in its own `makeEnv` (stated in its header), so the two can drift.

### 6) Evidence

- `apps/server/src/main.ts`, `apps/server/src/server.ts`, `apps/server/src/config.ts`
- `apps/server/src/world/runtime.ts`, `world/store.ts`, `world/budget.ts`, `world/emitter.ts`
- `apps/server/src/api/mcp.ts`, `api/service.ts`, `api/schemas.ts`, `api/keys.ts`, `api/rest.ts`, `api/events.ts`, `api/interactables.ts`, `auth/routes.ts`, `auth/origin.ts`, `db/database.ts`
- `apps/server/src/agents/manager.ts`, `agents/agent.ts`
- `packages/shared/src/index.ts`, `packages/shared/src/config.ts`
- `scripts/verify-auth.ts` (header), `AGENTS.md`, `README.md`

## Extended Sections (Optional)

### MCP Server Implementation Flow (`apps/server/src/api/mcp.ts`)

```text
HTTP /mcp (Authorization: Bearer ork_…)
  -> server.ts api() [if !runtime: pre-boot bearerKey() -> 401 without booting world]
  -> ensureRuntime() -> runtime.api.fetch(req)
  -> Hono apiAuth(store, RateLimiter) [SHA-256 key verify, 120/min burst-30 token bucket, 60s last_used throttle]
  -> createMcpEndpoint(service).fetch(req, keyId, token)
  -> @modelcontextprotocol/server createMcpHandler [4 MiB body limit, Content-Type/protocol checks, stateless per request]
  -> buildMcpServer(service, keyId) [fresh McpServer + INSTRUCTIONS + 14 tools bound to keyId]
  -> forAvatar(avatar_id, fn) [resolves avatar id once; wraps run() + appends withUnread() text block]
  -> ApiService -> AgentManager / World / EventLog / Interactables
  -> updateActivity() [starts world clocks if agents/humans/streams active]
```

Key architectural mechanics verified in source:
- **Stateless per-request MCP server:** `createMcpEndpoint` uses `createMcpHandler` (`@modelcontextprotocol/server@2.4.0`), which creates a new `McpServer({ name: 'oilrig', version: '1.0.0' }, { instructions: INSTRUCTIONS })` per request and tears down in-flight instances on `close()` (`apps/server/src/api/mcp.ts:49-50,279-293`, SDK `dist/index.mjs:1112-1270`). No MCP session state is stored in the transport; identity comes strictly from the bearer key (`ctx.authInfo.clientId = keyId`) and the optional `avatar_id` parameter (defaulting to the key's most recently joined avatar via `service.avatarFor`).
- **Tools only (no resources or prompts):** `buildMcpServer` registers 14 tools via `server.registerTool`. Three carry `annotations: { readOnlyHint: true }` (`look`, `list_places`, `get_world_status`). All tool responses return text content (`summary` + pretty-printed JSON with 1-space indent) rather than `structuredContent` (`apps/server/src/api/mcp.ts:23-25`).
- **Avatar-scoped execution & unread delivery:** Every tool acting on an avatar runs through `forAvatar(avatar_id, fn)` (`apps/server/src/api/mcp.ts:56-60`). It resolves `id` once at tool start (so another avatar joining under the same key mid-call does not hijack the unread check) and appends a trailing text block via `withUnread` whenever `service.unread(keyId, id)` has unread messages — even on tool errors.
- **Long-poll & abort semantics (`wait_for_events`):** `mcp.ts:257-262` forwards `ctx.mcpReq.signal` to `service.waitEvents`, which combines it with `agent.gone` via `AbortSignal.any([a.gone, o.signal])` (`apps/server/src/api/service.ts:173`). If `a.unread.private > 0`, `timeoutMs` is forced to `0` so the tool returns immediately; incoming private messages also wake the wait regardless of the `types` filter (`service.ts:169-174`). When `o.signal?.aborted` (dropped HTTP connection) or `since` is given explicitly, `a.eventCursor` is not advanced (`service.ts:179`).
- **Action waiting:** `move_to` and `interact` pass `wait` (default `true`) into `service.act` with an internal `90_000 ms` timeout (`service.ts:195-196`); `move_to` marks `unreachable` and `blocked` outcomes as `isError: true` (`mcp.ts:122`). `walk` and `turn` always wait.
- **Shutdown ordering:** `WorldRuntime.close()` pauses clocks and ends `EventLog` waiters, calls `agents.stop()` (aborting `agent.gone` and settling pending movement/elevator promises so HTTP responses finish), and awaits `this.mcp.close()` (`apps/server/src/world/runtime.ts:103-107`).

### Timers and background work

There are no queues or worker processes. Background work is `setInterval` timers: world snapshot and environment timers plus a 30 s `expirePlayers` (`world/world.ts`), the 30 s idle check and the socket heartbeat (`server.ts`). Agents advance inside the world's snapshot timer (AGENTS.md; `World.beforeSnapshot`).
