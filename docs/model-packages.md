# Model packages

Each model under [`packages/models`](../packages/models/) is a private pnpm workspace. Follow a package name to its source directory. The **Used in** column shows which models the game loads and which you can inspect and export in [Design Studio](design-studio/README.md).

## Aircraft

| Package | Model | Used in |
| --- | --- | --- |
| [`@oilrig/manta`](../packages/models/aircraft/manta/) | Two-seat electric aircraft with four ducted fans and a live cockpit display | Game (default), Studio |
| [`@oilrig/rescue-vtol`](../packages/models/aircraft/rescue-vtol/) | Search-and-rescue aircraft with four tilting fans | Game (optional), Studio |
| [`@oilrig/or-04`](../packages/models/aircraft/or-04/) | Archived four-seat air taxi with two cabin designs | Studio |

## Characters

These models have idle and movement animations. In-game agents use separate avatars.

| Package | Model | Used in |
| --- | --- | --- |
| [`@oilrig/skipper`](../packages/models/characters/skipper/) | Diving suit with a turning helmet and a heavy stride | Studio |
| [`@oilrig/fiddler`](../packages/models/characters/fiddler/) | Sideways-moving deck crawler with lifting and precision claws | Studio |
| [`@oilrig/courier`](../packages/models/characters/courier/) | Self-balancing rider on one wheel with a cargo case | Studio |
| [`@oilrig/medusa`](../packages/models/characters/medusa/) | Floating scanner with a pulsing bell and eight trailing probes | Studio |
| [`@oilrig/heron`](../packages/models/characters/heron/) | Wading bird with a dipping beak and folding wing panels | Studio |

## World

| Package | Model | Used in |
| --- | --- | --- |
| [`@oilrig/platform`](../packages/models/world/platform/) | Support structure, decks, walkways, stairs, helipad, boat landing and glass elevator | Game, Studio |
| [`@oilrig/bridge`](../packages/models/world/bridge/) | Glass room on the main deck, including its floor, roof and sliding doors | Game |
| [`@oilrig/deck-equipment`](../packages/models/world/deck-equipment/) | Windsocks, boarding ladders, dock fenders and mooring lines | Game |
| [`@oilrig/furniture`](../packages/models/world/furniture/) | Lounge sofas, firepit and animated flames | Game |
| [`@oilrig/landscaping`](../packages/models/world/landscaping/) | Planters and grass that bends in the wind | Game |
| [`@oilrig/lighting`](../packages/models/world/lighting/) | Bollard lamps, helipad lights, floodlights, downlights, bulkhead lamps and obstruction lights | Game |
| [`@oilrig/tender`](../packages/models/world/tender/) | Boat with an inflatable collar, console and outboard motor | Game |

## Environment

| Package | Model | Used in |
| --- | --- | --- |
| [`@oilrig/ocean`](../packages/models/environment/ocean/) | GPU wave simulation, sea surface, foam and wave sampling | Game |
| [`@oilrig/sky`](../packages/models/environment/sky/) | Sky, sun, moon, stars and cloud cover | Game |
| [`@oilrig/particle-effects`](../packages/models/environment/particle-effects/) | Rain streaks, splashes and rotor spray | Game, Studio |

## Package entry points

- Import `createModel` from the package root to build a model. For the ocean, pass an initialized WebGPU renderer as `createModel(options, { renderer })`.
- Use `/definition` for model metadata and parameters without loading Three.js. The shared simulation also uses these entries for [platform and Bridge geometry](design-studio/architecture.md#platform-in-the-game).
- Check the package’s `package.json` for optional exports such as [`@oilrig/platform/elevator`](../packages/models/world/platform/src/elevator.ts) and [`@oilrig/sky/audio`](../packages/models/environment/sky/audio/index.ts).

See the [model API](design-studio/architecture.md#model-api) for usage examples and [Add a model](design-studio/architecture.md#add-a-model) for the workspace and Studio registration steps.
