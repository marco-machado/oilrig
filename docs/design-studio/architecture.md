# Design Studio, the model API and Oilrig

## Objective

Author a live Three.js model once and let separate hosts drive it. Oilrig runs flight physics and supplies telemetry. The Studio supplies editable values and a neutral scene. A model can also run in another Three.js host with neither app installed. The [user guide](README.md) covers cameras, file formats and controls.

Everything lives in this repository. The `@oilrig/` names identify **private pnpm workspaces** linked by `workspace:*`. Each model has a manifest and explicit entry points. There is no publication step, registry account, independent release cycle or archive to install. A definition’s version identifies its preset schema. Changing a folder or a workspace name leaves existing preset IDs intact.

## Dependencies and ownership

```text
apps/design-studio ──► model-studio ──► model-api
        │
        └────────────► aircraft, characters and platform ──► shared/geometry ──► model-api
                               │
                               └─────────────────► model-api (as needed)

apps/client ─────────► Manta and Rescue visual factories, shared/geometry
        ├────────────► @oilrig/platform ──► shared/geometry
        ├────────────► @oilrig/platform/elevator (object viewer)
        └────────────► @oilrig/platform/audio and @oilrig/audio

apps/client ─┐
             ├───────► shared/src ──┬──► Manta and Rescue /definition, model-api
apps/server ─┘                      └──► @oilrig/platform/definition
```

| Location | Responsibility | Boundary |
| --- | --- | --- |
| [Model API](../../packages/model-api/src/index.ts) | Typed model and sound contracts, parameters, registry, preset validation, character motion, plan rectangles, compass directions, the names of the structural finishes and the rotor sound | Runtime works in Node without a renderer or DOM. Three.js appears only in types. |
| [Geometry](../../packages/shared/geometry/index.ts) | Tubes, tapered sections, merged fittings, parametric surfaces, reusable body parts and attitude display drawing | A separate workspace inside shared keeps Three.js out of the simulation. Both the client and models can use it. |
| [Aircraft](../../packages/models/aircraft) | Each airframe’s definitions, dimensions, geometry, materials, instruments and animation | No app imports, scene ownership, sibling models or simulation state. |
| [Characters](../../packages/models/characters) | Each body’s procedural geometry, idle and movement animation | Hosts choose time and motion. Server AI, pathfinding and player avatars stay in Oilrig. |
| [World models](../../packages/models/world) | Platform and elevator, Bridge and doors, deck equipment, lighting, furniture, landscaping and tender | Hosts place the models and supply motion. Packages expose individual parts through subpaths. |
| [Environment models](../../packages/models/environment) | Sky, ocean and particle effects | The host supplies weather inputs and the initialized WebGPU renderer for ocean compute. |
| [Audio](../../packages/audio) | Web Audio playback, spatialization, filters and shared footsteps | The host owns the audio context. Each model owns its other effects through an optional `/audio` entry. |
| [Model Studio](../../packages/model-studio/src/index.ts) | Embeddable inspector, renderer, controls, layout editor, GLB, cleanup, module sandbox | Takes a catalog from its host. No built-in aircraft, characters or game assets. |
| [Design Studio](../../apps/design-studio/src/main.ts) | Catalog, navigation, camera presets, references, neutral stage, import and export UI, offline build | Consumes the private workspaces directly. It has its own Vite entry, CSS and renderer. |
| [Simulation](../../packages/shared/src/layout) | Aircraft presets, platform layout, collision, flight limits, lift motion and network signature | Imports data entry points only. |
| [Oilrig client](../../apps/client/src/game/stage.ts) | Flight telemetry, world placement, lighting, sound, spray, crew and camera integration | Loads the playable aircraft and the world and environment factories. The game keeps the clock, the weather, movement and quality settings. |

### Platform in the game

The [shared layout adapter](../../packages/shared/src/layout/rig.ts) and the [visual factory](../../packages/models/world/platform/src/factory.ts) both call `buildPlatform`. The adapter imports it through `@oilrig/platform/definition`, and adds the game’s fixtures. The Bridge follows the same way: [its adapter](../../packages/shared/src/layout/bridge.ts) calls `buildBridge` from `@oilrig/bridge/definition`. The layout retains the invisible ramps, guards and walls used for collision.

