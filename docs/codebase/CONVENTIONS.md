# Coding Conventions

Verified on 2026-12-15 at commit `4bd0048` (focus: MCP server implementation; full repo baseline originally verified on 2026-12-06 at `81739b3`).

## Core Sections (Required)

### 1) Naming Rules

| Item | Rule | Example | Evidence |
|------|------|---------|----------|
| Files | camelCase in the client, lower-case single words in server and shared; kebab-case appears twice | `stableClusteredLighting.ts`, `runtime.ts`; `world-store.ts`, `chat-command.test.ts` | `apps/client/src/render/`, `apps/server/src/db/` |
| Functions/methods | camelCase; factories named `create*`/`make*`/`build*`; static async `create` on classes | `startServer`, `createApiKey`, `makeClock`, `buildStaticWorld`, `WorldRuntime.create` | `apps/server/src/server.ts`, `api/keys.ts` |
| Types/interfaces | PascalCase, no `I` prefix; zod schema and its type share one name | `ServerConfig`, `WorldStore`, `ClientMessage` | `apps/server/src/config.ts`, `packages/shared/src/protocol/messages.ts` |
| Classes and private members | PascalCase classes; `private` / `private readonly` keyword (528 uses), no `_` prefix (0) and no `#` fields (0) | `private readonly statements` | `apps/server/src/db/database.ts` |
| Constants/env vars | SCREAMING_SNAKE module constants; `as const` objects for groups; env vars SCREAMING_SNAKE | `IDLE_CHECK_MS`, `NET`, `PLAYER`, `DIMS`, `ALLOW_SIGNUPS` | `apps/server/src/server.ts`, `packages/shared/src/config.ts` |
| Wire & tool codes | kebab-case error and result codes; snake_case MCP tool names and tool input fields | `signed-out`, `name-taken`, `rate-limited`; `join_world`, `wait_for_events`, `avatar_id`, `timeout_seconds` | `apps/server/src/db/accounts.ts`, `api/rest.ts`, `api/mcp.ts` |

### 2) Formatting and Linting

- Formatter: none configured (no Prettier, Biome or EditorConfig file in the repo).
- Linter: none. `pnpm typecheck` and `scripts/check.ts` are the static checks.
- Most relevant enforced rules: `strict`, `verbatimModuleSyntax` (`import type` / inline `type`), `erasableSyntaxOnly` (no enums, no constructor parameter properties), `allowImportingTsExtensions`, `isolatedModules`. `noUncheckedIndexedAccess` is explicitly `false`. `scripts/check.ts` rules: `name-case` (no `toLowerCase()` on a display name; use `sameName` / `displayKey`) and `native-dialog` (no `alert`/`confirm`/`prompt` in `apps/client/src/`; use `confirmDialog()`). `scripts/check-boundaries.ts` enforces workspace isolation.
- Observed style (not enforced): single quotes, semicolons, 2-space indent, trailing commas, long lines (over 150 columns occur in `server.ts`).
- Exceptions to a check rule go on the line: `// check-allow <rule>: <reason> (until YYYY-MM-DD, approved by <person>)`. One exists, on `formerAgentId` in `apps/server/src/agents/manager.ts`. An approver that names nobody ("pending") is refused.
- Run commands: `pnpm typecheck`, `node scripts/check.ts`, or `pnpm check` for everything CI runs.

### 3) Import and Module Conventions

- Import grouping/order: Node built-ins (`node:` prefix), then third-party, then `@oilrig/shared`, then relative. Seen consistently in `server.ts`, `runtime.ts`, `tests/server/helpers.ts`; nothing enforces it.
- Use public workspace exports across package boundaries and relative paths with the `.ts` extension within a package. Three is imported from `three/webgpu`, `three/tsl` and `three/addons/...`, never bare `three` (AGENTS.md).
- `@oilrig/shared` reads dimensions and `buildPlatform` from `@oilrig/platform/definition`. Keep the visual and audio factories in the client. [The boundary check](../../scripts/check-boundaries.ts) enforces renderer-free simulation imports. Platform imports verified on 2026-12-24 at `6f68c5c`.
- Public exports/barrel policy: one barrel, `packages/shared/src/index.ts` (`export *` of each module). Apps have no barrels except `apps/client/src/ui/components/index.ts`. Named exports throughout: no `export default` in `apps/*/src`, `packages/shared/src`, `scripts` or `tests`; only the Vite, Vitest and Playwright config files have one.

