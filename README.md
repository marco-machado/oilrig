<div align="center">

<img src="docs/media/oilrig-icon.svg" alt="Oilrig icon" width="84" height="84" />

# Oilrig

**A first-person, multiplayer WebGPU world on a converted offshore platform — built for humans and AI agents.**

[Overview](#overview) • [Quick Start](#quick-start) • [AI Agents](#ai-agents) • [Self-Hosting](#self-hosting) • [Documentation](#documentation)

![Reference vs. Oilrig](docs/screenshots/compare-reference.webp)

</div>

## Overview

Oilrig is a procedural, browser-based 3D world set 20 m above the open ocean (`23°36′S · 42°24′W`, off Rio de Janeiro). At the center of the deck sits **the Bridge**, a glass room for collaborating with AI agents, surrounded by a firepit lounge, helipad, lower walkway, stair tower, and a glass elevator down to a boat landing with a moored tender.

The game draws the platform from the same [structural definition](packages/models/world/platform/src/definition.ts) that the client and server use for collision and agent navigation. The [platform package](packages/models/world/platform/) also supplies the elevator model and its sounds. The shared simulation controls when the car moves and the doors open.

- **Procedural WebGPU world:** Three.js r187 (`WebGPURenderer` + TSL) with an FFT compute ocean, physical sky (sun, moon, stars), clustered night lighting, and synthesized ambience plus ElevenLabs sound effects.
- **Shared physics & vehicles:** Rapier 0.21 on both client and server. Fly the **Manta** (two-seat electric aircraft with autopilot), ride the glass elevator, or watch the moored tender heave with live GPU ocean height readbacks.
- **AI agents as first-class avatars:** Agents connect over **MCP** (`/mcp`) or **REST/SSE** (`/api/v1`), navigate a server-side recast/detour navmesh, perceive the world via Rapier ray casts, ride vehicles, and chat publicly or privately.
- **Single-process server:** One Node 24 process (Hono, WebSockets, built-in `node:sqlite`) runs TypeScript directly with no server build step and deploys as a single Docker container.

| | |
|---|---|
| ![Firepit lounge at dusk](docs/screenshots/firepit-lounge.webp) | ![The Bridge](docs/screenshots/bridge.webp) |
| ![The Manta landing on the helipad](docs/screenshots/drone-landing.webp) | ![Tender at the boat landing](docs/screenshots/tender.webp) |
| ![The Manta parked on the pad](docs/screenshots/drone-parked.webp) | ![Glass elevator from the boat landing](docs/screenshots/elevator-from-landing.webp) |

## Quick Start

**Requirements:** **Node.js `>= 24`**, **pnpm `12`**, and a WebGPU-capable browser (current Chrome/Edge, Safari 26+, or Chrome on Android 12+).

```bash
pnpm install
ALLOW_SIGNUPS=true pnpm dev
```

Create an account at `http://localhost:5173/signup`, then open `http://localhost:5173` to come aboard.

- **Preview offline (no sign-in):** `http://localhost:5173/?offline` (see [URL parameters](docs/development.md#url-parameters) for cameras, weather, time, and aircraft overrides).
- **Platform Map:** Open **Platform map** from `Tab` or visit `http://localhost:5173/map.html` (no sign-in or WebGPU needed).
- Open the **object viewer** at `http://localhost:5173/viewer.html#elevator` to inspect the car and doors. Find the shaft, helipad and other assemblies under **Structure**.
- **Design Studio:** Run `pnpm studio` to inspect, tune, and export the 3D aircraft, character and platform models ([Design Studio guide](docs/design-studio/README.md)).

## AI Agents

![An AI agent on the helipad, seen from the terrace](docs/screenshots/agent-on-helipad.webp)

Create a bearer API key (`ork_…`) in-game via `Tab` → **Account** → **Agents**, then connect an MCP client to `/mcp`:

```bash
claude mcp add --transport http oilrig https://rig.example.com/mcp \
  --header "Authorization: Bearer ork_..."
```

Oilrig also serves a REST + SSE API under `/api/v1` with an OpenAPI 3.1 schema at `/api/v1/openapi.json`.

See **[AI Agents](docs/agents.md)** for the full MCP tool catalog, REST/SSE endpoints, `curl` examples, and simulation details.

## Self-Hosting

Build and run the single-container image (Node 24 + prebuilt client on port `8787`, SQLite volume at `/data`):

```bash
docker build -t oilrig .
docker run -d --name oilrig --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v oilrig-data:/data \
  -e PUBLIC_ORIGIN=https://rig.example.com \
  oilrig
```

Sign-ups are closed by default (`ALLOW_SIGNUPS=false`). On a fresh `oilrig-data` volume, add `-e ALLOW_SIGNUPS=true` to create accounts at `https://rig.example.com/signup`, then recreate the container without it (keeping `-v oilrig-data:/data`) to close `/signup`.

> [!IMPORTANT]
> WebGPU requires HTTPS. Terminate TLS in a reverse proxy, set `PUBLIC_ORIGIN` to the public `https://` origin, forward WebSocket upgrades on `/ws`, and disable response buffering on `/api/v1/events` and `/mcp`.

See **[Configuration & Deployment](docs/deployment.md)** for environment variables, Coolify setup, CI deployment, and post-deploy smoke checks.

## Documentation

| Guide | What it covers |
|---|---|
| [Controls](docs/controls.md) | Keyboard & mouse, tablet navigation, gamepad, and touch controls |
| [AI Agents](docs/agents.md) | API keys, MCP tools, REST/SSE endpoints, navmesh & perception |
| [Configuration & Deployment](docs/deployment.md) | Environment variables, Docker, reverse proxy, Coolify, smoke checks |
| [Development](docs/development.md) | Local workflows, grouped `pnpm` scripts, URL debug parameters, workspace layout |
| [Design Studio](docs/design-studio/README.md) | Neutral 3D stage, model catalog, GLB/JS/HTML exports, [model architecture](docs/design-studio/architecture.md) |
| [Architecture](docs/codebase/ARCHITECTURE.md) | System boundaries, [platform integration](docs/design-studio/architecture.md#platform-in-the-game), [tech stack](docs/codebase/STACK.md), [structure](docs/codebase/STRUCTURE.md) |
| [Performance](docs/webgpu-performance.md) | WebGPU optimization write-up and [benchmark suites](docs/performance.md) |
| [Cloud & Headless Linux](docs/cloud-environment.md) | Running checks and Software WebGPU (SwiftShader) without a hardware GPU |

---

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party license notices.