[`buildRig`](../../apps/client/src/world/rig.ts) passes the game’s materials to `createPlatform` and the other world factories, with a `Fittings` collector for their still geometry (`into`). A collector always comes with the host’s own finishes, and `createLighting` and `createDeckEquipment` ask for one part by part. There are two collectors: `building`, which the light probes see, and `clutter`, which is hidden while they bake. Each draws one mesh per finish across all packages, and `buildRig` owns their geometry. Every factory’s `dispose()` releases what it made, once, and leaves what it borrowed, so the host may dispose its finishes before or after. Without a collector a factory returns its geometry in its own `group`. [The structure builder](../../apps/client/src/world/structure.ts) draws the layout’s elements on their own for the map and the object viewer. [The stage](../../apps/client/src/game/stage.ts) excludes the moving lift and platform glass from light probe bakes.

The [shared elevator timeline](../../packages/shared/src/sim/elevator.ts) determines the car height, stop and door opening. `Game.updatePlatform` supplies the pose, destination and pending call before the first probe bake and on each frame. The [frame loop](../../apps/client/src/game/frame.ts) drives the motor sound and triggers door and chime cues through `@oilrig/platform/audio`.

The standalone `createModel()` factory keeps sections individually selectable. The [Studio adapter](../../apps/design-studio/src/world.ts) uses this factory with the floor at sea level. Oilrig’s [object viewer](../../apps/client/src/viewer/catalog.ts) uses the layout for individual assemblies and `createMovingLift()` from `@oilrig/platform/elevator` for the car and landing doors.

### World and environment packages in the game

Each package has a factory for a host beside its standalone `createModel()`, and both use the same drawing. The host factory borrows the game’s materials and its uniforms (`U` in [state.ts](../../apps/client/src/state.ts)) and builds in world positions, so nothing is transformed or updated twice.

| Package | Host entry | The game keeps |
| --- | --- | --- |
| `@oilrig/bridge` | `createBridge`, `createSlidingDoors` | When each door opens, and server authority ([doors.ts](../../apps/client/src/world/doors.ts)) |
| `@oilrig/landscaping` | `createLandscaping` | Bed placement and grass density ([props.ts](../../apps/client/src/world/props.ts)) |
| `@oilrig/deck-equipment` | `createDeckEquipment`, `createMooringLines` | Placement and the hull’s motion ([props.ts](../../apps/client/src/world/props.ts), [tender.ts](../../apps/client/src/world/tender.ts)) |
| `@oilrig/lighting` | `createLighting` | Clustered lights, aim, cones and night levels ([lights.ts](../../apps/client/src/world/lights.ts)) |
| `@oilrig/furniture` | `createLounge` | The fire’s one light ([furniture.ts](../../apps/client/src/world/furniture.ts)) |
| `@oilrig/tender` | `createTender` | Springs and windshield switching ([tender.ts](../../apps/client/src/world/tender.ts)) |
| `@oilrig/sky` | `OceanSky`, `closedSky`, `skyRadiance` | Celestial and weather state, exposure, environment captures ([atmosphere.ts](../../apps/client/src/env/atmosphere.ts)) |
| `@oilrig/ocean` | `Ocean`, `WaveSampler` | Pile positions from the layout, quality, where the waves are sampled ([ocean.ts](../../apps/client/src/env/ocean.ts), [tender.ts](../../apps/client/src/world/tender.ts)) |
| `@oilrig/particle-effects` | `createRain`, `createRotorSpray` | Roofs and cabin that keep rain out, rotor state ([rain.ts](../../apps/client/src/env/rain.ts), [drone.ts](../../apps/client/src/world/drone.ts)) |

[`SoundEngine`](../../apps/client/src/env/audio.ts) owns the audio context and plays the sea, wind, thunder, rain, door and elevator sounds from the packages’ `/audio` entries. One door sound serves all the doors, told apart by `id`. The sounds that play recordings load on their own, so one that fails leaves the others playing. The footsteps come from `@oilrig/audio/footsteps` and the rotors from the active aircraft’s `/audio` entry, on the same audio host. Both aircraft play their recording through `createRotorSound` in the model API. The wind around a flying cabin belongs to `@oilrig/sky/audio` alone.