### 4) Error and Logging Conventions

- Error strategy by layer:
  - Account and key operations return result objects: `{ ok: true, ... } | { ok: false, code, message }` (`db/accounts.ts`, `server.ts` `keys.create`).
  - Agent and API operations throw `AgentError(code, message, status)`. In REST (`api/rest.ts` `app.onError`), `AgentError` becomes `{ error: { code, message } }` with `err.status`, and unknown errors log `[api]` and return 500 `server-error`. In MCP (`api/mcp.ts` `run()`), `AgentError` becomes `{ content: [{ type: 'text', text: err.message }], isError: true }` (omitting `err.code` and HTTP status), and unknown errors log `[mcp]` and return `isError: true` with `'Something went wrong on the server.'`. For `move_to`, `unreachable` and `blocked` outcomes also set `isError: true`.
  - MCP tool result format (`api/mcp.ts` `ok()` / `withUnread()`): first content block is a human-readable summary line followed by `\n` + `JSON.stringify(data, null, 1)` when `data !== undefined`; if the target avatar has unread chat, a second text content block is appended with the unread notice (`call read_messages.`).
  - Socket messages are validated with `safeParse`; a bad one counts a strike, answers `bad-message`, and more than 50 close the socket (`server.ts`).
  - Configuration errors throw plain `Error` at startup (`config.ts` `publicOrigin`).
  - Client: `AuthError(code, message, status)` from `net/auth.ts`.
- Logging style and required context fields: `console.log` / `console.error` only, with a bracketed area prefix: `[oilrig]`, `[ws]`, `[world]`, `[api]`, `[auth]`, `[mcp]`. No logging library, no structured fields, no request ids. The server logs only startup and unexpected errors (8 call sites).
- Sensitive-data redaction rules: no explicit redaction code. Clients receive generic messages (`Something went wrong.`); the raw error goes to the server console only.

### 5) Testing Conventions

- Test file naming/location rule: `tests/unit/*.test.ts`, `tests/server/*.test.ts`, `tests/e2e/*.spec.ts`; a `helpers.ts` in each Vitest project. No tests beside source.
- Mocking strategy norm: no mocks. Tests drive the real motor, Rapier world and server; the only `vi.*` use is fake timers in three unit files.
- A test sets up the state it needs and does not rely on the test before it (AGENTS.md; review only).
- Coverage expectation: [TODO] none configured; see `[ASK USER]` in `CONCERNS.md`.

### 6) Evidence

- `tsconfig.base.json`, `scripts/check.ts`, `AGENTS.md` ("Conventions", rule table)
- `apps/server/src/server.ts`, `apps/server/src/db/database.ts`, `apps/server/src/api/rest.ts`, `apps/server/src/api/mcp.ts`, `apps/server/src/api/service.ts`, `apps/server/src/agents/manager.ts`
- `apps/client/src/net/auth.ts`, `packages/shared/src/index.ts`
- Terminal: grep counts for `private`, `_`-prefixed and `#` members; `console.*` call sites; `vi.*` uses

## Extended Sections (Optional)

### Repo-specific commit conventions

- Commit subjects are full imperative sentences describing behaviour (`git log`: "Mark lines read in the store before the inbox").
- No AI attribution in commits, PRs, issues or code (`.claude/settings.json` `attribution`; AGENTS.md).
- Comments explain why, often citing the failure that motivated the code (`server.ts` socket comments).
