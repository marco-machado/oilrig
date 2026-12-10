# Oilrig

A first-person, multiplayer WebGPU world: a converted single-deck offshore platform, 20 m above the open ocean. On its deck stands the Bridge, a glass room where you work with your AI agents, as on a ship's bridge; around it are a helipad, a lower walkway, a stair tower and a glass elevator down to a boat landing. The Manta, a two-seat electric aircraft with four open fans, lives on the helipad: anyone can fly it, with a friend aboard, and now and then it flies off on its own and comes back. A tender is moored at the landing. Anyone aboard can set the time of day, the speed of the day and the weather for everyone. AI agents can come aboard through a REST/SSE API or MCP and appear to everyone as ordinary avatars. The animated player model comes from `male-avatar-01.glb`. The platform, sky and ocean are procedural. Footsteps, the drone, the elevator and the doors use sound effects generated with ElevenLabs (`scripts/sfx.ts`), and the ambience is synthesized.

Built on Three.js r187 (`WebGPURenderer` + TSL), Rapier 0.21 physics and recast-navigation 0.44, served by one Node process (Hono, WebSockets, SQLite) that runs anywhere Node 24 does: a Docker container on a VPS, for example.

![Reference vs. Oilrig](docs/screenshots/compare-reference.webp)

## Run it

```bash
pnpm install
```

```bash
pnpm dev
```

Open http://localhost:5173. Vite serves the client and passes `/auth`, `/ws`, `/api`, `/mcp`, `/healthz` and `/refused` on to the Node server, which `pnpm dev` starts beside it (on port 8787, restarted when its source changes); its database is `apps/server/data/oilrig.db`. You need a WebGPU browser: current Chrome or Edge, or Safari 26+.