### Standalone packages

The world and environment packages work independently of the Studio catalog and the game. Each package has a renderer-free `/definition` entry. The host can use a complete model or import a single part such as `@oilrig/platform/elevator` or `@oilrig/bridge/sliding-door`.

- **World** — `@oilrig/platform`, `@oilrig/bridge`, `@oilrig/deck-equipment`, `@oilrig/lighting`, `@oilrig/furniture`, `@oilrig/landscaping` and `@oilrig/tender`.
- **Environment** — `@oilrig/sky`, `@oilrig/ocean` and `@oilrig/particle-effects`. Pass `{ renderer }` as the second argument to the ocean factory. Read `ocean.cascades` again after changing quality. Set `sky.sky.hiddenBelow.value` to `ocean.coversBelow(cameraHeightAboveWater)` for the main pass and restore `-2` for other passes. Use `setExclusion({ worldToVolume, halfExtents })` on rain to keep streaks outside a cabin and `setExclusion(null)` to clear it.
- **Audio** — Create a host with `createAudioHost(context)` from `@oilrig/audio`. Call `await createSound(host)` from `@oilrig/audio/footsteps` or a model’s `/audio` entry. Platform, Bridge, sky, ocean, particle effects, Manta and Rescue VTOL provide these entries. The Bridge’s `onMove` callback receives a motion event that can be passed to the corresponding door sound’s `trigger` method.

### Studio catalog

| Model | Workspace and source | Native input | Used in Oilrig |
| --- | --- | --- | --- |
| Manta | [`@oilrig/manta`](../../packages/models/aircraft/manta/src/index.ts) | `createManta()` takes flight telemetry on update | Default aircraft |
| Rescue VTOL | [`@oilrig/rescue-vtol`](../../packages/models/aircraft/rescue-vtol/createRescueVTOL.js) | `createRescueVTOL()` takes rotor RPM and nacelle tilt on update | Alternative aircraft |
| OR-04 | [`@oilrig/or-04`](../../packages/models/aircraft/or-04/src/index.ts) | `createModel()` takes cabin design and rotor RPM | Archive, outside the playable fleet |
| Skipper | [`@oilrig/skipper`](../../packages/models/characters/skipper/src/index.ts) | `createSkipper()` | Studio catalog |
| Fiddler | [`@oilrig/fiddler`](../../packages/models/characters/fiddler/src/index.ts) | `createFiddler()` | Studio catalog |
| Courier | [`@oilrig/courier`](../../packages/models/characters/courier/src/index.ts) | `createCourier()` | Studio catalog |
| Medusa | [`@oilrig/medusa`](../../packages/models/characters/medusa/src/index.ts) | `createMedusa()` | Studio catalog |
| Heron | [`@oilrig/heron`](../../packages/models/characters/heron/src/index.ts) | `createHeron()` | Studio catalog |
| Platform | [`@oilrig/platform`](../../packages/models/world/platform/src/index.ts) | `createPlatform()` takes the lift pose on update, and wetness and night lighting when its finishes are its own | Rig structure and lift |

Every workspace in the table exports `definition` and `createModel(options)`. Its `/definition` entry loads metadata without constructing a model or importing Three.js. The game maintains a separate allowlist. Registering a Studio model alone cannot make it playable.

## Development workflow

Use Node 24 and the pnpm version pinned in the root manifest. From the repository root run `pnpm install --frozen-lockfile`, then pick the host that exercises the change.

| Command | Result |
| --- | --- |
| `pnpm studio` | Studio at `http://127.0.0.1:5186/`, no backend required |
| `pnpm --filter @oilrig/studio-example dev` | [Small embedded inspector](../../examples/modelkit/main.ts) with a third, host-defined model |
| `pnpm dev` | Oilrig client and server, with the game at `http://localhost:5173/` |
| `pnpm studio:build` | One file at `apps/design-studio/dist/design-studio.html` that works offline |
| `pnpm build` | Game pages in `apps/client/dist/client`, served by the Node server |

