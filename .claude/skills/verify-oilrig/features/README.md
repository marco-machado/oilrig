# Oilrig verification map

This directory is the maintained source for verifying what a person or an AI agent can do in
Oilrig. Read this index before driving the app, then use the matching feature file as the recipe.
`../SKILL.md` explains the helper the recipes use.

## Baseline preconditions

- Every shell command begins with `V=.claude/skills/verify-oilrig/scripts/verify.ts`.
- A run is up (`$V up`) and `$V doctor` ends with `worth driving`. Never drive an instance this
  run did not start, except an attached run (`$V up --attach <url>`), which opens only `?offline`
  scenes and static pages.
- The run's database holds exactly what `up` seeded: the accounts `verifier` ("Verifier") and
  `second` ("Second"), password `harbour lights 2026`, and one API key of `verifier`, which the
  `api` command sends. The world is as deployed: forecast weather, a 2-hour day, the drone parked
  on the pad.
- Browser session `a` is the first person and `--as b` the second. Both start signed out.

**Aboard as Verifier** is the state most recipes start from:

```bash
$V browser goto '/?q=low'
$V browser fill '#oh-user' verifier
$V browser fill '#oh-pass' 'harbour lights 2026'
$V browser click --role button --name 'Sign in'
$V browser wait '__oilrig.ui.joined'
```

The chat log then reads `Welcome aboard, Verifier.` and the pointer is locked (the menu is
closed). **Aboard as Second** is the same with `--as b` after `browser` and the username `second`.
`q=low` is the graphics preset that loads fastest; use `q=high` when what the picture looks like is the point.

## Driving conventions

- Start every recipe from the baseline unless its preconditions say otherwise. A recipe that
  changed the shared world (time, weather, chat, accounts) says how to put it back; when in doubt,
  `$V down` and `$V up` give a new world in ten seconds.
- Prefer roles and accessible names (`--role button --name 'Time & weather'`) over CSS selectors,
  and CSS selectors over positions. `$V browser aria` shows the names a page has now.
- Treat every command as literal. Keep quoted names and flags unchanged. `<id>` stands for a value
  an earlier step printed.
- Open the menu with `$V browser press Escape` and go back with
  `$V browser click --role button --name 'Back to the world'`, as a person does.
- Read state with `$V browser eval '__oilrig.…'`; never change it that way.

## Proof and skip reporting

- Capture the action and the state it left, not only the final screen: a `shot` or `aria --out`
  before and after, named in order under the feature's name (`shot time-and-weather/02-fog`).
- A change to the shared world is proven from a second view: `$V api GET /world` (or `/chat`, or
  an event stream), or the second person's page.
- End each session used with `$V browser console --errors`; anything but `no errors` is a finding.
- Record the feature's sub-feature ids and the entry point used with the evidence.
- Report an unreachable path with the command tried and the unmet precondition.
- Do not report a skipped entry point as verified through a different one.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing what the user can do. It
then uses exactly four H2 sections in this order.

1. `Sub-features` lists short ids with one line for each behaviour.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with verify.ts` starts with `Preconditions:` and uses labelled bullets that pair
   each user action with an exact command and the observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state,
commands and observable proof.

## Features

- [Accounts and coming aboard](./come-aboard.md): sign up, sign in, come aboard, leave, sign out, and one seat per account.
- [Moving about](./moving-about.md): walking, running and looking, the automatic doors, and who is aboard.
- [Time and weather](./time-and-weather.md): the shared clock, the speed of the day and the weather, for everyone aboard.
- [Chat](./chat.md): lines for everyone, private lines, and what the API shows of them.
- [AI agents](./agents.md): API keys, avatars over REST, the event stream and MCP, as the people aboard see them.
- [Platform map](./platform-map.md): the standalone page, its place links, and the dialog in the game's menu.
- [Fixed scenes](./fixed-scenes.md): a camera, hour, weather and drone phase by URL, for checking what the world looks like.

## Not mapped yet

Driving these needs a recipe written first (`/pstack:maintain-verification-skill`); until then a
proof of them is exploratory and should say so: the elevator, the drone (boarding, flying, the
autopilot, its schedule), jumping, the chase view (V), Settings, the Performance sheet and F3
overlay, the screenshot key (P), renaming and changing the password in the Account panel, a
gamepad, the page shown to a browser without WebGPU (`pnpm test:refused` covers it), the Design
Studio (`pnpm studio`), the object viewer (`/viewer.html`) and the interface page (`pnpm ui-page`).
