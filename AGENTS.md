# Oilrig repository guide

## What this is

Oilrig: a first-person multiplayer WebGPU world (an offshore platform; the glass room on its deck is the Bridge, where a person works with their AI agents). Three.js r187 (`WebGPURenderer` + TSL), Rapier physics, recast-navigation, served by one Node process (Hono, `ws`, `node:sqlite`) that is deployed as a Docker container. pnpm workspace, Node >= 24, TypeScript 7. The README is the overview and guide index; detailed documentation lives in `docs/controls.md` (controls), `docs/agents.md` (REST/MCP API), `docs/deployment.md` (accounts, server/world variables and deployment) and `docs/development.md` (commands and URL parameters); read the relevant guide before changing those areas. `docs/codebase/` is a map of the codebase as it was on the date each file gives (stack, structure, architecture, conventions, testing, integrations, and the open concerns in `CONCERNS.md`): a place to start, to be checked against the code.

## Commands

```bash
pnpm dev                          # scripts/dev.ts: the Node server (8787, restarts on change) + Vite on http://localhost:5173
ALLOW_SIGNUPS=true pnpm dev       # sign-ups are closed by default; open them to make a local account at /signup
pnpm studio                       # independent Studio at http://127.0.0.1:5186/
pnpm studio:build                 # apps/design-studio/dist/design-studio.html
pnpm test:studio                  # Studio and game integration in Chrome
pnpm preview                      # production build, served by the Node server alone on http://localhost:8787
pnpm check                        # repo rules, types, unit + server tests, auth races, boundaries and isolated builds
pnpm typecheck                    # tsc for scripts, apps and tests
pnpm test                         # all Vitest projects
pnpm test:unit                    # shared code and the world, driven directly (tests/unit)
pnpm test:server                  # the real server over HTTP and WebSockets (tests/server)
pnpm test:render                  # Playwright: every quality preset renders with no console/WebGPU errors, and the pixels of the sky, rain and spray
pnpm test:auth                    # Playwright: accounts end to end
pnpm test:refused                 # Playwright: a browser without WebGPU is shown why and reported to the server
pnpm test:touch                   # Playwright: the game played by touch at a phone's size, on foot and in the drone (takes no pointer lock)
pnpm perf                         # frame times from six viewpoints (PERF_QUALITY=ultra for another preset)
pnpm screenshots                  # writes PNG captures to docs/screenshots (gitignored; the README uses .webp copies)
pnpm bench timing --dpr 2 --build new=apps/client/dist/client   # frame pacing of a built client at the baseline size; docs/performance.md has the suites
docker build -t oilrig .          # the container image (docs/deployment.md has the Coolify settings)
SMOKE_URL=https://… pnpm smoke    # checks a running deployment end to end
pnpm ui-page                      # rebuilds oilrig-ui.html (every interface element on one page) and checks it in headless Chrome
```

A single test file, or a single test by name:

```bash
pnpm vitest run --project unit tests/unit/weather.test.ts -t "physical bounds"
pnpm exec playwright test tests/e2e/render.spec.ts --workers=1 -g "tender"
```

Static checks run through `pnpm typecheck`, `scripts/check.ts` and `scripts/check-boundaries.ts`. `.github/workflows/check.yml` runs `pnpm check` and `pnpm build` on pull requests and pushes to main, then has Coolify deploy a push to main that passed (the `COOLIFY_TOKEN` repo secret).

