# Development

[Back to README](../README.md)

## Local workflows

- **Default dev server:** `ALLOW_SIGNUPS=true pnpm dev` runs Vite on `http://localhost:5173` and the Node server on `http://localhost:8787`.
- **Second local instance:** Override ports and the database directory to run side by side:
  ```bash
  CLIENT_PORT=5180 SERVER_PORT=8790 DATA_DIR=apps/server/data-alt pnpm dev
  ```
- **Ephemeral database:** Set `DATA_DIR=:memory:` to keep nothing on disk.
- **Production bundle locally:** Run `pnpm preview` to build the client and serve it from the Node server alone on `http://localhost:8787`.
- **Platform Map:** Open **Platform map** from the `Tab` menu or visit `http://localhost:5173/map.html` (supports shareable anchors like `/map.html#boat-landing` and requires neither sign-in nor WebGPU).
- **Headless Linux / no GPU:** See [Run Oilrig with SwiftShader](cloud-environment.md#software-webgpu-with-swiftshader).

## Commands

### Run & build

| Command | Description |
|---|---|
| `pnpm dev` | Start Node server (`8787`, auto-restarts) and Vite (`5173`) |
| `pnpm build` | Build the production client bundle (`apps/client/dist/client`) |
| `pnpm start` | Run the Node server directly from TypeScript sources |
| `pnpm preview` | Build and serve the production bundle on `http://localhost:8787` |

### Checks & tests

| Command | Description |
|---|---|
| `pnpm check` | Check repo rules, workspace boundaries, types, unit/server tests, auth races, and isolated builds |
| `pnpm typecheck` | Type-check scripts, apps, tests, and the embedded inspector example |
| `pnpm test` | Run Vitest behaviour suites (`test:unit` and `test:server`, no mocks) |
| `pnpm test:render` | Playwright WebGPU render & interaction suite (requires GPU) |
| `pnpm test:auth` | End-to-end Playwright account and session flow |
| `pnpm test:refused` | Playwright verification of non-WebGPU fallback reporting |
| `pnpm test:touch` | Playwright mobile/touch gameplay and HUD layout suite |

### Design Studio & models

| Command | Description |
|---|---|
| `pnpm studio` | Launch [Design Studio](design-studio/README.md) to inspect/tune models, import GLBs, and export GLB, JS, or offline HTML |
| `pnpm studio:build` | Build standalone `apps/design-studio/dist/design-studio.html` with all exporters embedded |
| `pnpm test:studio` | Test cameras, controls, sandboxed files, exports, and an Oilrig flight in Chrome |
| `pnpm verify:models` | Load renderer-free definitions and import all eight JS exports with only Three.js installed |
| `pnpm verify:studio` | Build the Studio and [embedded example](../examples/modelkit/README.md) without game sources |
| `pnpm aircraft <id-or-json>` | Validate a Manta or Rescue deployment preset (add `--write` to select it for the next build) |

### Performance & assets

| Command | Description |
|---|---|
| `pnpm perf` | Benchmark frame rate and profiler breakdown across six viewpoints (`PERF_QUALITY=ultra`) |
| `pnpm bench` | Compare builds for timing, startup, resource counts, and screenshots (see [performance.md](performance.md)) |
| `pnpm screenshots` | Capture verification screenshots to `docs/screenshots/` |
| `pnpm ui-page` | Rebuild and verify the component showcase (`oilrig-ui.html`) |
| `pnpm sfx` | Regenerate or re-encode audio assets (`--encode`, `--recut`, or `ELEVENLABS_API_KEY=...`) |

## URL parameters

Load a fixed offline scene or override runtime behaviour with query parameters on `http://localhost:5173/`:

```text
http://localhost:5173/?offline&cam=ref&date=2026-12-21&hour=8.4&weather=storm&q=ultra
```

| Param | Accepted values | Notes |
|---|---|---|
| `offline` | *(flag)* | Skip server connection and run locally |
| `cam` | `ref`, `refn`, `aerial`, `deck`, `helipad`, `waterline`, `interior`, `walkway`, `bridge`, `bridge-east`, `bridge-west`, `lounge`, `tender`, `pad`, `drone`, `drone3q`, `elevator`, `lift`, `doors` | Lock to a fixed viewpoint (also implies `fixedres`) |
| `q` | `low`, `medium`, `high`, `ultra` | Quality preset |
| `hour` | Finite number (e.g. `8.4`, `11`) | Pin local time of day |
| `date` | `YYYY-MM-DD` (e.g. `2026-12-21`) | Pin UTC date for deterministic sun path & weather (only takes effect with `hour`) |
| `ts` | Number (default `0` when `hour` is pinned) | Time-scale multiplier while `hour` is set |
| `weather` | `clear`, `fair`, `overcast`, `rain`, `storm`, `fog` | Weather preset |
| `wind` | Finite number | Override `windSpeed` |
| `drone` | `approach`, `hold`, `descend`, `landed`, `depart` | Pin aircraft phase |
| `droneT` | Finite number | Seconds elapsed into the pinned `drone` phase (e.g. `cam=pad&drone=descend&droneT=14`) |
| `aircraft` | `manta`, `rescue-vtol` | Preview another aircraft without changing the deployment preset (requires `offline`) |
| `off` | Comma-separated: `ao`, `bloom`, `traa`, `ssr`, `shadows`, `ocean`, `grass`, `rain`, `labels`, `probes` | Switch off individual rendering features to measure their cost |
| `perf` | *(flag)* | Enable WebGPU timestamp queries and frame-gap logs (Metal timestamps on Apple GPUs are coarse; compare frame times instead) |
| `fixedres` | *(flag)* | Disable automatic resolution scaling |
| `touch` | *(flag)* | Force on-screen touch controls on desktop |
| `name` | String | Pre-fill the display name in the UI |

Press `F3` in-game for the compact performance overlay or `Tab` → **Performance** for full CPU/GPU/memory metrics (`window.__oilrig.perf.report()`).

## Workspace layout

```text
packages/shared/src       Shared kernel for client and server: procedural platform layout,
                          Rapier colliders, CharacterMotor, astronomy, seeded weather,
                          Manta flight model & autopilot, elevator timeline, zod schemas.
packages/model-api        Model and sound contracts, registry and preset validation.
packages/audio            Shared audio infrastructure and footsteps. Models own their other sounds.
packages/model-studio     Embeddable Three.js inspector, controls, GLB tools and sandbox.
packages/shared/geometry  Three.js geometry and instrument helpers shared by models and client.
packages/models/aircraft  Private workspaces for Manta, Rescue VTOL and the archived OR-04.
packages/models/characters Skipper, Fiddler, Courier, Medusa and Heron, one workspace per body.
packages/models/world     Platform with elevator, Bridge with doors, deck equipment, lighting,
                          furniture, landscaping and tender.
packages/models/environment Sky, ocean and particle effects.
apps/design-studio        Independent Vite app with a neutral stage, catalog, editor and offline exports.
apps/server               Single Node 24 process (runs .ts directly):
  src/server.ts           Hono HTTP app, /ws upgrade & heartbeat, static files, lazy world lifecycle.
  src/auth                /auth routes, PBKDF2-SHA256 hashing, origin checks, session cookies.
  src/db                  Synchronous SQLite (node:sqlite) for accounts, keys, chat, clock & weather.
  src/world               Authoritative state, Rapier movement validation, doors, Manta, elevator.
  src/agents              Recast/detour navmesh, 60 Hz agent bodies/tasks, ray-cast perception.
  src/api                 REST + OpenAPI 3.1, SSE event log, MCP endpoint, API keys & rate limiter.
apps/client               Three.js WebGPU renderer, TSL FFT ocean & GPU readback, physical sky,
                          procedural materials, clustered lighting, post-processing, audio, UI,
                          Platform Map (map.html) and Object Viewer (viewer.html).
```

All workspaces are private to this repository. The game and Studio import the same model factories, while the server reads only approved aircraft definitions. The client predicts local movement with the shared `CharacterMotor`, and the server validates poses against the same Rapier colliders.

Further reading: [Architecture](codebase/ARCHITECTURE.md) • [Tech Stack](codebase/STACK.md) • [Codebase Structure](codebase/STRUCTURE.md) • [Portable model architecture](design-studio/architecture.md) • [WebGPU Performance](webgpu-performance.md)
