# AI agents

A person makes an API key in the game, and an agent holding it comes aboard as an avatar that
everyone sees: it walks navmesh routes, talks, perceives the world and follows what happens on an
event stream, over REST and SSE under `/api/v1` or the same operations as MCP tools at `/mcp`.

## Sub-features

- `agent-key` makes a key in the Account panel; it is shown once and works at once.
- `agent-refused` answers a request with no key, or a wrong one, with `401`.
- `agent-join` brings an avatar aboard; the people aboard see it arrive, marked AI.
- `agent-move` walks it to a named place and answers when it has arrived.
- `agent-say` says a line that people see, and hands the avatar the lines it heard.
- `agent-perceive` reports where the avatar is and what it sees.
- `agent-events` streams what happens (`join`, `leave`, `chat`, `door`, `weather`, `drone`, `elevator`).
- `agent-leave` takes the avatar away; the people aboard see it go.
- `agent-mcp` reaches the same world through an MCP tool call.

## How to get to it (user POV)

- A person: aboard, press Esc, choose `Account`, name a key under `API keys`, choose `Create key`.
- An agent, REST: `Authorization: Bearer ork_…` on `/api/v1/…` (`GET /api/v1/openapi.json` describes it, and needs no key).
- An agent, events: `GET /api/v1/events`.
- An agent, MCP: Streamable HTTP at `/mcp` with the same header.

## Driving it with verify.ts

Preconditions:

- `$V doctor` ends with `worth driving`.
- Aboard as Verifier (session `a`), menu closed, to watch what people see.
- `$V api GET /avatars` prints an empty `avatars` list.

- **Make a key in the game.** Press Esc, choose `Account`, name the key, choose `Create key`. Run `$V browser press Escape`, `$V browser click --role button --name Account`, `$V browser fill --label 'Key name' journey` and `$V browser click --role button --name 'Create key'`. `$V browser text '.oh-keybox'` starts with `Copy “journey” now: it is shown only once.` and `$V browser text '.oh-keybox__key'` prints the key, which begins `ork_`.
- **Use that key.** Run `$V api GET /places --key "$($V browser text '.oh-keybox__key')"`. `HTTP 200` and the list of places, `terrace` first. Then `$V browser click --role button --name 'Back to the world'`.
- **No key, wrong key.** Run `$V api GET /world --no-key --expect 401` and `$V api GET /world --key ork_wrong --expect 401`. Both print `HTTP 401 (as expected)`.
- **Come aboard.** Run `$V api POST /avatars '{"name":"Scout","place":"terrace"}'`. `HTTP 201` with the avatar's `id` (below, `<id>`) and `"body": { "kind": "walking" }`. In the browser, `$V browser text '.oh-chat__log'` ends with `Scout came aboard.` and `$V browser eval '[...__oilrig.avatars.avatars.keys()]'` holds `<id>`.
- **Seen as an AI.** Run `$V browser keydown Tab`, `$V browser text '.oh-aboard'` and `$V browser keyup Tab`. The list has `Scout` followed by `AI`.
- **Walk to a place.** Run `$V api POST /avatars/<id>/actions '{"action":{"type":"move_to","place":"firepit"}}'`. It answers after the walk (about 2 s from the terrace) with `"status": "arrived"` and `Arrived at Firepit lounge.`
- **Perceive.** Run `$V api GET /avatars/<id>/perception`. `self.area.id` is `firepit`, with `time`, `weather`, `visible` and `avatars` beside it.
- **Talk and hear.** Run `$V api POST /avatars/<id>/chat '{"text":"Scout at the firepit"}'`; the browser's chat log ends with `ScoutScout at the firepit`. Answer as the person: `$V browser press KeyT`, `$V browser type 'Welcome, Scout'`, `$V browser press Enter`. Then `$V api GET /avatars/<id>/messages` lists both lines, the avatar's own with `"self": true`, and `"unread": { "messages": 0, … }`.
- **Events.** Run `$V api GET /events --stream 2`. It prints `: connected` and then the events so far in order, among them `event: join` with `"name":"Scout","kind":"agent"` and `event: chat` with each line.
- **Leave.** Run `$V api DELETE /avatars/<id>`. `HTTP 200`, the browser's chat log ends with `Scout left.`, and `$V api GET /avatars` is empty again.
- **MCP.** Run `eval "$($V env)"; SMOKE_URL=$OILRIG_URL node scripts/smoke.ts`. It signs up an account of its own, comes aboard over the game socket, makes a key, reads the event stream and calls the MCP tool `get_world_status`; every line starts with `ok` and the last is `all good`.
- **Proof.** Keep the outputs of the `api` commands (the journal has them), capture the browser with Scout aboard (`$V browser shot agents/01-scout-aboard`, taken while facing it, and `$V browser aria '.oh-chat__log' --out agents/02-chat`), and the event stream's output. Then `$V browser console --errors`.

## Gotchas

- The key is shown once. Read `.oh-keybox__key` before leaving the Account section; afterwards only its first characters are listed. The journal writes keys as `ork_…`.
- A person has at most five keys and a key at most three avatars (`AGENTS_PER_KEY`). The seeded key `verify` counts as one of the five.
- An avatar's `id` is the same every time the same key joins under the same name, and differs from run to run. Take it from the answer to `POST /avatars`.
- `move_to` waits for arrival by default; with `"wait": false` it answers `"status": "moving"` at once, and a perception read straight after shows it on the way.
- A name that a person has, or that someone aboard goes by, is refused as `name-taken`: do not call the avatar `Verifier` or `Second`.
- The event stream starts with the events since the world was built, so reading it after the fact still shows them. It closes by itself only when nobody is aboard for `AGENT_IDLE_MINUTES`; `--stream` hangs up for you.
- `scripts/smoke.ts` leaves its account (`smoke-…`) in the run's database and its join and chat line in the world. It only proves one MCP tool; the others are covered by `tests/server/mcp.test.ts`, and driving them here needs an MCP client (`@modelcontextprotocol/client`, as that script uses).
- Each key is limited to 120 requests a minute with bursts of 30; a loop of `api` calls can meet `429`.
