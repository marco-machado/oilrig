# External Integrations

Verified on 2026-12-15 at commit `4bd0048` (focus: MCP server implementation; full repo baseline originally verified on 2026-12-06 at `81739b3`).

The running server calls no external service. Its only outbound dependency is the local SQLite file. Everything else below is inbound (clients of the server) or a developer tool.

## Core Sections (Required)

### 1) Integration Inventory

| System | Type (API/DB/Queue/etc) | Purpose | Auth model | Criticality | Evidence |
|--------|---------------------------|---------|------------|-------------|----------|
| SQLite (`node:sqlite`) | DB, in process | Accounts, sessions, chat, API keys, saved clock/weather | File permissions (volume `/data`, user `node`) | high | `apps/server/src/db/database.ts`, `Dockerfile` |
| Browser game socket `/ws` | WebSocket (inbound) | People's poses, chat, world messages | Session cookie + same-origin check at upgrade | high | `apps/server/src/server.ts` `upgrade()` |
| `/auth` | HTTP JSON (inbound) | Sign-up, sign-in, account panel, API keys | `oilrig_session` cookie (HttpOnly, SameSite=Lax, Secure on https) | high | `apps/server/src/auth/routes.ts` |
| REST + SSE `/api/v1` | HTTP (inbound) | AI agents; OpenAPI 3.1 at `/api/v1/openapi.json` | `Authorization: Bearer ork_<id>_<secret>` | med | `apps/server/src/api/rest.ts` |
| MCP `/mcp` | Streamable HTTP, stateless per request (inbound), 14 tools, no resources/prompts | AI agents through MCP clients (Claude Code, `@modelcontextprotocol/client`) | Same bearer key (`apiAuth`: pre-boot `bearerKey` gate in `server.ts` + `apiAuth` token bucket in `runtime.ts`) | med | `apps/server/src/api/mcp.ts`, `world/runtime.ts`, `server.ts` |
| ElevenLabs sound generation | External API, dev tool only | `pnpm sfx` generates sound effects (`https://api.elevenlabs.io/v1/sound-generation`) | `ELEVENLABS_API_KEY` env var | low (offline asset step) | `scripts/sfx.ts` |
| FFmpeg | Local binary, dev tool only | Encodes footsteps and loops (`pnpm sfx --encode`) | n/a | low | `scripts/sfx.ts`, `docs/development.md` |
| GitHub Actions | CI | `pnpm check` on PRs and pushes to main | Repository default | med | `.github/workflows/check.yml` |
| Tripo, Gemini image (via `.claude/skills/threejs-*`) | External APIs used by agent skills, not by the app | Asset generation | [TODO] not inspected; outside the application code | low | `skills-lock.json` |

### 2) Data Stores

| Store | Role | Access layer | Key risk | Evidence |
|-------|------|--------------|----------|----------|
| `oilrig.db` tables `users`, `sessions` | Accounts, display-name uniqueness (`display_key`), session token hashes, sign-in throttle | `Accounts` | An `await` between re-read and write breaks atomicity | `apps/server/src/db/accounts.ts` |
| `oilrig.db` tables `chat`, `env`, `api_keys` | Chat (with unread private lines), saved clock/weather/last presence, key hashes | `SqlWorldStore` | Schema changes are ad hoc (`CREATE TABLE IF NOT EXISTS` plus `ALTER TABLE ... ADD COLUMN` for missing chat columns); no migration versioning | `apps/server/src/db/world-store.ts` |
| Process memory | World state, agents, rate-limit buckets, event log, sockets | `World`, `AgentManager`, `RateLimiter`, `EventLog` | Lost on restart; single instance only | `apps/server/src/world/runtime.ts` |
| Browser `localStorage` | Client settings (keys `oilrig.*`, migrated from `ocean-home.*`) | `readStored` | n/a | `apps/client/src/storage.ts` |

File database settings: `PRAGMA journal_mode = WAL; synchronous = NORMAL`. `DATA_DIR=:memory:` keeps nothing. Backups: the README says to back up the volume at `/data`; no backup automation is in the repo.

### 3) Secrets and Credentials Handling

- Credential sources: environment variables only (`.env` is gitignored and dockerignored; no secrets manager).
- Hardcoding checks: no keys or tokens found in source. The only external URL in application or script code is the ElevenLabs endpoint in `scripts/sfx.ts`. Test passwords are literals in test helpers (`tests/server/helpers.ts`).
- Storage of user credentials: passwords as `pbkdf2-sha256$<iterations>$<salt>$<hash>` (600,000 iterations, constant-time compare) in `auth/password.ts`; API keys and session tokens stored only as SHA-256 hashes (`api/keys.ts`, `sessions.hash`). A key's plaintext is shown once.
- Rotation or lifecycle notes: sessions last 30 days and renew (`SESSION_MS`); a password change ends other sessions; keys are revocable, at most 5 per user (`MAX_KEYS_PER_USER`). There is no password reset or admin tool (README "Accounts").

### 4) Reliability and Failure Behavior