The standalone app starts at [index.html](../../apps/design-studio/index.html). [stage.ts](../../apps/design-studio/src/stage.ts) owns the neutral backdrop, floor, shadows, reflection environment and two lighting presets. The model origin stays at ground level. Exposure and camera presets are URL state. Old environment parameters are discarded. [Aircraft adapters](../../apps/design-studio/src/aircraft.ts) own reference images, cockpit views, preview lights and cutaways. [Character adapters](../../apps/design-studio/src/characters.ts) measure the full gait to keep cameras steady. The [world adapter](../../apps/design-studio/src/world.ts) fits each view to the platform’s dimensions and sets `stageScale`, which enlarges the floor, fog and shadows for a model bigger than an aircraft. [Tools](../../apps/design-studio/src/tools.ts) manage imports, parameter edits, layouts and exports.

The app caches one instance per built-in model and removes a replaced GLB immediately. On teardown it stops rendering, disconnects observers and controls, disposes the layout overlay, releases model resources and finally disposes the stage and renderer. A persisted browser history entry retains its state. Each model owns its animation state and uniforms. The host chooses the root placement and passes elapsed seconds.

The [export plugin](../../apps/design-studio/studio-exports.ts) bundles each factory separately. Three.js stays external in a downloaded JavaScript module. The offline HTML player includes the matching runtime and license. The full Studio embeds all exporters, fonts and references. When another game needs a single live model, export its JavaScript and provide the matching Three.js revision. For future source reuse, the isolated build verifies that the Studio, model workspaces, geometry, API and inspector work without Oilrig sources.

### Embed the inspector

Give the container a real height, for example `height: 80dvh`. This is a trusted registration path. The application explicitly imports the code it chooses to run.

```ts
import { mountStudio } from '@oilrig/model-studio';
import * as manta from '@oilrig/manta';
import * as rescue from '@oilrig/rescue-vtol';

const studio = await mountStudio(document.querySelector<HTMLElement>('#studio')!, [
  { ...manta.definition, label: 'Manta', createModel: manta.createModel },
  { ...rescue.definition, label: 'Rescue VTOL', createModel: rescue.createModel },
]);

const saved = studio.snapshot();
await studio.load(saved);
// On route teardown
studio.dispose();
```

The inspector mounts a shadow root, controls and canvas in the supplied element. It owns its renderer and camera. The application owns the surrounding page. Save the current preset before switching models if edits should persist. `load` validates the complete preset before replacing the current model. Await it before requesting another load. `snapshot()` returns detached preset data. `dispose()` stops animation, disconnects resize observation, removes the UI and releases rendering resources.

The generic shell supports trusted catalog selection, orbit, reset, parameter editing, physical metadata, JSON load/save and GLB snapshots. Applications with their own UI can import `parameterForm`, `layoutEditor`, `loadGLB`, `encodeGLB`, `sandboxPreview` and `configuredModule` separately. The full Studio app provides the file menus and model-specific views. A single-model HTML export contains the selected viewer and its controls.

## Model API

The public interface lives in [model.ts](../../packages/model-api/src/model.ts). All transforms use metres, right-handed axes, +Y up and −Z forward for these aircraft. World placement belongs to the host. Parent the model under a host group if you need to add transforms, particularly when a model owns its own scale.

```ts
interface Model<Inputs> {
  readonly group: Object3D;
  readonly update?: (deltaSeconds: number, inputs: Readonly<Inputs>) => void;
  readonly setLayout?: (parts: readonly Part[]) => void;
  readonly dispose?: () => void;
}
```

- Each factory creates an independent object tree. Never reuse the same group under two parents.
- A static model can return only `group`. A live model reads its inputs during the call. The host owns the clock. Pass elapsed seconds, with zero for a pose change without simulation time advancing.
- `setLayout` is optional. It applies edits the visual actually supports. A metadata position can describe a virtual mount without moving any mesh.
- In the reusable inspector, `dispose` overrides the default release of exclusively owned meshes, materials, textures, skeletons and instancing resources. Supply a disposer when sharing resources between instances. A game using a factory directly owns cleanup.
- `createModel(options)` is the editor-facing convenience factory. All nine factories and generated modules retain previous parameter values across partial updates. The native factories use their own typed inputs. They do not require a Studio class.

### Use Manta in a game loop