- The server reads its settings from the environment (`apps/server/src/config.ts`): the world's variables (`DRONE_STAY_MINUTES=4 pnpm dev`), plus `PORT`, `HOST`, `DATA_DIR`, `STATIC_DIR` and `PUBLIC_ORIGIN`. `docs/deployment.md` lists them.
- The dev database is `apps/server/data/oilrig.db` (`DATA_DIR`; `:memory:` keeps nothing).
- Reuse the dev server at `http://localhost:5173` if it is running. Start a second server only when asked. Give it separate ports and a separate database directory, for example `CLIENT_PORT=5180 SERVER_PORT=8790 DATA_DIR=apps/server/data-alt ALLOW_SIGNUPS=true pnpm dev`.
- Each file of the `server` Vitest project starts its own server on a free port with a temporary database (`tests/server/helpers.ts`): sign-ups open, weather seed 5, drone away for the whole run.
- Playwright uses the installed Chrome with WebGPU flags and starts its own dev servers on 5174 (sign-ups open) and 5175 (closed), with in-memory databases. `PW_BASE_URL` (and `PW_CLOSED_URL`) point it at other servers instead.
- `scripts/*.ts` run directly under Node (`pnpm bot`, `pnpm smoke`, `pnpm sfx`, `pnpm trace:report`, `pnpm bench`).
- `pnpm build` also writes a Brotli copy beside each text file (about 5 s); the server sends it (`precompressed`).
- Frame timing is tested at a 2560×1440 viewport with a device pixel ratio of 2 (a 5120×2880 canvas on High): pass `--dpr 2` to `pnpm bench timing`, whose default is still 1. Figures at 1× and 2× do not compare (`docs/performance.md`).
- To compare two builds, freeze each with `cp -R apps/client/dist/client bench-results/builds/<name>` (gitignored), then `pnpm bench startup|count --build old=… --build new=…`, and `pnpm bench shots` + `pnpm bench diff <dirA> <dirB>` for the 29 reference pictures. The views that show the tender (`tender`, `lift`, `ref-morning`) differ by a few pixels from run to run (`docs/performance.md`).

### Browser tests on macOS

When running in the Codex sandbox on macOS, use `require_escalated` from
the first attempt for every Chrome launch, including headless Playwright tests.
Sandboxed Chrome can abort during macOS application registration and show the
user a "Google Chrome quit unexpectedly" alert. Use a temporary browser profile
and keep the dev server and non-browser checks in the sandbox.

For keyboard-only playtests, stub `Element.prototype.requestPointerLock` to
reject before loading the game. Even headless Chrome can move the user's
mouse when the game takes pointer lock.

This Playwright stub keeps keyboard input working and disables mouse look.

```ts
await page.addInitScript(() => {
  Element.prototype.requestPointerLock = () => Promise.reject(new Error('off'));
});
```

**Clicking "Come aboard" takes pointer lock and moves the real mouse**, even through a scripted click in headless Chrome. The last two tests of `tests/e2e/render.spec.ts` (in `pnpm test:render`) and the boarding flow in `tests/e2e/auth.spec.ts` do this. Warn anyone using the machine before running tests that need pointer lock. To skip the two render tests when they are unrelated to the change, use `pnpm exec playwright test tests/e2e/render.spec.ts --workers=1 --grep-invert "Esc frees|Leave returns"`.

## Cloud sessions

The Oilrig environment described in [Cloud environment](docs/cloud-environment.md) installs Node 24 and the project dependencies. Check the setup when using a different environment.

- `pnpm typecheck`, `pnpm test` and `pnpm build` work without a GPU. The default rendering suites and the part of `test:auth` that loads the world need hardware WebGPU. For a Linux smoke test without a GPU, follow the SwiftShader setup in the cloud guide. Use hardware for performance measurements and report any checks you skipped.
- The configured cloud environment has no deployment credentials for the VPS.
- The cloud `commit-msg` hook checks commits for AI attribution. Check PRs, issues and comments manually after creating or editing them. Remove any automatically added attribution footer.

## Architecture

### Shared world layout and simulation

Client and server both import `@oilrig/shared` (source `.ts`, no build step). `getLayout()` assembles the world as data with stable IDs and kinds. [layout/rig.ts](packages/shared/src/layout/rig.ts) calls `buildPlatform` from `@oilrig/platform/definition` and [layout/bridge.ts](packages/shared/src/layout/bridge.ts) `buildBridge` from `@oilrig/bridge/definition`; both add the game's lamps and props. IDs count up in construction order, so do not reorder it.

