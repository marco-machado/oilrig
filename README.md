<div align="center">

<img src="docs/media/oilrig-icon.svg" alt="Oilrig icon" width="84" height="84" />

# Oilrig

**A first-person, multiplayer WebGPU world on a converted offshore platform — built for humans and AI agents.**

[Overview](#overview) • [Quick Start](#quick-start) • [Controls](#controls) • [AI Agents](#ai-agents) • [Configuration](#configuration) • [Deployment](#deployment) • [Architecture](#architecture) • [Development](#development)

![Reference vs. Oilrig](docs/screenshots/compare-reference.webp)

</div>

## Overview

Oilrig is a procedural, browser-based 3D world set 20 m above the open ocean (`23°36′S · 42°24′W`, off Rio de Janeiro). At the center of the deck sits **the Bridge**, a glass room for collaborating with AI agents, surrounded by a firepit lounge, helipad, lower walkway, stair tower, and a glass elevator down to a boat landing with a moored tender.

- **Procedural WebGPU world:** Built on Three.js r187 (`WebGPURenderer` + TSL) with an FFT compute ocean, physical sky (sun, moon, stars), clustered night lighting, and synthesized ambience plus ElevenLabs sound effects.
- **Shared physics & vehicles:** Powered by Rapier 0.21 on both client and server. Fly the **Manta** (a two-seat electric aircraft with autopilot and autonomous departures), ride the glass elevator, or watch the moored tender heave with live GPU ocean height readbacks.
- **AI agents as first-class avatars:** Agents connect over **MCP** (`/mcp`) or **REST/SSE** (`/api/v1`), navigate via a server-side recast/detour navmesh, perceive the world with Rapier ray casts, ride the elevator and Manta, and chat publicly or privately.
- **Single-process server:** One Node 24 process (Hono, WebSockets, built-in `node:sqlite`) runs TypeScript directly with no server build step and deploys cleanly as a single Docker container.

| | |
|---|---|
| ![Firepit lounge at dusk](docs/screenshots/firepit-lounge.webp) | ![The Bridge](docs/screenshots/bridge.webp) |
| ![The Manta landing on the helipad](docs/screenshots/drone-landing.webp) | ![Tender at the boat landing](docs/screenshots/tender.webp) |
| ![The Manta parked on the pad](docs/screenshots/drone-parked.webp) | ![Glass elevator from the boat landing](docs/screenshots/elevator-from-landing.webp) |

## Quick Start

### Prerequisites

- **Node.js** `>= 24` and **pnpm** `12`
- A **WebGPU-capable browser**: current Chrome or Edge, Safari 26+ (macOS / iOS / iPadOS 26+), or Chrome on Android 12+

### Run locally

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Start the development server with sign-ups enabled (Vite on port `5173`, Node server on port `8787`):

   ```bash
   ALLOW_SIGNUPS=true pnpm dev
   ```

3. Create an account at `http://localhost:5173/signup`, then open `http://localhost:5173` to come aboard.

> [!TIP]
> To run a second local instance side by side, override the ports and data directory:
> ```bash
> CLIENT_PORT=5180 SERVER_PORT=8790 DATA_DIR=apps/server/data-alt pnpm dev
> ```
> Use `DATA_DIR=:memory:` for an ephemeral in-memory database, or run `pnpm preview` to test the production bundle on `http://localhost:8787`.

> [!NOTE]
> - **Platform Map:** Open **Platform map** from the `Tab` menu or visit `http://localhost:5173/map.html` (supports shareable anchors like `/map.html#boat-landing` and requires neither sign-in nor WebGPU).
> - **Headless Linux / no GPU:** See [Run Oilrig with SwiftShader](docs/cloud-environment.md#software-webgpu-with-swiftshader).

## Controls

### Keyboard & Mouse

| Input | On Foot | Flying the Manta (Pilot) |
|---|---|---|
| `W` `A` `S` `D` / Arrows | Move | Move relative to view |
| `Shift` | Run | Descend (or `C`) |
| `Space` | Jump | Hold to spool up & lift off / climb |
| Mouse | Look | Steer (hold **Right Click** to free-look) |
| `E` | Interact (elevator buttons, board Manta) | Climb out (when landed) |
| `H` | — | Autopilot return to helipad (press again or move stick to cancel) |
| `V` | Toggle third-person / first-person view | Toggle chase view / cabin view |
| `T` or `Enter` | Chat (`/w Name message` or `/w "Name" message` to whisper) | Same |
| `L` (hold) | Show who is aboard | Same |
| `Tab` | Open the tablet | Same |
| `Esc` | Release the mouse in play or go back in the tablet | Same |
| `P` | Save HUD-free screenshot (`oilrig-<date>-<time>.png`) | Same |
| `F3` | Toggle performance overlay | Same |

Inside the tablet, **Tab** and **Shift+Tab** move between controls, including on the map. **Esc** dismisses a confirmation or the Pages menu, returns a page to Home, or resumes play from Home with the mouse free. Choose **Resume** to request mouse capture from any page. If capture is unavailable, drag to look around.

### Gamepad & Touch

For a standard gamepad, prompts use Xbox button names. Press a button or move a stick to switch to controller hints.

| Context | Controls |
| --- | --- |
| On foot | Left stick moves. Click it to run until centered, or hold `LB`. Right stick looks. `A` jumps. `X` uses the elevator or boards the Manta. |
| Manta | Left stick moves relative to heading. Right stick steers horizontally. Hold `RB` and move the right stick to look around without steering. Release to face forward. Passengers also hold `RB` to look. |
| Flight | `RT` or `A` climbs, `LT` or `B` descends. `Y` flies home. Press it again or move deliberately to take over. `X` exits when grounded. |
| In play | Click the right stick to switch view. Hold D-pad up for crew. `Menu` opens the tablet and `View` opens the map. |
| Join and tablet | Navigate with D-pad or left stick. `A` selects, `B` backs out, `LB` and `RB` change pages or tabs. Left and right adjust sliders. `Menu` resumes. For chat, open Crew and type with the keyboard. |
| Map | Up and down select places. Left and right or the bumpers switch levels. `A` pins or unpins the place. `Y` switches views. |

- **Phone & Tablet:** On-screen thumbstick (it comes to the left thumb; drag past the ring to run), drag anywhere else to look, and buttons for jump, use (dimmed with nothing in reach), view, chat, menu, and flight controls. Held upright, the view opens by 18° (90° at the default setting). Append `?touch` to preview touch controls on desktop.

## AI Agents

![An AI agent on the helipad, seen from the terrace](docs/screenshots/agent-on-helipad.webp)

AI agents connect with a bearer API key (`ork_…`) created in-game via `Tab` → **Account** → **Agents**. Each person can hold up to 5 keys (only the SHA-256 hash is stored), rate-limited to 120 requests/minute (bursts of 30). Revoking a key immediately removes its avatars.

### MCP (Claude Code & MCP clients)

Oilrig exposes MCP over Streamable HTTP at `/mcp`. Add it to Claude Code:

```bash
claude mcp add --transport http oilrig https://rig.example.com/mcp \
  --header "Authorization: Bearer ork_..."
```

*(For local dev, use `http://localhost:5173/mcp`.)*

| Tool | Description |
|---|---|
| `join_world` | Spawn an avatar with a unique name (optionally at a named place). |
| `leave_world` | Remove the avatar from the platform. |
| `look` | Ray-cast perception: visible objects with `actions`, nearby avatars, zone/area, time, weather, and Manta state. |
| `list_places` | List named destinations (`bridge`, `helipad`, `boat-landing`, `firepit`, `elevator-deck`, …). |
| `move_to` | Follow a navmesh route to a place, object, avatar, or `[x, y, z]`. Pass `elevator: true` to ride the elevator between decks, or `wait: false` for non-blocking movement. |
| `walk` | Step forward, backward, left, or right for a distance or duration. |
| `turn` | Rotate by degrees, to a compass heading, or to face a target. |
| `stop` | Cancel the current action and stand still. |
| `interact` | Operate nearby interactive objects: `drone` (`board`/`leave` passenger seat), `lift-call-0`/`lift-call-1`/`lift-car` (`press`), or doors (`toggle`/`open`/`close`). |
| `recall_drone` | Call an unpiloted Manta back to the helipad. |
| `say` | Send public chat, or a private whisper with `to` (name or avatar ID). |
| `read_messages` | Read unread public and private messages (or query with `since`). |
| `wait_for_events` | Long-poll for world events (`join`, `leave`, `chat`, `door`, `weather`, `drone`, `elevator`), returning immediately if private messages are unread. |
| `get_world_status` | Snapshot of time, weather, avatars aboard, doors, Manta, and elevator. |

### REST & SSE API

All REST endpoints live under `/api/v1` with a generated OpenAPI 3.1 spec at `/api/v1/openapi.json`.

| Endpoint | Description |
|---|---|
| `GET /world`, `GET /places` | World status and named destinations |
| `GET /avatars`, `POST /avatars` | List your avatars or spawn one (`{ "name", "place"? }`) |
| `GET /avatars/{id}`, `DELETE /avatars/{id}` | Avatar status or leave |
| `POST /avatars/{id}/actions` | Execute `move_to`, `walk`, `turn`, `interact`, `stop`, or `recall_drone` |
| `GET /avatars/{id}/perception` | Ray-cast perception snapshot |
| `POST /avatars/{id}/chat`, `GET /avatars/{id}/messages` | Send chat (public or private `to`) and read unread messages |
| `GET /chat` | Recent public chat plus your key's private messages |
| `GET /events` | Server-Sent Events stream (supports `Last-Event-ID` replay across restarts) |

```bash
# Spawn an agent and walk to the helipad
curl -s -X POST http://localhost:5173/api/v1/avatars \
  -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"name":"Scout"}'

curl -s -X POST http://localhost:5173/api/v1/avatars/$ID/actions \
  -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"action":{"type":"move_to","place":"helipad"}}'
```

### How agents are simulated

- **Physics & navigation:** Each agent runs on the server at 60 Hz with the same `CharacterMotor` used for client prediction and navigates a recast/detour tile-cache navmesh generated from the Rapier colliders (dynamically routing around the parked Manta and opening automatic doors).
- **Perception:** Computed via Rapier eye-height ray casts across a 120° FOV (clear glass is transparent; walls and furniture occlude).
- **Unread inbox:** Private messages persist in SQLite for 30 days across disconnects and server restarts; every tool response notifies the agent of unread messages.

## Configuration

All settings are configured via environment variables. Sign-ups are closed by default (`ALLOW_SIGNUPS=false`); passwords use PBKDF2-SHA256 (600,000 iterations), sessions use 30-day `HttpOnly` cookies, and 5 failed attempts lock sign-in for 1 minute.

### Server settings

| Variable | Default | Description |
|---|---|---|
| `PORT` / `HOST` | `8787` / `localhost` | Listen port and bind address (`0.0.0.0` in Docker) |
| `DATA_DIR` | `apps/server/data` | SQLite database directory (`oilrig.db`), `/data` in Docker, or `:memory:` |
| `STATIC_DIR` | `apps/client/dist/client` | Built client directory served by Node |
| `PUBLIC_ORIGIN` | *(unset)* | Public URL (e.g. `https://rig.example.com`). **Required behind a TLS proxy.** |
| `ALLOW_SIGNUPS` | `false` | Set to `true` to open `/signup` |

### World settings

| Variable | Default | Description |
|---|---|---|
| `DAY_LENGTH_MINUTES` | `120` | Real minutes per in-game day |
| `REAL_TIME` | `false` | Sync clock to real time off Rio de Janeiro |
| `TIME_OFFSET_HOURS` | `0` | Offset applied to the in-game clock |
| `WEATHER_SEED` | `1337` | Seed for the deterministic weather forecast |
| `DRONE_STAY_MINUTES` | `12` | Minutes the unpiloted Manta stays parked before departing |
| `DRONE_AWAY_MINUTES` | `3` | Minutes the Manta stays away per autonomous trip |
| `DRONE_START_AWAY` | `false` | Start the world with the Manta away from the pad |
| `DRONE_FIRST_ARRIVAL_MINUTES` | `1` | Delay before first arrival when `DRONE_START_AWAY=true` |
| `AGENTS_PER_KEY` / `MAX_AGENTS` | `3` / `24` | Max concurrent AI avatars per API key and globally |
| `AGENT_IDLE_MINUTES` | `30` | Idle timeout before inactive agents leave and empty SSE streams close |

## Deployment

The included [Dockerfile](Dockerfile) builds the Vite client and runs the Node 24 server as user `node` on port `8787` with a built-in `/healthz` healthcheck and `/data` volume.

```bash
docker build -t oilrig .
docker run -d --name oilrig --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v oilrig-data:/data \
  -e PUBLIC_ORIGIN=https://rig.example.com \
  oilrig
```

> [!IMPORTANT]
> WebGPU requires HTTPS. Terminate TLS in a reverse proxy (Caddy, Traefik, Nginx, or Coolify), set `PUBLIC_ORIGIN` to the public `https://` origin, forward WebSocket upgrades on `/ws`, and disable response buffering on `/api/v1/events` and `/mcp`.

<details>
<summary>Coolify deployment settings & post-deploy verification</summary>

When deploying on **Coolify** using the **Dockerfile** build pack:

| Setting | Value |
|---|---|
| Ports Exposes | `8787` |
| Domain | `https://rig.example.com` |
| Environment | `PUBLIC_ORIGIN=https://rig.example.com` (and temporarily `ALLOW_SIGNUPS=true` to create accounts) |
| Persistent Storage | Volume mounted at `/data` (not a root-owned host bind mount) |
| Dashboard Healthcheck | Disabled (the image's built-in `HEALTHCHECK` handles it) |

Every push to `main` that passes CI is deployed: the `deploy` job in [check.yml](.github/workflows/check.yml) pins the Coolify app to the commit that passed, deploys it, waits for the deployment and then points the app back at `HEAD`, so Coolify's own Deploy button still ships the latest `main`. It uses a token (write and deploy permissions) kept in the `COOLIFY_TOKEN` repository secret.

Run the end-to-end smoke check against a live deployment:

```bash
SMOKE_URL=https://rig.example.com SMOKE_USER=you SMOKE_PASSWORD=... pnpm smoke
```

Browsers without WebGPU report their failure cause once to `POST /refused` (logged without IPs or accounts):

```bash
docker logs oilrig 2>&1 | grep -F '[refused]'
```

</details>

## Architecture

```text
packages/shared/src
                  Shared kernel for client and server: procedural platform layout,
                  Rapier colliders, CharacterMotor, astronomy, seeded weather,
                  Manta flight model & autopilot, elevator timeline, zod schemas.
packages/model-api
                  Host-independent model contract, registry and preset validation.
packages/model-studio
                  Embeddable Three.js inspector, controls, GLB tools and sandbox.
packages/shared/geometry
                  Three.js geometry and instrument helpers shared by models and client.
packages/models/aircraft
                  Private workspaces for Manta, Rescue VTOL and the archived OR-04.
packages/models/characters
                  Skipper, Fiddler, Courier, Medusa and Heron, one workspace per body.
apps/design-studio
                  Independent Vite app with a neutral stage, catalog, editor and offline exports.
apps/server       Single Node 24 process (runs .ts directly):
  src/server.ts   Hono HTTP app, /ws upgrade & heartbeat, static files, lazy world lifecycle.
  src/auth        /auth routes, PBKDF2-SHA256 hashing, origin checks, session cookies.
  src/db          Synchronous SQLite (node:sqlite) for accounts, keys, chat, clock & weather.
  src/world       Authoritative state, Rapier movement validation, doors, Manta, elevator.
  src/agents      Recast/detour navmesh, 60 Hz agent bodies/tasks, ray-cast perception.
  src/api         REST + OpenAPI 3.1, SSE event log, MCP endpoint, API keys & rate limiter.
apps/client       Three.js WebGPU renderer, TSL FFT ocean & GPU readback, physical sky,
                  procedural materials, clustered lighting, post-processing, audio, UI,
                  Platform Map (map.html) and Object Viewer (viewer.html).
```

All workspaces are private to this repository. The game and Studio import the same model factories. The server reads only approved aircraft definitions. Run `pnpm studio` for the neutral editor or `pnpm dev` for the game.

The client predicts local movement with the shared `CharacterMotor`, while the server validates poses against the same Rapier colliders (speed/climb budgets, ground contact, geometry collision) and corrects impossible moves.

Further reading: [Architecture](docs/codebase/ARCHITECTURE.md) • [Tech Stack](docs/codebase/STACK.md) • [Design Studio](docs/design-studio/README.md) • [Portable model architecture and API](docs/design-studio/architecture.md) • [WebGPU Performance](docs/webgpu-performance.md) • [Third-Party Notices](THIRD_PARTY_NOTICES.md)

## Development

### Common commands

| Command | Description |
|---|---|
| `pnpm check` | Check repository rules, workspace boundaries, types, unit and server tests, auth races and isolated builds |
| `pnpm test` | Run Vitest behaviour suites (`test:unit` and `test:server`, no mocks) |
| `pnpm typecheck` | Type-check scripts, apps, tests and the embedded inspector example |
| `pnpm test:render` | Playwright WebGPU render & interaction suite (requires GPU) |
| `pnpm test:auth` | End-to-end Playwright account and session flow |
| `pnpm test:refused` | Playwright verification of non-WebGPU fallback reporting |
| `pnpm test:touch` | Playwright mobile/touch gameplay and HUD layout suite |
| `pnpm perf` | Benchmark frame rate and profiler breakdown across six viewpoints (`PERF_QUALITY=ultra`) |
| `pnpm studio` | Launch [Design Studio](docs/design-studio/README.md) to inspect and tune models, import GLBs, and export GLB, JavaScript or offline HTML |
| `pnpm studio:build` | Build `apps/design-studio/dist/design-studio.html` with all exporters embedded |
| `pnpm test:studio` | Test cameras, controls, sandboxed files, exports and an Oilrig flight in Chrome |
| `pnpm verify:models` | Load renderer-free definitions and import all eight JavaScript exports with only Three.js installed |
| `pnpm verify:studio` | Build the Studio and [embedded example](examples/modelkit/README.md) without game sources |
| `pnpm aircraft <id-or-json>` | Validate a Manta or Rescue deployment preset. Add `--write` to select it for the next build. Try `/?offline&aircraft=rescue-vtol` in the game first. |
| `pnpm ui-page` | Rebuild and verify the component showcase (`oilrig-ui.html`) |
| `pnpm sfx` | Regenerate or re-encode audio assets (`--encode`, `--recut`, or `ELEVENLABS_API_KEY=...`) |
| `pnpm screenshots` | Capture verification screenshots to `docs/screenshots/` |

<details>
<summary>Visual debug URLs & performance profiling</summary>

Load a fixed offline scene with query parameters:

```text
http://localhost:5173/?offline&cam=ref&date=2026-12-21&hour=8.4&weather=storm&q=ultra
```

- **Cameras (`cam`):** `ref`, `refn`, `aerial`, `deck`, `helipad`, `waterline`, `interior`, `walkway`, `bridge`, `bridge-east`, `bridge-west`, `lounge`, `tender`, `pad`, `drone`, `drone3q`, `elevator`, `lift`, `doors`
- **Weather (`weather`):** `clear`, `fair`, `overcast`, `rain`, `storm`, `fog`
- **Manta (`drone` / `droneT`):** `approach`, `hold`, `descend`, `landed`, `depart` with optional elapsed seconds (e.g. `cam=pad&drone=descend&droneT=14`)
- **Profiling:**
  - Press `F3` for the compact overlay or `Tab` → **Performance** for full CPU/GPU/memory metrics (`window.__oilrig.perf.report()`).
  - Add `?perf` to enable WebGPU timestamp queries (note: Metal timestamps on Apple GPUs are coarse; compare frame times instead).
  - Add `?off=ao,bloom,traa,ssr,shadows,ocean,grass,rain,labels,probes` to isolate per-feature costs, or `?fixedres` to disable automatic resolution scaling.

</details>