```ts
import { createManta, type Inputs } from '@oilrig/manta';

const aircraft = createManta();
scene.add(aircraft.group);

function frame(dt: number, input: Inputs) {
  // Set group.position and group.quaternion from your own simulation.
  aircraft.update(dt, input);
}

frame(0, {
  rotorRpm: 220, altitude: 500, agl: 470,
  speed: 22, climb: -5, heading: 270,
  pitch: 0.04, roll: -0.1, occupied: true, mode: 'DESCENT',
  exposure: 1, night: 0, ambient: [1, 1, 1],
});
```

| Native Manta input | Unit or meaning |
| --- | --- |
| `rotorRpm` | Revolutions per minute. The visual converts to a fraction of nominal hover speed. |
| `altitude` and `agl` | Metres above the host datum and metres above ground. `null` AGL displays a dash. |
| `speed` and `climb` | Horizontal speed and signed vertical speed in m/s. The screen converts horizontal speed to km/h. |
| `heading` | Compass degrees. Oilrig maps negative yaw to heading. |
| `pitch` and `roll` | Radians in `createManta().update`. Flat Studio controls use degrees and the exported `telemetry(values)` helper converts them. |
| `occupied` and optional `mode` | Instrument power and annunciation. Turning rotors can also power the panel. |
| Optional `exposure`, `night` and `ambient` | Exposure multiplier, night-light blend and linear RGB illumination. Defaults are 1, 0 and white. |

The display samples running telemetry at about 15 Hz and redraws after a zero-delta change. The same rendering code handles a simulated descent in Studio and the pilot's live readout. Changing mock altitude does not move the aircraft off the inspection pad. `displayFits(camera)` lets a host decide whether to provide an overlay.

### Use Rescue directly

```ts
import { createRescueVTOL } from '@oilrig/rescue-vtol';

const rescue = createRescueVTOL({ length: 12 });
scene.add(rescue.group);
rescue.update(0, { rotorRpm: 0, nacelleTiltRad: Math.PI / 6 });
console.log(rescue.validate());
```

The lower-level factory takes radians, with positive tilt toward the nose. Pass both values each frame. Omitted RPM defaults to 900 and omitted tilt defaults to zero. The higher-level `createModel` accepts `length`, `color`, `rotorRpm` and `tilt` in degrees, starts parked and retains patches. See the [package guide](../../packages/models/aircraft/rescue-vtol/README.md).

### Pose a character

The native character API is seekable. The same `time`, `movement` and `travelTime` reproduce the same pose. Movement blends idle and travel from 0 to 1. Integrate `travelTime` as elapsed seconds times movement so wheels remain continuous. Animated parts move beneath the host’s root transform.

```ts
import { createCourier, createModel } from '@oilrig/courier';

const courier = createCourier();
courier.group.position.set(5, 0, -3);
courier.update(0, { time: 2, movement: 0.75, travelTime: 1.5 });

const preview = createModel({ movement: 1, rate: 0.5 });
preview.update(1 / 60);
```

The generic factory integrates a private clock per instance. Changing `rate` affects future steps. For a deterministic replay or a paused timeline, drive the native factory directly.

## Registry and data interchange

A `Definition` supplies a stable `id`, exact `version`, `parameters` and optional ordered `parts`. A `StudioEntry` adds `createModel(options)`, an optional label and an optional `layoutScale(values)`. The latter converts reference dimensions when the model scales a child inside its root. Leave it at 1 when the root already carries the scale.

```ts
import { Registry, preset, type Definition } from '@oilrig/model-api';
import { definition } from '@oilrig/rescue-vtol/definition';

const registry = new Registry<Definition>([definition]);
const edited = preset(definition, { length: 10, color: '#e85c19' });
const json = JSON.stringify(edited);
const result = registry.resolve(JSON.parse(json));
console.log(result.preset.parts);
```

| API | Purpose |
| --- | --- |
| `register`, `get`, `list` | Maintain a host-local catalog. Duplicate IDs and unknown lookups fail. |
| `defaults(schema)` | Create fresh flat values for a model. |
| `parseValue(field, raw)` | Normalize a control or URL value. Ranges clamp and snap to the grid. Invalid choices fall back to the initial value. |
| `preset(def, values?, parts?)` | Create a normalized format-1 preset. |
| `readPreset(def, input)` and `registry.resolve(input)` | Reject incompatible data before applying it. Resolve also returns the registered definition. |