- `physics/colliders.ts` builds the Rapier world from the layout (`buildStaticWorld`). The server generates its navmesh from those colliders' triangles.
- [world/rig.ts](apps/client/src/world/rig.ts) (`buildRig`) builds everything that stands on the rig from the world packages with the game's materials. The packages add their still parts to two collectors (`Fittings`), one that the light probes see and one that they do not, so each finish is one mesh in each. The map draws the layout's elements itself (`buildStructure`). [Package tests](tests/unit/package-architecture.test.ts) check that both draw the same triangles.
- `physics/motor.ts` (`CharacterMotor`) is the one character controller: the browser predicts with it, the server simulates agents with it, the tests walk routes with it.
- `sim/` holds deterministic models evaluated identically on both sides from the shared clock: astronomy, seeded weather, the drone (schedule, flight model, autopilot), the elevator timeline, the automatic doors' sensors (what one sees is in `@oilrig/bridge/definition`; `sim/doors.ts`: the server decides for everyone, the browser applies the same rule to its own player at once).
- `protocol/` is the zod schemas for the WebSocket messages (`PROTOCOL_VERSION`) and accounts.

Change platform dimensions and structural geometry in [the platform package](packages/models/world/platform/src) (`dimensions.ts` and `rig.ts`). Keep game fixtures, collision rules and the elevator timeline in `packages/shared/src`. The Bridge's walls, roof, glass and door openings are in `shell.ts` of [its package](packages/models/world/bridge/src). Aircraft geometry and physical definitions live with their model. The shared aircraft adapter reads the selected preset from `packages/shared/src/layout/aircraft.json`.

### Private models and Design Studio

Keep all local workspaces private under `@oilrig/` with `workspace:*` dependencies. Each model lives under `packages/models/<category>/<id>`, where the category is `aircraft`, `characters`, `world` or `environment`. Keep sound effects with their model under its optional `/audio` entry. Only playback infrastructure and footsteps belong in `packages/audio` (`@oilrig/audio`). Put reusable drawing code in `packages/shared/geometry` (`@oilrig/geometry`). Use `@oilrig/model-api` for contracts, presets and the renderer-free helpers that the simulation and the models share. The editor, exports and sandbox belong to `apps/design-studio`. The server owns agent behavior.

The simulation can import only the model API and renderer-free `/definition` entries from other workspaces, including the aircraft, platform, Bridge and ocean definitions. Keep the renderers and the `/audio` entries in the client. If one of these definitions gains a source dependency, include it in the server stage of the [Dockerfile](Dockerfile).

`apps/design-studio` owns the neutral stage, catalog, reference views and export plugin. Keep the game's environment setup and client state in `apps/client`. Standalone environment models take their inputs from the host. Models never import a host or another model. Registration in the Studio is independent of the playable fleet. See [architecture and workflow](docs/design-studio/architecture.md) and run `pnpm check` after workspace changes. The isolation checks build the Studio without any game sources and load single-model exports outside the workspace.

#### Add a model package to the Studio