- Retry/backoff behavior: partial. The server retries nothing outbound (it has nothing outbound). World boot is retried on the next request after a failure (`ensureRuntime`). The client's `NetClient` reconnects automatically (`apps/client/src/net/client.ts`).
- Timeout policy: socket heartbeat every 30 s closes a socket that missed a ping; backpressure limits `skipBytes` 256 KiB and `closeBytes` 2 MiB (`config.ts` `SOCKET_LIMITS`); WS `maxPayload` 16 KiB; shutdown grace 2 s (`server.ts`); `wait_for_events` clamped to `1..30 s`, default `25 s` (`api/service.ts` `WAIT_SECONDS`); blocking MCP/REST actions (`move_to`, `interact`, `walk`, `turn`) default to `90 s` (`service.ts:196`); MCP request body size inherits `@modelcontextprotocol/server` default `4 MiB` (`DEFAULT_MAX_REQUEST_BODY_SIZE`).
- Reverse-proxy requirement: TLS proxies must disable response buffering on `/mcp` and `/api/v1/events` so Streamable HTTP and SSE flush immediately (`README.md`, `docs/deployment.md`).
- Rate limits: API 120 requests/minute per key with bursts of 30, answered `429` + `Retry-After` (`api/keys.ts`, `api/rest.ts`); per-person message budgets on the socket (`world/budget.ts`); five wrong passwords lock sign-in for a minute (`db/accounts.ts`).
- Circuit-breaker or fallback behavior: none. The client has an offline mode (`?offline`) with local stand-ins (`apps/client/src/game/game.ts`, per AGENTS.md).

### 5) Observability for Integrations

- Logging around external calls: no. Server logging is `console.error` on unexpected errors only, with area prefixes.
- Metrics/tracing coverage: `/healthz` returns `{ ok, players, agents, uptimeSeconds }` and backs the Docker healthcheck. `POST /refused` writes one `[refused]` log line for each visitor the page turns away for want of WebGPU. No metrics endpoint, APM or tracing. Client-side performance tooling exists (F3 overlay, `window.__oilrig.perf.report()`, `pnpm perf`, `pnpm bench`).
- Missing visibility gaps: no access log, no request ids, no error reporting service, no audit trail for sign-ins or key use beyond `api_keys.lastUsed`.

### 6) Evidence

- `apps/server/src/server.ts`, `apps/server/src/config.ts`
- `apps/server/src/db/database.ts`, `db/accounts.ts`, `db/world-store.ts`
- `apps/server/src/auth/routes.ts`, `auth/password.ts`, `auth/origin.ts`, `api/keys.ts`, `api/rest.ts`, `api/mcp.ts`, `api/service.ts`, `api/schemas.ts`, `api/events.ts`, `api/interactables.ts`
- `apps/server/src/world/runtime.ts`, `apps/client/vite.config.ts`
- `scripts/sfx.ts`, `scripts/smoke.ts`, `Dockerfile`, `.github/workflows/check.yml`, `README.md`, `docs/agents.md`, `docs/deployment.md`, `docs/development.md`
- Terminal: grep for `https?://` across `apps/*/src`, `packages/shared/src`, `scripts` (2026-12-06); grep for `mcp` and SDK inspection (2026-12-15)

## Extended Sections (Optional)

### MCP Tool Catalog (`/mcp`, `apps/server/src/api/mcp.ts`)

All 14 tools are registered per request in `buildMcpServer(service, keyId)` (`apps/server/src/api/mcp.ts:49-276`). Tools marked `forAvatar` accept an optional `avatar_id` (defaulting to the key's most recent avatar aboard) and append an unread-messages text block via `withUnread` when unread chat exists.

| Tool | Read-only hint | Scope | Key inputs | Delegates to (`ApiService`) | REST equivalent (`/api/v1`) |
|------|----------------|-------|------------|-----------------------------|-----------------------------|
| `join_world` | no | key (+ unread on joined avatar) | `name` (1–24), `place?` | `service.join` | `POST /avatars` |
| `leave_world` | no | key (`avatar_id?`) | `avatar_id?` | `service.leave` | `DELETE /avatars/{id}` |
| `look` | `readOnlyHint: true` | `forAvatar` | `avatar_id?` | `service.perception` | `GET /avatars/{id}/perception` |
| `list_places` | `readOnlyHint: true` | global | *(none)* | `service.places` | `GET /places` |
| `move_to` | no | `forAvatar` | `MoveToFields` (`place`, `object`, `avatar`, `position`, `run`, `elevator`), `wait?`, `avatar_id?` | `service.act({ type: 'move_to' })` | `POST /avatars/{id}/actions` |
| `walk` | no | `forAvatar` | `WalkFields` (`direction`, `distance`, `seconds`, `run`), `avatar_id?` | `service.act({ type: 'walk' })` | `POST /avatars/{id}/actions` |
| `turn` | no | `forAvatar` | `TurnFields` (`degrees`, `heading`, `face`), `avatar_id?` | `service.act({ type: 'turn' })` | `POST /avatars/{id}/actions` |
| `stop` | no | `forAvatar` | `avatar_id?` | `service.act({ type: 'stop' })` | `POST /avatars/{id}/actions` |
| `interact` | no | `forAvatar` | `InteractFields` (`target`, `action`), `wait?`, `avatar_id?` | `service.act({ type: 'interact' })` | `POST /avatars/{id}/actions` |
| `recall_drone` | no | `forAvatar` | `avatar_id?` | `service.act({ type: 'recall_drone' })` | `POST /avatars/{id}/actions` |
| `say` | no | `forAvatar` | `text` (1–280), `to?`, `avatar_id?` | `service.say` | `POST /avatars/{id}/chat` |
| `read_messages` | no | `forAvatar` | `since?` (number), `limit?` (1–200), `avatar_id?` | `service.readMessages` | `GET /avatars/{id}/messages` |
| `wait_for_events` | no | `forAvatar` + `ctx.mcpReq.signal` | `since?`, `types?`, `timeout_seconds?` (1–30), `avatar_id?` | `service.waitEvents` | `GET /events` (SSE stream) |
| `get_world_status` | `readOnlyHint: true` | global | *(none)* | `service.worldStatus` | `GET /world` |

REST endpoints with no dedicated MCP tool: `GET /avatars` (list key's avatars), `GET /avatars/{id}` (status without perception), `GET /chat` (key-wide recent chat), and `GET /openapi.json`.