Field types are `range` with min, max, step and optional unit, `toggle` with boolean values, `select` with labeled string options and `color` with six-digit hexadecimal RGB. Each declares a label and initial value. Use stable identifiers starting with a letter. The [example](../../examples/modelkit/main.ts) defines controls for a new model.

A minimal deployment file is plain JSON.

```json
{
  "format": 1,
  "model": "rescue-vtol",
  "version": "0.1.0",
  "parameters": { "color": "#e85c19", "length": 12 }
}
```

Missing controls use defaults. Supplied controls must match their registered type and normalized value. An unknown key, unsupported format or different model version fails. Omitting `parts` uses the definition's layout. Supplying it requires every declared part with the same ID, kind and order. Presets never contain factories. Keep model versions aligned with definition semantics and add an explicit migration before accepting older data. There is no implicit migration.

## Physical layout

Open **Parameters → Physical layout** on Manta or Rescue. Choose a part and edit X, Y and Z. A selected collider shows a wireframe box and three size fields. Its dimensions are full extents. Positions are local to the model's reference frame. A 10 m Rescue scales the original 12 m drawing by 10/12, including all positions and box extents. A 4 m box in reference coordinates is about 3.33 m wide at that scale.

| Kind | Oilrig use |
| --- | --- |
| `seat` | Pilot first, passenger second. Positions drive avatar placement. On Manta the chairs also move. |
| `camera` | Eye positions in seat order. Manta uses the cockpit views. Rescue places its forward cameras beyond the opaque nose. |
| `boarding` | Lateral and forward offset for preferred exits, mirrored by seat side. The game checks reach and standability separately. |
| `landing` | Ground support tests. Four skid contacts for Manta and three paired-wheel contact locations for Rescue. |
| `collider` | Centred hull box for standing, collision and flight calculations. Fan and support shapes are derived from the aircraft definition. |
| `attachment` | Local mounting coordinates for future equipment. The sample hoist and belly mounts do not implement a cargo simulation. |

The editor modifies existing points and box dimensions. It does not remodel a fuselage, rig new bones or generate a new cockpit. The helper meshes are excluded from snapshots. A layout is saved in JSON and included as `preset` in built-in JavaScript exports. Share a preset file for physical edits. The URL records controls and views only.

The game applies additional constraints, including centred hull X, ground-level contact points and a reachable side entry. Numeric validation cannot establish every possible clearance. Check pilot sightlines, fan clearance, exits, support and scale before adopting a layout. Only use reviewed presets for deployment.

## Oilrig integration and deployment

Oilrig has one scheduled aircraft per world. Both models support two occupants. The checked-in deployment is Manta. Selecting a different aircraft in the editor never changes the running server.

### Try Rescue locally

1. Run `pnpm dev`. Open `http://localhost:5173/?offline&aircraft=rescue-vtol`. Use `aircraft=manta` to force the original aircraft offline.
2. Come aboard, walk to the helipad and face the aircraft. Use **E** to board, **Space** to spool and climb, **WASD** to translate, **V** to toggle chase view and **Shift** or **C** to descend. **H** engages the existing return-to-pad autopilot. After landing, press **E** to disembark.
3. Check the HUD and the tilting nacelles. The game derives tilt from forward velocity, up to 22.5°. The default Rescue uses a 24 m/s cruise limit, 5 m/s climb, 4 m/s descent and 1.1 rad/s yaw. These are game tuning choices. The existing multicopter solver still determines thrust and motion. Nacelle angle is a visual response.

Rescue uses a forward camera and the game's flight HUD. Its current exterior has opaque glazing and no instrumented cabin. Its six wheels use three paired support locations. Manta retains its interior, working display and original flight limits.

### Change the aircraft for a shared world

```sh
# Validate without writing. Either a catalog ID or a preset path works.
pnpm aircraft rescue-vtol
pnpm aircraft ./rescue-vtol.preset.json

# Apply the reviewed preset to the next build.
pnpm aircraft ./rescue-vtol.preset.json --write
git diff -- packages/shared/src/layout/aircraft.json
pnpm build
```