The Studio finds nothing by itself: a package under `packages/models` appears only after these steps. `@oilrig/platform` is the example for a large static model. To write a new package first, follow [Add a model](docs/design-studio/architecture.md#add-a-model).

1. **Dependency.** Add `"@oilrig/<id>": "workspace:*"` to [apps/design-studio/package.json](apps/design-studio/package.json), run `pnpm install` and restart `pnpm studio` if it was running. Commit the lockfile, because CI and the Docker build install with it frozen.
2. **Adapter.** In `apps/design-studio/src`, add a `create<Name>Model()` that wraps the package's `createModel()` and returns a [StudioModel](apps/design-studio/src/model.ts): `aircraft.ts`, `characters.ts`, `world.ts` or `environment.ts`, by category. `frame(view, camera)` places the camera and sets its `fov` for each view, on wide and portrait screens, and returns the orbit target (`null` for a fixed eye). Cameras, preview lights and cutaways stay here, never in the package.
3. **Size.** Keep the model in metres with its origin on the floor. The default stage has shadows out to 9 m from the origin and fog from 30 m. For a larger model set `stageScale` to its reach divided by 9, rounded up (the platform uses 7). It scales the floor, fog, shadows and near plane together.
4. **Catalog.** Append `{ ...definition, label, title, code, views, create }` to [catalog.ts](apps/design-studio/src/catalog.ts), with `definition` from `@oilrig/<id>/definition`. The first entry is the one that opens by default, and the first view is the one a model opens on.
5. **Export factory.** Add the ID to [studio-exports.ts](apps/design-studio/studio-exports.ts). The definition's ID must match the package name. `pnpm verify:models` fails if the catalog and the factories differ.
6. **Tests and docs.** Raise the model count in `tests/e2e/studio-files.spec.ts`, test the framing in `tests/unit` (`studio-world.test.ts` is the example) and update the tables in `docs/design-studio`.
7. **Verify.** Run `pnpm check`, then open every view in the Studio in Bright and Dim. `pnpm test:studio` also exports each model in Chrome.

A model that needs the renderer to be built, such as `@oilrig/ocean`, does not fit yet: `create()` takes no arguments.

### Server (`apps/server`)

- One Node process, run from the TypeScript sources (no build step; `main.ts` reads the environment and handles SIGTERM). `server.ts` (`startServer`) is everything platform-specific: HTTP through `@hono/node-server`, the game socket through `ws`, the built client's files, and the world's lifecycle.
- `/ws` upgrades do not pass through Hono: `upgrade()` in `server.ts` checks the origin and the session cookie itself, then feeds messages to `World.handle`. A signed-out socket is accepted, told why and closed, because browsers cannot read a refused upgrade.
- **Origin.** `auth/origin.ts` decides what counts as the site's own origin and whether cookies are `Secure`: `PUBLIC_ORIGIN` when set (required behind a TLS proxy, where the server sees plain HTTP), else the request's `Host`. Both `/auth` and the socket upgrade go through it.
- SQLite (`node:sqlite`, synchronous) in `db/`: `Accounts` (users, sessions, sign-in throttle) and `SqlWorldStore` (chat, API keys, saved time and weather; the doors are automatic and nothing about them is saved). **Requests interleave at every `await`:** a method that hashes (password, token, key) does so first, then reads the rows again and writes without awaiting in between. Keep that shape when changing them.
- `WorldRuntime` (`world/runtime.ts`) takes Rapier, config and a store as options and knows nothing about HTTP or sockets. Unit tests build a `World` with `MemoryWorldStore` (`tests/unit/helpers.ts`); the server supplies `SqlWorldStore`. Keep world logic in `world/`, `agents/` and `api/`, not in `server.ts`.
- The world is built on first need, and its clocks run only while a person is aboard, an agent is out or an SSE stream is open (a stream alone holds it only for `AGENT_IDLE_MINUTES` after the last person or agent left, then it is closed). Activity is checked after each socket message, API request and stream change; a 30 s timer (`checkIdle`) pauses it. `/healthz` must not build the world. Shutdown (`close()`) is a separate path from pausing: it also sends agents away and closes sockets and the database.
- **Authority model:** people send poses, and `world/validation.ts` accepts them only if physically plausible (Rapier shape casts), otherwise it sends a correction. Agents are simulated by the server at 60 Hz with the same motor and need no validation. The drone's pilot runs the flight model in the browser and streams poses; the server rejects impossible jumps.
- `api/service.ts` (`ApiService`) holds the operations behind both the REST endpoints (`api/rest.ts`, OpenAPI from the zod schemas) and the MCP tools (`api/mcp.ts`). Add behaviour there so both stay alike. An in-process event bus feeds SSE and the agents' inboxes.
- Agents advance inside the world's 20 Hz snapshot timer (`World.beforeSnapshot`), not on a timer of their own: a separate timer made a steady walk look uneven between snapshots.
- Snapshot poses are rounded for the wire only. Do not round or replace the stored `pose.p`: the validator tells a server-side move by that array's identity.
- `POST /refused` is how the page reports a visitor it turned away for want of WebGPU (`apps/client/src/refused.ts`); the server writes one `[refused]` log line (`refused.ts`), which is the only record of them. It needs no sign-in, so it stores nothing, does not build the world and stops at `cfg.refused.perHour` lines an hour.
- `/api/v1` and `/mcp` check the key in `server.ts` before the world is built; a route that needs no key (the OpenAPI document) must be answered there too, or it builds the world.
- Snapshots and weather are "droppable": a socket with too much queued skips them, and one far behind is closed (`cfg.socket`, which tests shorten through `startTestServer(vars, limits)`).

### Client (`apps/client`)

Vite app with three entries: the map, the game (`index.html` → `src/main.ts`) and the sign-up page. `src/ui-page/` is not one of them: it is the interface page, which `pnpm ui-page` builds into `oilrig-ui.html` from the game's own UI code, so a module it imports must not need three.js. In dev, Vite proxies `/auth`, `/ws`, `/api`, `/mcp`, `/healthz` and `/refused` to the Node server (`changeOrigin: false`, or the server's origin check fails). `main.ts` only wires the game together; its parts are in `src/game/`: `stage.ts` builds the renderer, the scene and the world, `game.ts` (`Game`) holds the state they share (what the server last said, and the local stand-ins offline), `session.ts` is coming aboard, leaving and the UI's handlers, `messages.ts` the server's messages, `interact.ts` the E key, `precompile.ts` the startup precompile and `frame.ts` the frame loop; `state.ts` exports `U`, the global TSL uniforms shared by materials, sky, ocean and weather; `render/pipeline.ts` is the post-processing chain; `debug.ts` parses the debug URL parameters. The game adapter in `apps/client/src/world/drone.ts` supplies simulation telemetry, lights, audio, spray and world placement to Manta or Rescue VTOL. Both use the same definitions as the shared simulation. Validate a deployment with `pnpm aircraft <model-or-preset>`. Only `--write` changes the configuration. Rebuild the client and restart the server together.