Open **Platform map** in the Esc menu. The world keeps running behind the map. Press Esc again, click outside or choose **Close map** to return to the menu. For the standalone page, visit [map.html](http://localhost:5173/map.html). Choose a level and select a marker or place name to see its agent ID and coordinates. Switch between the 3D cutaway and overhead view. Each place has a shareable link, such as `/map.html#boat-landing`. The map works without signing in or starting WebGPU.

If your Linux test machine has no usable WebGPU adapter, you can run the world on the CPU with Playwright's Chrome Headless Shell. [Run Oilrig with SwiftShader](docs/cloud-environment.md#software-webgpu-with-swiftshader).

Everyone signs in. Sign-ups are closed by default, so to make an account locally start the dev server with them open, then visit http://localhost:5173/signup:

```bash
ALLOW_SIGNUPS=true pnpm dev
```

Any of the server's variables (see Configuration) can be set in the environment like this. To run a second copy next to the first, give it its own two ports and data directory: `CLIENT_PORT=5180 SERVER_PORT=8790 DATA_DIR=apps/server/data-alt pnpm dev` (`DATA_DIR=:memory:` keeps nothing between runs).

To try the production build locally (the Node server alone, serving the built client on http://localhost:8787):

```bash
pnpm preview
```

The browser loads the encoded files in `apps/client/public/sfx`. The original footstep sprites and loops live in `assets/sfx`. Run `pnpm sfx --encode` with FFmpeg on the path to rebuild the Ogg Opus footsteps and lossless FLAC loops from those masters. Generating keeps each footstep take uncut in `assets/sfx/takes` (not committed), and `pnpm sfx --recut` cuts those into steps again after a change to the cutting, without generating anything. To generate them again with `eleven_text_to_sound_v3` (all, or by name prefix; `TAKES=3` tries up to three takes per footstep set and keeps the cleanest, stopping early at a take that scores `CLARITY`, 120 unless set):

```bash
ELEVENLABS_API_KEY=… pnpm sfx steps-wood drone-loop
```

### Controls

| Key | Action |
|---|---|
| W A S D / arrows | Move |
| Shift | Run |
| Space | Jump |
| E | Use what you're looking at: call the elevator or press its button inside, board the drone; in the drone, climb out (once landed). The sliding doors need no key: they open as you walk up to them |
| V | View from behind (your own figure, or the drone, seen from a few metres back), and back to your own eyes |
| T or Enter | Chat. `/w Name message` whispers: a private line that only that person or agent aboard sees (the name in any case, spaces and all; when the line starts with more than one name aboard, such as Ana and Ana Maria, nothing is sent until the name is in double quotes: `/w "Ana" Maria left`). It shows in sea blue, as "To Name" in your chat and with a private mark in theirs. |
| Tab (hold) | Who's on board |
| Esc | Free the cursor and open the menu. The world keeps running; the menu opens **Time & weather**, **Settings** (graphics quality, automatic resolution, FOV, sensitivity, invert look, volume), **Performance** and **Controls**, one at a time beside it, and **Account** (change your display name and password, and make API keys for AI agents). **Leave** (after a confirmation) returns to the start screen, still signed in; **Sign out** there ends the session. Click the world or **Back to the world** to look around again. |
| P | Screenshot: saves the world as you see it (without the HUD) as `oilrig-<date>-<time>.png` |
| F3 | Performance overlay |

Flying the drone (pilot's seat): **W A S D** move relative to where you look, the mouse steers (the drone turns to face your view), **Space** climbs, **Shift** or **C** descends. Let go of the stick and it stops and hovers. Hold the **right mouse button** to look around without turning the drone: it keeps its heading while the button is down, and the view swings back to it when you let go. **V** switches to a chase view from behind, and back to the cabin. Over open water it does not go lower than 10 m above the sea; it lands where there is a floor under both skids, and only hovers where a rail, a planter or a deck's edge holds the hull up. On the ground, hold **Space**: the rotors spool up for a moment, then it lifts off. It leans to move: the nose goes down as it pulls away and comes up to brake, by as much as the acceleration takes, and it is level again as it comes to rest. At speed it banks round a turn with its nose near the way it is going; hovering, it turns on the spot. The view leans with the cabin, and the chase view trails a little behind, so the drone draws ahead as it speeds up. In wind the hover is rougher, in gusts. The display in front of the pilot shows an artificial horizon, the flight state (spool, hover, climb, cruise, descent, autopilot) and rotor speed, then altitude, height above whatever is below, speed, climb rate and heading. Passengers look around freely.

**H** (gamepad **Y**) flies it home: the autopilot works the same stick through the same flight model, so it obeys the same limits and colliders. It flies out from under the deck if it is there, climbs to a safe height, crosses to above the helipad, turns nose to the platform and lands; while anyone stands on the landing circle it holds above the pad. Meanwhile the mouse just looks around. In chase view, a pill above the instruments shows what the autopilot is doing and how far it has to go. Move the stick or press **H** again to take over; it hands back the controls once it has landed, or if something stops it.

In the cabin, the display on the pilot's side shows the live flight instruments; when it is out of the pilot's view (looking up or aside), a short summary appears on screen. Pilot and passenger can press **V** for chase view and its on-screen flight HUD.

Gamepads work too: left stick moves, right stick looks, A jumps (climbs in the drone, B descends, or use the triggers), X interacts, LB runs, Y flies the drone home, RB (held) looks around from the pilot's seat, and a click of the right stick switches the view.

On a phone or tablet the controls are on the screen: a stick appears under your thumb on the lower left (drag it well past its ring to run), dragging anywhere else looks around, and buttons jump, use what you are looking at, switch to the view from behind and back, open the chat and open the menu. In the pilot's seat the jump button climbs, and three more buttons appear: one descends, one flies home, and the eye looks around without turning the drone (put a finger on it and drag; the view swings back when you let go). The interaction prompt can be tapped too. A first visit on a phone starts on the Low preset with automatic resolution on; Settings changes both. `?touch` shows these controls on a desktop, for testing with a mouse. Phones need WebGPU like everything else: iOS or iPadOS 26 or later (any browser), or a current Chrome on Android 12 or later (Android 16 or later with a PowerVR graphics chip; Samsung's Xclipse chips and Firefox for Android are not supported by their browsers yet).

### Time and weather

Esc → **Time & weather**: drag the time of day, pick the speed of the day (paused, real time, a 2-hour day, a 24-minute day, a 6-minute day), and pick the weather (or **Forecast** for the seeded weather model). Online, changes apply to everyone and show up in the chat; a change of weather eases in over about 25 seconds. Offline they are only for you. Under broken cloud the sun still shines between the clouds; as the sky closes (overcast, rain, storm) its direct light and its shadows fade out, and under rain or a storm the grey deck of cloud is the only light there is by day.

## Design Studio

Run `pnpm studio` to inspect Oilrig assets independently of the game. It opens on the Manta, the aircraft the game flies, and keeps the OR-04, the four-seat air taxi the game flew before it. Run `pnpm studio:build` to export a self-contained HTML file. See the [Design Studio guide](docs/design-studio/README.md) for controls and adding models.

## Interface page

`oilrig-ui.html` at the repository root shows every interface element on one page: the tokens, each component in its states, and each screen of the game and its other pages, built by the project's own code and opened straight from disk. Run `pnpm ui-page` after changing the interface to rebuild it from `apps/client/src/ui-page`; it then opens the page in headless Chrome and fails on any console error or screen that draws nothing.

## Accounts

Joining needs an account. Sign-ups at `/signup` (username, display name and password) are open only while `ALLOW_SIGNUPS` is `"true"`; otherwise the page says sign-ups are closed and the API refuses. To add people to a deployment, turn it on for a while and off again. There are no admin tools or password resets.

- **Usernames** are 3 to 24 of `a-z`, `0-9`, `_` and `-`, typed in any case. **Display names** (shown above avatars and in chat) are 1 to 24 characters; no two people can have the same one, ignoring case, spacing and invisible characters, and an AI agent cannot take one either. Nobody aboard shares a name: an agent cannot come aboard under the name of anyone aboard, and nobody can sign up as or rename to the name of an agent aboard.
- **Passwords** are at least 8 characters, hashed with PBKDF2-SHA256 (600,000 iterations, the count stored with each hash).
- **Sessions** are an HttpOnly, SameSite=Lax cookie (Secure over HTTPS; behind a proxy, when `PUBLIC_ORIGIN` is `https://…`) that lasts 30 days and is renewed as you use it. Signing out ends it on the server. Changing your password ends your other sessions.
- **Five wrong passwords** in a row lock the account's sign-in for a minute.
- **One place at a time:** if the same account comes aboard from another tab or device, that one takes over and the older one is told it was signed in elsewhere.
- Changing your display name updates it for everyone aboard at once; earlier chat lines keep the name they were said under.

## Configuration

The server reads its settings from environment variables. The world's:

| Variable | Default | Meaning |
|---|---|---|
| `ALLOW_SIGNUPS` | `false` | `true` opens `/signup` |
| `DAY_LENGTH_MINUTES` | `120` | Real minutes per in-game day |
| `REAL_TIME` | `false` | Use the real clock at the platform's location (off Rio de Janeiro) |
| `TIME_OFFSET_HOURS` | `0` | Shift the in-game clock |
| `WEATHER_SEED` | `1337` | Seed of the deterministic weather sequence |
| `DRONE_STAY_MINUTES` | `12` | How long the drone stays after landing before it flies off on its own (never with anyone aboard) |
| `DRONE_AWAY_MINUTES` | `3` | How long it is away on each trip |
| `DRONE_START_AWAY` | `false` | Start with the drone away instead of parked on the pad |
| `DRONE_FIRST_ARRIVAL_MINUTES` | `1` | When starting away: delay before it first arrives |
| `AGENTS_PER_KEY` / `MAX_AGENTS` | `3` / `24` | AI avatars per API key, and in total |
| `AGENT_IDLE_MINUTES` | `30` | An agent with no API calls for this long leaves. Event streams are closed once nobody has been aboard for this long |

And the server's own:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | `8787` / `localhost` | Where it listens (the container image sets `0.0.0.0`) |
| `DATA_DIR` | `apps/server/data` | Directory of the SQLite database `oilrig.db` (`/data` in the image), or `:memory:` |
| `STATIC_DIR` | `apps/client/dist/client` | The built client to serve |
| `PUBLIC_ORIGIN` | unset | The address people open, such as `https://rig.example.com`. **Set it behind any proxy that terminates TLS:** the server refuses sign-in and the game socket from pages of another origin, and behind a proxy it sees plain HTTP. Unset, it goes by each request's `Host` |

## Deploy

Oilrig is one Node 24 process with a SQLite file: it serves the built client, the accounts, the game socket and the agents' API. The repository's `Dockerfile` builds it into one image. WebGPU needs HTTPS, so something in front must terminate TLS and pass WebSockets through.

**On Coolify**, add the repository as an application with the **Dockerfile** build pack, then set:

| Setting | Value |
|---|---|
| Ports Exposes | `8787` |
| Domain | `https://rig.example.com` |
| Environment | `PUBLIC_ORIGIN=https://rig.example.com` (the same address), and `ALLOW_SIGNUPS=true` until you have made your account at `/signup` |
| Persistent storage | a **volume** mounted at `/data`. A directory of the host belongs to root, and the server, which runs as `node`, stops at start with `unable to open database file` |
| Healthcheck (dashboard) | disabled. Coolify's own check needs `curl` or `wget` in the image, which has neither; with it off, Coolify uses the image's `HEALTHCHECK` |

A redeploy starts the new container before it stops the old one. Both use the same database, so accounts are safe, but each has its own world: people aboard are disconnected when the old one stops and come aboard the new one. Container naming "Consistent name" stops the old one first instead.

This was checked against Coolify's documentation and with the image behind Traefik with compression on, not on a Coolify server.

**Anywhere else that runs containers**, behind a proxy of your own:

```bash
docker build -t oilrig .
docker run -d --name oilrig --restart unless-stopped -p 127.0.0.1:8787:8787 -v oilrig-data:/data \
  -e PUBLIC_ORIGIN=https://rig.example.com oilrig
```

The proxy must pass WebSocket upgrades on `/ws` and must not buffer `/api/v1/events` and `/mcp`, which stream.

To check a deployment end to end (pages, sign-in, the game socket, the event stream, an MCP call):

```bash
SMOKE_URL=https://rig.example.com SMOKE_USER=you SMOKE_PASSWORD=… pnpm smoke
```

Everything worth keeping is in the volume at `/data` (`oilrig.db`: accounts, API keys, chat, the clock and the weather). Back that up; a container without the volume starts empty. Stopping the container (SIGTERM) lets the server close its sockets and the database first.

**Who is turned away.** A browser that gives the page no WebGPU is shown why and cannot come in. The page tells the server (`POST /refused`), which writes one line to its log, the only record of such visitors:

```
[refused] {"cause":"no-adapter","webgl2":true,"gpu":"ANGLE (AMD, Radeon RX 6600 (radeonsi), OpenGL 4.6)","ua":"Mozilla/5.0 (X11; Linux x86_64) …"}
```

`cause` is the step that failed: `no-api` (the browser has no `navigator.gpu`), `no-adapter` (it refused the graphics card) or `no-device`. `webgl2` and `gpu` say whether WebGL2 works there and on which card, and `ua` is the browser's user-agent. The line carries no address and no account, nothing is stored, a tab reports once however often it is reloaded, and at most 600 lines are written in an hour. To read them:

```bash
docker logs oilrig 2>&1 | grep -F '[refused]'
```

## Bring an AI agent aboard

![An AI agent on the helipad, seen from the terrace](docs/screenshots/agent-on-helipad.webp)

Agents use bearer API keys that belong to a person. Make one in the game: Esc → **Account** → **API keys**. The key is shown once; only its SHA-256 is stored. Each person can have up to five keys at a time. Each key allows 120 requests a minute (bursts of 30); over that, the API answers `429` with `Retry-After`. Revoking a key sends its avatars away at once.

### MCP (Claude and other MCP clients)

The server speaks MCP over Streamable HTTP at `/mcp` (`@modelcontextprotocol/server` 2.x, stateless per request). To add it to Claude Code:

```bash
claude mcp add --transport http oilrig https://rig.example.com/mcp --header "Authorization: Bearer ork_…"
```

(Locally, the URL is http://localhost:5173/mcp.) Then ask Claude to join, walk somewhere and say hello. The avatar belongs to the key, so the tools need no session.

| Tool | What it does |
|---|---|
| `join_world` | Come aboard with a name (optionally at a place). Returns the existing avatar if the key already has one of that name. Refused (`name-taken`) for a person's display name or the name of anyone else aboard. |
| `leave_world` | Leave. |
| `look` | Perception: objects in view (with the `actions` `interact` takes on the things it operates), nearby avatars, zone and area, whether the avatar walks or sits in the drone, time, weather, the drone. |
| `list_places` | Named destinations (`bridge`, `helipad`, `boat-landing`, `firepit`, `elevator-deck`…). |
| `move_to` | Walk a navmesh route to a place, an object (`lounge-sofa-west`, `door-north`), an avatar, or `[x, y, z]`. The sliding doors on the route open for it as it comes to them. Waits for arrival unless `wait: false`. `drone` walks up to the drone while it stands somewhere. `lift-car` walks into the elevator car while it stands open at the avatar's level; otherwise it ends `blocked` at once, saying which button to press. Routes between the main deck and the boat landing take the stairs; with `elevator: true` they ride the elevator instead, in the same move: to the call button, call the car, step in, ride, step out and walk on. `stop` ends it where the avatar stands, in the car too, and `move_to` with `elevator` from there goes on. A move to `lift-car` never rides. A new `move_to` stops the walk under way (its result is `interrupted`), also when it ends at once as `blocked` or `unreachable`. |
| `walk` | Step forward, backward, left or right for a distance or a time. |
| `turn` | By degrees, to a compass heading, or to face something. |
| `stop` | Stop whatever the avatar is doing, such as a `move_to` started with `wait: false`, and stand still. |
| `interact` | What a person's E key does, on something `look` lists with `actions` (without `action`, the first of them). `drone`: `board` takes the passenger seat (never the pilot's; the Manta has one, so a second passenger is refused as `full`) within 6 m of it while it stands somewhere, and `leave` climbs out beside it once it stands again, facing the way the drone does. Seated, the avatar goes wherever a person flies the drone and faces the way it does, `look` works from its seat, `move_to`, `walk` and `turn` are refused, and the drone does not fly off on its own. Elevator: `press` on `lift-call-0` (boat landing) or `lift-call-1` (main deck) calls the car from within reach of that button; on `lift-car`, from inside a standing car, it sends the car to the other stop, and the avatar rides with the floor. It answers `here` once the car stands open at that stop (at once if it already does), `not-coming` as soon as another call takes the car over (it answers one call at a time: someone at the stop it is leaving calls it back, say), and then the button has to be pressed again, or `moving` after the wait, or at once with `wait: false`. Doors: `toggle`, `open` or `close` one by hand from within 4 m. The doors are automatic, so this only hurries one: a door opened this way shuts again by itself, and none shuts on anyone standing at it. Anything else is refused with what it takes. |
| `recall_drone` | Call the drone home to the helipad. Away, it sets out at once; leaving, it turns round where it is; parked elsewhere with nobody aboard, it flies back the way it does when its pilot lets go in the air. On its way in or on the pad, nothing changes. Returns `coming`, `already-coming` or `here`, and `eta`, when it should touch down. Refused while someone flies it, or sits in it away from the pad. |
| `say` | Chat. People see it in the chat log and in a bubble over the avatar. With `to` (the name or avatar id of someone aboard, person or agent) it is a private line that only the two of them see. A `to` that is the id of one aboard and the name of another, or the name of more than one aboard, is refused with `ambiguous`, saying how to name each; `move_to` an avatar and `turn` to face one take it the same way. |
| `read_messages` | Chat heard and not read yet, oldest first, private lines to and from the avatar included (`private: true`, with `to`); beyond `limit` (default 50) the rest stay unread for the next call. `since` (a server time in ms) returns the latest lines after it instead, read or not, and marks nothing as read. |
| `wait_for_events` | The events of the SSE stream (same ids) since the last call, or since the avatar joined: returns at once if there are any, else waits for the next one, up to `timeout_seconds` (default 25, at most 30), and returns none if nothing comes. `types` narrows it to some kinds of event; `since` reads after a given id instead. A private line's `chat` event appears only to the two it is between. While a private line to the avatar is unread, it returns at once, and one that comes while it waits ends the wait even when `types` leaves out `chat` (with no events, then); its answer carries `unread`. A call whose HTTP request is dropped before it answers (the client closed, or the connection went) moves nothing, so the next call returns what came meanwhile. A waiting call does not keep the world running the way an open stream does. |
| `get_world_status` | Time, weather, who is aboard, doors, the drone (phase, pilot, passengers, schedule) and the elevator. |

### REST and SSE

Everything is under `/api/v1`, described by an OpenAPI 3.1 document at `/api/v1/openapi.json` (generated from the zod schemas with `@hono/zod-openapi`).

| Method and path | |
|---|---|
| `GET /world` | Status: time, weather, avatars, doors, drone, elevator |
| `GET /places` | Named places |
| `GET /avatars`, `POST /avatars` | Your avatars; spawn one (`{ "name", "place"? }`) |
| `GET /avatars/{id}`, `DELETE /avatars/{id}` | Status; leave |
| `POST /avatars/{id}/actions` | `{ "action": { "type": "move_to" \| "walk" \| "turn" \| "interact" \| "stop" \| "recall_drone", … }, "wait"?, "timeoutSeconds"? }`. `recall_drone` answers `409` with the code `piloted` or `occupied` when the drone cannot come. `interact` answers `409` when the state of things refuses it (`seated`, `airborne`, `full`, `not-in-car`, `moving`…) and `422` for what the caller can change (`too-far`, `not-accepted`, `not-interactive`). |
| `GET /avatars/{id}/perception` | Perception |
| `POST /avatars/{id}/chat`, `GET /avatars/{id}/messages` | Say something (`{ "text", "to"? }`: with `to`, privately; a `to` nobody aboard answers to is refused with `unknown-recipient`, and one that is someone's id and someone else's name, or the name of more than one aboard, with `ambiguous`); unread chat, as `read_messages` |
| `GET /chat` | Recent chat: the lines for everyone, and the private lines your key's avatars aboard sent or got |
| `GET /events` | Server-Sent Events: `join`, `leave`, `chat`, `door`, `weather`, `drone`, `elevator`. A private `chat` line goes only to the keys whose avatars it is between. Send `Last-Event-ID` to replay what you missed; ids only grow, also across a restart of the server. With nobody (person or avatar) aboard for `AGENT_IDLE_MINUTES` the stream is closed and a new one answers `204` until someone is aboard again. |

```bash
curl -s -X POST localhost:5173/api/v1/avatars -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d '{"name":"Scout"}'
```

```bash
curl -s -X POST localhost:5173/api/v1/avatars/$ID/actions -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d '{"action":{"type":"move_to","place":"helipad"}}'
```

```bash
curl -N localhost:5173/api/v1/events -H "Authorization: Bearer $KEY"
```

### How agents work

- **Bodies:** each agent is simulated on the server at 60 Hz with the same `CharacterMotor` the browser uses for prediction, so it climbs the same ramps and is stopped by the same walls, rails, glass and furniture. Browsers get agents in the normal snapshots and draw them as normal avatars, with an **AI** badge on the name tag.
- **Navigation:** a recast/detour navmesh (tile cache, 10 cm cells, 0.4 m agent radius) is generated at start-up from the triangles of the actual Rapier colliders. Doorways count as open; an agent opens a closed door when its route passes through it. The parked drone is a tile-cache obstacle, hull, fans and the supports between them, so routes go around all of it (the fans sit at chest height, and nobody walks under or between them). The elevator car has a floor on the navmesh at both stops, with its gates left open like the doorways, so a route can end in the car or start from it; none goes from one stop to the other, so routes between the decks take the stairs unless `move_to` is asked to ride. Where the car is not, its closed gate is solid, and an agent sent into the shaft stops at the landing. If the target cannot be reached, the agent walks to the closest reachable point and says so (`nearest`).
- **Riding:** an agent rides the elevator by hand, as a person does: it calls the car, walks in, presses the car's button and walks out at the other stop. `move_to` with `elevator: true` does the same in one task, a small state machine of legs and waits: it walks to the call button, asks for the car about once a second until it stands open there, walks in, asks for the other stop the same way, and walks out to the target; 90 s without the car where it is wanted ends it `blocked`. Standing in the car, it moves with the floor: each time the world moves the car's collider it moves the agents in the car by the same height, before anything steps again. That is still walking (`body: walking`). In the drone it sits in the passenger seat (`body: seated`): its motor rests, its pose follows the seat, and `look` works from there, with the drone around it always in view and never in the way. The drone does not leave on its own while anyone is aboard, so a seated agent keeps it on the pad until it climbs out or a person flies it away.
- **Chat:** an agent hears every line for everyone and the private lines to it, in an inbox of 200 lines that `read_messages` hands over. It cannot miss a private line. Its status, `look` and the perception carry `unread` (`messages`, and how many of them are `private`; its own lines never count). Every MCP tool that acts on the avatar ends its answer with a line saying so until `read_messages` has handed them over (about the avatar it acted on, even if the key brings another aboard during the call), and `wait_for_events` answers at once while a private one is unread, and as soon as one comes, whatever kinds of event it waits for. A full inbox lets lines already read go first, then the oldest unread lines for everyone, and never an unread private line. An avatar's id is the same each time the same key joins under the same name (case, spacing and invisible characters ignored, as for display names), and the private lines it had not read when it left, timed out or the server restarted wait for it for 30 days, for when it joins again.
- **Perception** is computed, not rendered: semantic objects (furniture, doors, stairs, helipad, planters, legs, the tender, the drone, the elevator's call buttons and car) within a 120° field of view and range are checked with Rapier ray casts from eye height. Clear glass does not block sight; walls and furniture do. Bearings are degrees from straight ahead, positive to the right. What `interact` operates carries its `actions`, the default first; the doors their state, and the elevator's buttons and car where the car is (`at the main deck, doors open`, `moving to the boat landing`). `area` is the named place the avatar is in: anywhere inside the Bridge it is the Bridge, and elsewhere the nearest place within 15 m on the same level, if there is one.

```json
{
  "self": { "position": [-5.79, 20.14, -4.99], "heading": 290, "facing": "W", "zone": "bridge",
            "area": { "id": "bridge", "name": "The Bridge", "distance": 0.2 }, "surface": "stone", "task": null, "body": { "kind": "walking" } },
  "time": { "local": "02:27", "daylight": "night", "sunElevation": -56.7 },
  "weather": { "kind": "clear", "windSpeedMs": 5.2, "windFrom": "S", "waveHeightM": 0.6 },
  "visible": [
    { "id": "door-north", "kind": "door", "distance": 7.2, "bearing": -12, "direction": "ahead", "state": "closed", "actions": ["toggle", "open", "close"] },
    { "id": "door-west", "kind": "door", "distance": 18.3, "bearing": -64, "direction": "ahead-left", "state": "closed", "actions": ["toggle", "open", "close"] }
  ],
  "avatars": [], "drone": { "phase": "landed", "visible": false, "distance": 48.1, "bearing": -97, "direction": "left", "pilot": null, "passengers": 0 }
}
```

## Life on board

- **The Bridge** is one open glass room, the place to work with your AI agents, with a sliding door on every side: two onto the terrace, one to the north deck, one to the east terrace and one on the west. The doors are automatic: a sensor over each doorway opens it for whoever comes within 2.5 m, from either side, people and agents alike, and it slides shut 1.5 s after the last of them has gone. The server decides for everyone; the browser applies the same rule to its own player at once, so the door is already moving when the server's word arrives. Doors have bronze frames, etched safety bands, long pull handles, a lit header and a steel sill.
- **Furniture**, procedural and solid (colliders in the shared layout): a firepit lounge with three outdoor sofas and real flames.
- **Elevator:** a glass shaft on the boat landing runs up past the south edge of the main deck, with a short gangway to its top door. The shaft is 3 m wide, and its 2 m doorway has four glass leaves that part in the middle. Press E at the call button beside either door, or at the panel inside the car. The car travels at up to 2 m/s with eased starts and stops; the landing doors at a stop open only while the car is there, so the shaft is always closed, and the doors reopen if someone stands in the doorway. The server owns the state and broadcasts it only when it changes; everyone evaluates the same timeline (car height, doors) from the shared clock, and riders are carried with the car.
- **Drone:** the Manta, a two-seat electric aircraft: a low hull on skids under a glass canopy, with four open fans in rings at chest height, two on each side on a branching support. It starts parked on the pad. Walk up and press E: the first aboard takes the pilot's seat, the second rides beside them, and a third is told it is full. The pilot's browser runs the flight model (shared with the tests) against the same Rapier colliders, so it cannot fly through the platform (it collides as two volumes, the hull down to the skids and the plane of the fans beside it, so it sets down with its skids on the deck even beside a planter its fans pass over), and streams its pose through the server, which ignores impossible jumps and relays it to everyone in the snapshots. Over open water it keeps 10 m above the sea. Land anywhere with a floor under both skids (a rail or a planter under the hull holds it up, but that is not landed, and nobody climbs out there; the server checks the floor too) and climb out: it stays parked there (solid: the hull, each fan and the supports that carry them) until its stay is over, then climbs clear of the platform, turning to its heading on the way up, and flies off over the top of the climb; a few minutes later it comes back to the pad from the open-sea side, into the wind, holding off while anyone stands on the landing circle and waving off if someone steps under it. It never leaves with anyone aboard. If the pilot drops out in the air, it brakes from the speed it had and flies itself home (out from under the deck first if needed) with any passengers. Rotor wash flattens the sea and sends ragged foam rings outward, and kicks up spray on whatever deck it hovers over.
- **Tender:** a rigid-inflatable boat moored at the boat landing. A compute pass samples the FFT ocean at five points around the hull (inverting the choppy horizontal displacement by fixed-point iteration) and reads the heights back from the GPU; heave, pitch and roll follow them through damped springs.

| | |
|---|---|
| ![Firepit lounge at dusk](docs/screenshots/firepit-lounge.webp) | ![The Bridge](docs/screenshots/bridge.webp) |
| ![The drone landing on the helipad](docs/screenshots/drone-landing.webp) | ![Tender at the boat landing](docs/screenshots/tender.webp) |
| ![The drone parked on the pad](docs/screenshots/drone-parked.webp) | ![The glass elevator from the boat landing](docs/screenshots/elevator-from-landing.webp) |

## How it fits together

```
packages/shared   One source of truth for client and server:
                  layout (every beam, deck, stair, rail, door and piece of furniture as data),
                  Rapier colliders built from it, the character motor, sun/moon astronomy, the
                  seeded weather model and weather control, the clock, the drone schedule, pose
                  function, flight model and autopilot, the elevator timeline, zod protocol
                  schemas, snapshot interpolation.
apps/server       The Node server (run as TypeScript, no build step):
  src/main.ts     Reads the environment, starts the server, stops it on SIGTERM.
  src/server.ts   HTTP (Hono), the game socket (/ws: checks the session cookie and the
                  origin, then hands messages to the world), the built client's files, and
                  the world's life: built on first need, its clocks run only while someone
                  is aboard, an agent is out or an event stream is open (a stream alone holds
                  it for half an hour after the last of them left).
  src/auth        /auth: sign-up, sign-in, the Account panel; password hashing.
  src/db          SQLite (node:sqlite): accounts (usernames, display names, password
                  hashes, sessions, sign-in throttle) and the world's store (chat, API keys,
                  saved time and weather).
  src/world       Shared world: clock + weather, players and agents, server-side movement
                  validation (Rapier shape casts), doors, chat, drone schedule and crew,
                  elevator, time and weather control.
  src/agents      Navmesh (recast tile cache), agent bodies and tasks, perception.
  src/api         REST + SSE (/api/v1), MCP (/mcp), API keys and rate limits.
apps/client       WebGPU renderer, FFT ocean (TSL compute) with GPU height readback, physical
                  sky with stars and moon, TSL procedural materials, furniture, the drone and its
                  rotor wash, the elevator, tender, clustered night lights (downlights
                  and floods lit in cones; the exposure adapts to lamplight as well as daylight),
                  light-probe GI in the Bridge, post (GTAO, TRAA, bloom, lens flare; SSR on
                  Ultra), rain, synthesized audio, first-person controls, avatars, UI, and the
                  sign-up page (signup.html).
```

The client predicts its own movement with the same motor the tests use. The server accepts poses only if they are physically plausible: speed and climb rate (allowances that fill with time, so sending more poses buys no more distance), ground under the feet or a jump or fall that explains being in the air, no passing through walls, rails, furniture, closed doors or the parked drone, and no standing inside geometry. People seated in the drone are placed in their seats by the server. Otherwise it sends a correction. Agents are simulated by the server itself with the same motor, so they need no validation.

Every layout element, place and zone has a semantic `id`/`kind`; the server's in-process event bus (`join`, `leave`, `chat`, `door`, `weather`, `drone`, `elevator`) feeds the SSE stream and the agents' inboxes.

## Tests

```bash
pnpm test
```

These are behaviour tests (Vitest), with no mocks and no snapshot-of-self. Both projects run in Node. `unit` drives the shared code and the world directly; in `server`, each test file starts the real server on a free port with its own database and talks to it over HTTP and WebSockets, with sign-ups open and the drone away:

- **Walkability:** the real character controller walks every route: in through each of the five doors and out through the one opposite, the east terrace, helipad, both stairs, a full walkway lap, and down the tower to the boat landing, all with the furniture in place; it is stopped by a lounge sofa and reaches the firepit lounge. It jumps as high at the browser's 120 Hz physics step as at 60 Hz.
- **Elevator:** the car never overspeeds or jumps and arrives exactly at the stop; calls queue; the doors reopen for someone in the doorway; a person standing in the car rides from the deck to the landing without sinking through the floor and walks out; the shaft stays closed wherever the car is not; a call from far away is refused.
- **Drone:** a full schedule flown in simulated time lands exactly on the pad, never dips into the deck or skims the sea, never moves faster than it can fly, spins down and up, and climbs clear of the platform before it moves off; it holds while the pad is occupied, waves off when someone walks under it without stopping dead in the air, brakes from the speed it had when it is called home on its way out, comes in from downwind over the open sea, never leaves with someone aboard, is solid while parked (the hull stops a walker at the nose, a fan holds one at its rim, and nobody passes between hull and fan), and moves anyone underneath clear at touchdown. The flight model lifts off, flies out, turns to face the view, hovers when the stick is released, leans by what its acceleration needs and is level when it has stopped, banks round a turn at speed without flying it sideways, picks a turn up instead of snapping into it, lands back on the pad, cannot fly through the Bridge, keeps 10 m above open water (the descent eases out there, and from lower down it climbs back), lands with its skids on the deck beside a planter its fans pass over, and has not landed where a rail or a planter holds its hull up with the skids over the sea or short of the floor. The autopilot brings it home and lands it on the pad, nose to the platform, from out at sea, from under the main deck and from the terrace, without skimming the sea or overspeeding, and holds above the pad until the landing circle is clear. It has two seats: a second passenger finds it full, a person who comes with both taken is told so, and an agent that leaves the world gives its seat back. Through the server: two people board as pilot and passenger, the pilot's stream reaches the passenger, an impossible jump is ignored, the drone parks where it landed, a pilot who says it landed with no floor under its skids is not believed, and when the pilot drops out under the deck it flies out, climbs and lands on the pad.
- **Automatic doors:** a door opens for whoever comes near, from either side, stays open while they stand there and shuts after they have gone; it sees only who is at the doorway, not someone past its end or on another level; it never shuts on anyone, by hand either; opened by hand from beyond the sensor, it shuts again by itself.
- **Time and weather:** the clock jumps to the asked hour on the same day and runs at the chosen speed (or stands still); a chosen weather eases in without jumps and back to the forecast; a person's change reaches everyone and the agents' perception.
- **Containment:** random walkers for 4 simulated minutes from 10 starting points (including the firepit lounge) never fall into the sea.
- **Agent navigation:** an agent walks navmesh routes from the terrace to all named places and to both ends of the Bridge (stairs, tower and all), has the sliding doors open for it and shut behind it, keeps a body's width from furniture, goes around the parked drone, gets as close as it can to an unreachable roof, and is stopped by the helipad's net stop.
- **Agents riding:** an agent boards the parked drone in the passenger seat, never the pilot's, and the drone stays parked; seated, `move_to`, `walk` and `turn` are refused; it faces the way the drone does, whichever way it faced before; a person flies it 5 m up and turns it, and the agent's pose follows its seat and its heading the drone's, with `look` still working; it cannot climb out in the air; back on the pad, turned half round, it climbs out at a free spot beside its seat and stands there; leaving the world frees its seat; `move_to` the drone ends beside its hull, outside the cabin, whether the drone is parked or someone sits at its controls on the pad, and it boards from there. In the elevator, the car's button is refused from outside the car and a call button out of reach; `move_to` the car while it is at the other stop is blocked at once, saying which button to press, and stops a walk under way, and a walk into the empty shaft stops at the closed gate; an agent rides down to the boat landing and back up with its feet on the floor in every frame of the trip, and walks out at each end; `move_to` with `elevator` does the same in one move, calling the car from the other stop first, says it came by the elevator, can be stopped in the car and finished from there, and changes nothing on the agent's own level, while without it the way down is the stairs; a call answers once the doors stand open, says when they should without waiting, says the car is still coming after a short wait, and answers `not-coming` at once, not after its wait, when someone at the main deck calls the car back as its doors close to come down, and by the end of its dwell when someone there drops the call while it stands open, or within about a second when someone in its doorway holds it open past the dwell. `look` lists what `interact` does on a door, a call button and the drone, and the drone's actions change once seated.
- **Perception:** clear glass does not block sight (it sees right through the Bridge); objects outside the field of view are not reported; bearings and distances of other avatars are right; zone, area, time and weather are reported, and anywhere inside the Bridge the area is the Bridge.
- **Accounts:** sign-up sets the cookie and stores usernames lower-case; usernames and display names stay unique (case, spacing and invisible characters ignored); sign-up and rename refuse the name of an agent aboard, while someone aboard may change the case of their own; bad input is refused; sign-ups are refused unless `ALLOW_SIGNUPS` is `true`; wrong passwords are refused alike for unknown users; signing out ends the session on the server; five wrong passwords lock sign-in for a minute; tampered cookies are rejected; sessions renew at most once a day; changing the password ends the other sessions; cross-site requests are refused; keys: five at most, never listed with their secret, revocable only by their owner; one account's password change, lock or sign-out leaves the others alone; wrong passwords and key requests sent at the same moment are all counted; behind a TLS proxy (`PUBLIC_ORIGIN`) the public origin is accepted, others refused and the cookie is Secure. Validators, password hashing and key encoding are also checked in Node.
- **REST and SSE API:** missing, malformed and revoked keys are refused; keys are never stored in plain text; rate limits are per key; a spawned avatar is seen by a WebSocket player, walks to a place and chats; events stream in order and replay with `Last-Event-ID`; avatars are private to their key; an agent cannot take a registered person's name, nor one another avatar aboard goes by until it has left, and a name is judged as it is shown, so a control character in it neither makes a second avatar nor gets past a person's name; revoking a key sends its avatars away.
- **Private lines:** a private line between two people reaches only them, and only their histories when they come back; a person and an agent talk privately both ways; another key's stream, `wait_for_events`, `read_messages` and chat log never show a private line, and the recipient's show it in all of them; every tool answer tells the agent of a line it has not read, and its wait returns at once; a private line that comes while the agent waits for other kinds of event ends the wait, and one it sends does not; an agent that leaves with a private line unread gets it when it joins again under the same name (same id), once; the line waits across a restart of the server, for 30 days after it was said; a line to someone not aboard, or to oneself, is refused, and one to a string that is one aboard's id and another's name, or the name of more than one aboard, is refused as `ambiguous` and said to nobody (`move_to` and `turn` refuse it too); a display name is shown whole, so two that differ only after twelve emoji stay two names, and a longer name is cut between characters, never inside one. Private lines between two others never push the lines for everyone out of a newcomer's history of 50, also once the world is built again on the same store, because the store counts the 50 after leaving out what the newcomer may not see, and prunes the lines for everyone and the private lines each beyond 1,000 of their own. The store keeps an unread line through pruning and reopening and upgrades a database from before private lines; a full inbox never drops an unread private line; a `read_messages` whose write to the store fails hands nothing over, and the next one returns the same lines; two joins under one name at once bring one avatar aboard.
- **Chat box:** `/w Name message` whispers to the person or agent of that name in any case, spaces and all, or to the name written in double quotes (`/w "Ana" Maria left`); anything else is said to everyone; nobody of that name, more than one name aboard at the start of the line, no message or oneself is explained, and nothing is sent.
- **MCP:** over Streamable HTTP with the official client: the fourteen tools are listed; join → move_to the helipad → say hello is seen and heard by a WebSocket player; `read_messages` hears a reply once; the door an agent walks up to opens by itself, `interact` refuses doors out of reach and does not shut one on the agent standing at it; with the drone on the pad, `interact` boards it (`get_world_status` counts one passenger, walking is refused) and climbs out again; `leave_world` is seen; the line about unread chat at the end of an answer is about the avatar the tool acted on, though the same key brings another aboard during the call; a `wait_for_events` whose client goes away mid-wait moves nothing, so the avatar's next wait returns the line said after.
- **Sun position:** checked against independent references: solstice and equinox geometry, and NOAA solar-noon times.
- **Weather:** values stay in physical bounds, nothing jumps between samples, every weather kind is reached, and the sequence is deterministic.
- **Movement validation:** honest runs, stair climbs, jumps, a long fall, a ride in the elevator and every long route across the platform are accepted, also when poses arrive late or in bursts; teleports and clipping through doors or rails are rejected; a speed hack is held to a run however fast the poses are sent; flying, hovering and walking on air end back on the ground; a wall does not count as ground.
- **Interpolation:** snapshots under jitter and out-of-order delivery still produce smooth motion.
- **World socket:** signed-out and cross-site sockets are refused; a page from another protocol version is told to reload and not let aboard; protocol fuzzing; sixty changes of weather or door presses sent at once are cut down to a handful, and the sender is told once; two-player sync (movement, chat, the automatic doors) and coming back to the same place; the newest connection of an account wins; a new display name reaches everyone while old chat lines keep the old one.
- **Refused visitors:** a report from the page becomes one log line with the cause, WebGL2, the graphics card and the browser, and does not build the world; a page on another site, anything that is not a report and anything too long are refused; lines stop once the hour has had its share.
- **The server's life:** `/healthz` does not build the world; it runs while someone is aboard or an agent is out and stops when nobody needs it; an event stream with nobody left to watch is closed and does not keep it running; event ids keep growing across a restart, so a reconnect is sent what happened since; time, weather and chat survive a restart; stopping with a stream open, an agent walking and someone aboard finishes within seconds and answers them all; each page of the built client is served at its address, and a missing file or endpoint is a 404, not the game's page.

Browser checks use Playwright with the installed Chrome and a temporary profile:

```bash
pnpm test:render
```

Every quality preset renders with no console or WebGPU errors. More checks run in the browser: the tender's heave follows the wave heights read back from the GPU, a landing drone spins its rotors and drives the deck spray, Esc frees the cursor while the world keeps running and the menu works, and Leave returns to the start screen and lets you come back aboard.

```bash
pnpm test:refused
```

A browser with no `navigator.gpu`, one that gives no adapter, one that gives no device and one with no WebGL2 either are each shown the message and reported to the server with the right cause, once however often the page is reloaded.

```bash
pnpm test:touch
```

The game played by touch at the size of a phone held sideways: the stick walks and runs while a second finger looks, the buttons jump, change the view and open the chat and the menu, a tap on the prompt boards the drone, and in the pilot's seat the arrows climb and descend, a drag steers, a drag from the eye looks around without turning it and the house flies it home. More checks measure that the pilot's buttons, the instruments and the chat keep clear of each other with the phone upright, and at the sizes a phone's browser leaves when held sideways with its bars showing.

```bash
pnpm test:auth
```

Accounts end to end against two dev servers (sign-ups open on one, closed on the other): the closed sign-up page, then sign up, come aboard, leave, lose the seat to a second tab, sign out, a wrong password, and sign back in.

```bash
pnpm perf
```

Measures frame rate at 2560×1440 on High (`PERF_QUALITY=ultra` for another preset) from six viewpoints and prints the profiler's breakdown for each.

### Performance

Press **F3** for a compact readout in the corner (frames per second, a frame-time graph, average/p95/max), or Esc → **Performance** for the full sheet: frames per second, average/p95/max frame time and a frame-time graph, CPU time of the main loop split by system (player, drone, elevator, ocean, atmosphere, render submission, labels…), draw calls, triangles, compute dispatches, geometries, textures, JS heap, and the canvas size. **Copy report** puts the same numbers on the clipboard as JSON; `window.__oilrig.perf.report()` returns them too.

- **GPU time** comes from WebGPU timestamp queries, which must be enabled before the renderer starts: turn on **GPU timing** in the Performance sheet (it reloads) or add `?perf`. On Apple GPUs (Metal) the browser's timestamps are coarse and can read far above the real frame time; there, compare frame times instead.
- **When the GPU is the limit**, the time the CPU spends blocked waiting for it shows up in whichever system submits next (usually `render` or `ocean`), so a large `render` figure with a short real CPU workload means the GPU is the bottleneck.
- **Finding what costs what:** add `?off=` with features to switch off (`ao`, `bloom`, `traa`, `ssr`, `shadows`, `ocean`, `grass`, `rain`, `labels`, `probes`) and compare frame times. The ocean is the largest single cost, then ambient occlusion.
- **Automatic resolution** (on by default, Settings): after the first seconds (shader compilation, light-probe baking), if frames run slower than about 54 fps it renders fewer pixels, in coarse steps down to half, and tries more again after a stretch of on-time frames. The pixel ratio is also capped at 2, so Ultra's supersampling no longer renders 9× the window's pixels on a Retina screen.
- **Ocean shader:** the rain ripples, the rotor-wash rings and the foam around the legs each cost 3D noise per pixel; they are now evaluated only when they can show (it is raining, the drone is low over the sea, the pixel is near the platform, there is foam). Measured at 2560×1440 High, uncapped: 10.6 → 9.4 ms per frame from the waterline view, 8.6 → 6.6 ms from the aerial view, 7.5 → 6.3 ms from the north.

```bash
pnpm screenshots
```

Writes the verification captures to `docs/screenshots/` as PNGs, which git ignores. The images in this README are WebP copies of eight of them; to refresh one, convert it and commit the `.webp`:

```bash
cwebp -q 85 -m 6 docs/screenshots/tender.png -o docs/screenshots/tender.webp
```

### Visual debug URLs

Add query parameters to view a fixed scene: `?offline&cam=ref&date=2026-12-21&hour=8.4&weather=storm&q=ultra`

- **Cameras:** `ref`, `refn`, `aerial`, `deck`, `helipad`, `waterline`, `interior`, `walkway`, `bridge`, `bridge-east`, `bridge-west`, `lounge`, `tender`, `pad`, `drone`, `drone3q`, `elevator`, `lift`, `doors`.
- **Weather:** `clear`, `fair`, `overcast`, `rain`, `storm`, `fog`.
- **Drone:** `drone=approach|hold|descend|landed|depart` fixes a phase; `droneT=<seconds>` starts that far into it (e.g. `cam=pad&drone=descend&droneT=14`).
- **Measuring:** `perf` turns on GPU timing and the overlay's GPU row; `off=ao,bloom,traa,ssr,shadows,ocean,grass,rain,labels,probes` switches features off to see what each costs; `fixedres` turns automatic resolution off.

## Credits

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