The command writes only [aircraft.json](../../packages/shared/src/layout/aircraft.json) when `--write` is present. A model ID uses the definition defaults. To switch back, run `pnpm aircraft manta --write` and rebuild. The command writes expanded defaults, while the original file uses a minimal equivalent preset. Deploy the client and server from the same revision and restart the server. For this repository's Docker deployment, rebuild the image. During development restart both processes after changing the preset.

### Runtime sequence

1. [Aircraft selection](../../packages/shared/src/layout/aircraft.ts) resolves a reviewed definition by ID and version. The client and server derive `DIMS.DRONE` from the same preset. A URL override is accepted only in offline mode. New browser clients send a short compatibility signature in `hello`. A mismatched signature follows the existing outdated-client error path. Older clients that omit the field remain compatible at the protocol level. The signature detects configuration drift and provides no authentication.
2. [The simulator](../../packages/shared/src/sim/drone.ts) uses dimensions, contact points and limits to construct parked solids, flight collision volumes, support probes and the autopilot path envelope. The server runs the schedule and crew logic. A piloting client runs local flight physics, sends poses and receives corrections under Oilrig's existing network rules.
3. [The stage](../../apps/client/src/game/stage.ts) constructs a `Drone` adapter. [The frame loop](../../apps/client/src/game/frame.ts) computes the current and displayed poses, applies camera mounts, places seated avatars and updates the flight overlay.
4. [The game adapter](../../apps/client/src/world/drone.ts) creates the selected factory, applies paint and physical layout, and owns the world transform. Normalized rotor effort becomes RPM. Horizontal velocity becomes speed, world height and deck height become altitude and AGL, and yaw becomes compass heading. The adapter passes the displayed attitude to the visual. The host maintains sound, weather, spray and clustered lights.
5. No model source is transferred over the game socket. Studio preview values such as mocked altitude, tilt and RPM do not override live gameplay. The game supplies them every frame.

## Add a model

1. Create `packages/models/<category>/<id>` and a private `@oilrig/<id>` workspace. Use [Heron](../../packages/models/characters/heron/package.json) as a minimal manifest. Pin the same Three.js version as the hosts. Declare each local dependency with `workspace:*`.
2. Put a stable ID, schema version, field definitions and optional ordered physical parts in a renderer-free `/definition` entry. Export that definition and a fresh `createModel(options)` from the root. Keep distinct native inputs when a simulation needs richer data. Share general-purpose geometry through `@oilrig/geometry`.
3. Declare the dependency in the Studio and in the root verification project. Run `pnpm install` to update the lockfile. Add its manifest to the Dockerfile dependency stage so the frozen workspace install sees it. Only playable aircraft need source files in the game build.
4. Register the [catalog entry](../../apps/design-studio/src/catalog.ts) or [character entry](../../apps/design-studio/src/characters.ts), implement [StudioModel](../../apps/design-studio/src/model.ts) framing and add the factory to [studio-exports.ts](../../apps/design-studio/studio-exports.ts). Keep camera, cutaway and reference decisions in the host.
5. Test zero-delta posing, two simultaneous instances and preservation of host transforms. Exercise narrow and wide views, JSON, GLB, module reimport and offline HTML. Run the checks below and update the catalog test’s expected count.
6. For a playable aircraft, separately review the shared fleet, server deployment files, flight tuning, collision envelope, seats, boarding and controller behavior. Add the client adapter and test both offline selection and multiplayer compatibility. For another game, supply its own catalog and simulation adapter.

## External JavaScript and trust boundaries

Choose **Import** or drop a single `.js` or `.mjs` file onto Oilrig Studio. Try a fresh **Export → JavaScript** first. A supported file is one browser ES module with a named `createModel(options)` export. It may return an instance or a promise. The instance has a Three.js `group` and optional `update(dt, values)`. Optional `parameters` and `settings` exports drive the generated UI. Inline all dependencies except `three`, `three/webgpu` and `three/tsl`. Relative imports and add-on imports need bundling before handoff. Use the supplied revision's core exports. The isolated widget supplies WebGPU with a WebGL2 fallback.

```js
import { Group, Mesh, BoxGeometry, MeshStandardMaterial } from 'three';

export const parameters = {
  rate: { type: 'range', label: 'Spin', min: 0, max: 5, step: 0.1, initial: 1 },
};

export function createModel(options = {}) {
  const group = new Group();
  const cube = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ color: 0xd75e29 }));
  group.add(cube);
  return {
    group,
    update(dt, values) {
      cube.rotation.y += dt * Number(values.rate ?? options.rate ?? 1);
    },
  };
}
```