## Rules and what enforces them

When the operator corrects a mistake, fix it and add its rule here. A rule already here that nothing enforces is a repeat: enforce it in the same change (architecture, then types, then `scripts/check.ts` or a test). Drop a rule once its mistake cannot happen. An exception to a `scripts/check.ts` rule goes on the line: `// check-allow <rule>: <reason> (until YYYY-MM-DD, approved by <person>)`; the person is a name, and `check.ts` refuses a placeholder such as "pending".

| Rule | Enforced by |
|---|---|
| Compare display names with `sameName` / `displayKey` (`@oilrig/shared`), never `toLowerCase()` | `scripts/check.ts` `name-case`; `tests/unit/chat.test.ts` |
| Ask the person with `confirmDialog()` (`ui/components/dialog.ts`), never the browser's `alert` / `confirm` / `prompt` | `scripts/check.ts` `native-dialog` |
| An `/auth` handler that awaits checks the session and re-reads rows just before it writes | `pnpm verify:auth` (in `pnpm check`) |
| Outside `/auth`, write the store before memory, and move no cursor or state for a request that was dropped | Nothing: review (e313131, cbf6a96) |
| A test sets up the state it needs instead of relying on the test before it | Nothing: review (f2d9169) |
| Behaviour for REST and MCP goes in `ApiService` | Architecture: both call `api/service.ts` |
| Change platform geometry in `@oilrig/platform`. Keep world assembly and movement rules in `@oilrig/shared`. | Client and server use `getLayout()` and `CharacterMotor`. [Platform tests](tests/unit/package-architecture.test.ts) check the shared layout and client meshes. |
| Lights change `intensity`, never `visible` / `castShadow` in the game's own render | Nothing: judgment. Bake passes hide lights on purpose and the drone's clustered lights come and go with it, so a runtime guard refuses correct code (see "Rendering rules") |
| Reuse the running dev server. Start another server or run browser suites only when asked | Check port 5173 before starting a server or browser suite |
| Find the root cause before fixing, and check current sources online, not only memory; never hide the symptom | Nothing: judgment (corrected five times) |
| Do only what was asked: answer a question without changing files, gather before editing when told to, one thing at a time (asked for questions and then a plan, wait for the answers before writing the plan), and say before an action whose side effects they may not expect | Nothing: judgment (corrected five times) |
| Squash when merging a pull request: one commit on main, its subject ending in `(#N)`. Older merge commits in the history are no example | Nothing: review (#26 went in as a merge commit) |
| No AI attribution in commits, PRs, issues, comments or code | Cloud `commit-msg` hook for commits. Review everything else manually |

## Conventions

- Imports carry the `.ts` extension. `erasableSyntaxOnly` is on (no enums, no constructor parameter properties) and so is `verbatimModuleSyntax` (`import type` / inline `type`).
- Three is imported from `three/webgpu`, `three/tsl` and `three/addons/…`, never bare `three`.
- No AI attribution anywhere: commit messages, PR titles and bodies, issues, comments and code carry no "Generated with", `Co-Authored-By` or similar line naming an AI tool or model.
- Tests are behaviour tests with no mocks: they drive the real motor, the real Rapier world and the real server. Server tests use `fetch` and a `ws` client against a server they start (`tests/server/helpers.ts`).

## Rendering rules that are easy to break

From `docs/postmortem-stutter.md` and `docs/startup-shader-compile.md` (both partly describe three r186; check the code before relying on a detail):

- **Never change anything that is part of the lit-shader cache key at run time.** Toggling a light's `visible` or `castShadow` rebuilds every lit material's shader (0.5 to 3 s freezes), and the `castShadow` toggle also corrupted the renderer's MRT state. Lights change `intensity` only; the sun keeps `castShadow = true` and uses `shadow.intensity` / `shadow.autoUpdate`.
- **Under a closed sky there is no sun.** `closedSky()` in `@oilrig/sky` (`src/sky.ts`) measures how closed the cloud deck is (0 up to a cover of 0.55, 1 under a thick deck from 0.95), and the sky's shader and `Atmosphere` both go by it: change it in one place, or the sky and the light under it disagree. As it reaches 1 (rain, storm) the sun's and the moon's intensity and `shadow.intensity` go to zero and the shadow map stops being drawn, so the scene is lit by the environment map and the lamps alone. The exposure counts rain and storm as brighter daylight than they are (`gloom` in `env/atmosphere.ts`), which is what keeps them dark on screen. Clear, fair and fog are below the threshold and none of this touches them.
- **Two pieces depend on three's internals and fail silently on upgrade:** `render/stableClusteredLighting.ts` overrides a private method of `ClusteredLightsNode` and edits its lights texture (a stale override just stops running: aimed downlights then light the ceiling, and lamps that are switched off cost a lighting pass per fragment again), and `InteriorLight.compileAsync()` mirrors the internals of `LightProbeGrid.bake()` (a mismatch means a slow cold start, no error). The startup doc has the upgrade checklist.
- **A third depends on them:** `deviceArray` in `@oilrig/ocean` (`src/simulation.ts`) creates the ocean's GPU-only work buffers on the device and puts them where three's backend keeps an attribute's buffer, so three does not upload megabytes of zeros to create them. If three replaces such a buffer with its own, the simulation logs an error after the first frame (`pnpm test:render` fails on it) and frees its copy. If three stops looking there at all, nothing is logged and the buffers exist twice: `pnpm bench count` shows it (on High, the five GPU-only buffers account for 13.5 MiB of the gap between live buffer bytes and bytes uploaded at creation, across three 256² cascades). Either way the game still runs (`docs/performance.md`).
- **Check ocean mipmaps on every three upgrade.** `OceanSimulation.update()` uses three's private `textureUtils.generateMipmaps(texture, encoder)` to record all six mip chains together. A silent failure turns the sea solid white with no console error. If the function is missing or renamed, the simulation falls back to three's automatic mipmaps. See the [upgrade checklist](docs/startup-shader-compile.md#upgrade-checklist-three-r187).
- Aimed downlights and floods are clustered **point** lights with `userData.aim` / `userData.cone`, not spot lights.
- **A see-through surface that writes no depth must preserve the normal, material and velocity of the surface behind it.** Otherwise occlusion can shade its outline, reflections can disappear and motion vectors can be wrong. Set `transparent: true` and `depthWrite: false` before the first compile. In `render/pipeline.ts`, `inDepth` masks the normal and material outputs, `maskedVelocity` masks velocity and `keepBehind` blends each enabled target. Keep the alpha channel on the RGBA8 `metalrough` target for blending.
- **Rain is added after the temporal anti-aliasing.** A drop is in a pixel for one frame, and TRAA took more than half of its light away, by an amount that depended on the frame rate. With TRAA on, the rain's materials (`createRain().materials`) write nothing to the color target and their amount to the blue channel of the velocity target, and `render/pipeline.ts` adds `rain.light` times that amount at the end. Ultra's targets are at WebGPU's limit of 32 bytes per sample, so another target does not fit. `tests/e2e/particles.spec.ts` checks that the light is kept.
- **The sky is not shaded where the sea will cover it.** `frame.ts` sets `OceanSky.hiddenBelow` only around the game's own render. Anything else that renders the sky (the environment map, the probe bakes, a new pass) must see -2. The cut in `Ocean.coversBelow()` follows the significant wave height that `seaHeight` computes from the wind sea and swell spectra.
- **A capture that lights the world leaves out the sun's disc and lightning.** The environment map and the light probes hold the disc in a few texels or in none, by chance, and it is as bright as the rest of the sky together: shade then flickered with every capture. Draw such a capture inside `OceanSky.withoutFlashes()`; the sun's own light stands for the disc.
- `precompile()` in `game/precompile.ts` must see the scene as the first frame will: a new object that starts hidden, or a new render path with its own light set, needs to be covered there or it compiles on the first frame. It also sizes the clustered lights' grid before anything is compiled: three makes the grid for the first target rendered to (the probes' small bake), and enlarging it later changes every lit shader's cache key, which made the first frame build 138 shaders and 157 pipelines again. A render path that draws the scene to a target larger than the drawing buffer would bring that back.

## Verifying client changes

- Fixed scenes by URL: `?offline&cam=ref&date=2026-12-21&hour=8.4&weather=storm&q=ultra` (all query parameters — cameras, weather, drone phases, `aircraft`, `touch`, etc. — are in `debug.ts` and `docs/development.md`). `?perf` enables GPU timing and frame-gap logs; `?off=ao,bloom,traa,ssr,shadows,ocean,grass,rain,labels,probes` switches features off; `fixedres` turns automatic resolution off.
- `window.__oilrig` exposes state for checks (`stats.frames`, `perf.report()`, `tender.state`, …); the Playwright specs use it.
- If the browser pane refuses pointer lock, verify fixed views with `?offline&cam=…` URLs and `__oilrig`. Use Playwright for tests that need pointer lock.
- A hidden browser pane throttles the page to a frame every few hundred milliseconds and can stall loading: take timings and first-frame logs from Playwright or `pnpm bench`, not from the pane.
- Any edit to a client source file reloads the page; do not edit client files while someone is in a test session.