Adjust the model in **Isolated preview**. **Save JavaScript** creates a wrapper with the original source embedded as a data URL and the current flat settings. The new file can be reopened in Studio. Its outer interface covers parameters, settings, the factory and optional preset. Package-specific named exports are not forwarded. Close the dialog to discard the temporary instance. The main catalog and game deployment are unchanged.

- The parent never imports the user's module. [sandboxPreview](../../packages/model-studio/src/sandbox.ts) uses an iframe with `allow-scripts` and an opaque origin. Bundled modules use an import map. The child CSP restricts scripts, images, connections, workers, forms and frames. The parent owns the close and download buttons.
- Messages are accepted only from that frame and its null origin. The receiver bounds JSON length and accepts flat primitive settings. No message can register new game code or apply a deployment preset.
- The file picker caps JavaScript files at 32 MiB and preset JSON at 1 MiB. The sandbox is browser isolation, not a VM. It does not guarantee CPU, memory or GPU quotas or prevent every form of outbound navigation. An infinite loop or expensive shader can still hang the tab. Use trusted files. A saved JavaScript file still contains the original executable code. Review it before integrating it with a game.
- To use this preview in another host, supply `sandboxPreview(container, source, runtime, onSettings)` with bundled ES module strings for `three`, `three/webgpu`, `three/tsl` and `player`. The player must export `mount`. The helper returns a cleanup function. The Studio app supplies these strings through its Vite plugin. The plain inspector requires no such plugin.

## Verification and troubleshooting

```sh
pnpm check
pnpm build
pnpm studio:build
pnpm test:studio
```

Run the repository's default Manta regression suite against the checked-in Manta preset. The [Rescue world test](../../tests/unit/rescue-world.test.ts) selects a second configuration in an isolated module graph. [Browser tests](../../tests/e2e/modelkit.spec.ts) exercise a real offline flight, instrument changes, physical edits, preset validation and a sandboxed JavaScript round trip. The [unit suite](../../tests/unit/modelkit.test.ts) checks scale agreement, identity, schema validation and copy isolation.

The following checks run inside `pnpm check`.

- [`pnpm check:boundaries`](../../scripts/check-boundaries.ts) checks the private workspace manifests and source imports, including re-exports and dynamic imports. Models may depend on the API and geometry, and geometry on the API. Apps cannot import one another.
- [`pnpm verify:models`](../../scripts/verify-models.ts) loads every definition with Three.js resolution blocked. It imports exported JavaScript in a temporary consumer with only the installed Three.js dependency and exercises models that need no browser canvas.
- [`pnpm verify:studio`](../../scripts/verify-studio.ts) copies the Studio, example and model workspaces into a temporary directory, performs a frozen offline installation from the populated pnpm store and builds both without the game or server sources. The Studio must emit a single HTML file.

Run `pnpm test:studio` locally with Chrome and graphics acceleration. Playwright starts the game and Studio independently. Set `PW_BASE_URL` and `PW_STUDIO_URL` to target existing development servers. The suite opens all nine exported modules in isolated frames, verifies cockpit instruments and layout edits, tests offline HTML and flies Rescue in the game.

| Symptom | Check |
| --- | --- |
| Unknown model or incompatible preset | Match ID, format and exact definition version. Supply the original registered model before opening its preset. |
| Changed model in Studio but not in Oilrig | Validate and write the deployment file, rebuild both sides and check for an offline query override. |
| Live import reports an unresolved module | Bundle relative sources and add-ons into one file. Keep only the supported Three.js imports external. |
| Instrument is blank | Supply cockpit power or rotor RPM. Check the browser canvas and node-material renderer. |
| Collider appears scaled | Values use reference coordinates. Apply the model scale once when converting to world coordinates. |
| Static export lost a shader or motion | GLB snapshots freeze the current pose and approximate unsupported finishes. Use the module or offline HTML for live behavior. |
| Changing packages has no effect | Check the workspace dependency, rerun `pnpm install` after manifest changes, then restart the relevant Vite server. |
