# Design Studio, the model API and Oilrig

## Objective

Build an interactive Three.js model once. Run that same model in a game, test it in a model editor, and carry it to another project with its animation code, shaders and instruments intact. A game that uses Manta can install Manta and Three.js alone. A developer building a new editor can install the registry and Studio without installing any Oilrig application.

There are two Studio entry points. **`@marco.machado/design-studio`** is an embeddable inspector for any trusted catalog. **Oilrig Design Studio** adds Oilrig's helipad, lighting, references, camera presets, agent controls, local file UI and export bundles. Both use the same parameter form, physical editor, snapshot code and preset format. The game runs without either editor.

Start with the [independent project](../../examples/modelkit/) to see the boundary in practice. Its local knot model demonstrates how to add an object unrelated to aircraft. See the [Oilrig Studio guide](README.md) for the full application.

## Dependencies and ownership

Arrows mean “imports”. The definition entry points contain data and can run in Node without a DOM, renderer, game or Studio.

```mermaid
flowchart TD
  Example[Another game or editor] --> Studio["@marco.machado/design-studio"]
  Example --> Models[Model factories]
  OilStudio[Oilrig Studio adapters] --> Studio
  OilStudio --> Models
  Client[Oilrig game client] --> Models
  Client --> Shared[Oilrig shared simulation]
  Server[Oilrig server] --> Shared
  Shared --> Definitions[Aircraft definitions]
  Shared --> API["@marco.machado/model-api"]
  Studio --> API
  Studio --> Three[Three.js]
  Models --> Three
  Models --> Definitions
```

| Owner | Responsible for | Deliberately outside its scope |
| --- | --- | --- |
| [Model API](../../packages/model-api/src/index.ts) | Model contract, field schemas, defaults, registry, version checks, preset validation | Renderer, DOM, network, game rules |
| [Manta](../../packages/manta/src/index.ts) | Airframe, seats, rotor blur, TSL finishes, lamp lenses, canvas instruments, dimensions | World placement, inputs, networking, pad, light sources, weather |
| [Rescue](../../packages/rescue-vtol/createRescueVTOL.js) | Procedural airframe, hull paint, rotor spin, tilt, wheel geometry and physical definition | Flight solver, crew, autopilot and HUD |
| [Reusable Studio](../../packages/model-studio/src/index.ts) | Local scene, renderer, orbit camera, inspector, part markers, controls, GLB utilities and sandbox utilities | Oilrig UI, global game state, aircraft scheduling |
| [Oilrig Studio](../../apps/client/src/design-studio/viewer.ts) | Catalog, views, helipad, references, adapter-specific mock inputs, URL sharing, import and export commands | Network authority and deployment changes |
| [Shared aircraft adapter](../../packages/shared/src/layout/aircraft.ts) | Approved definitions, reference scale, flight envelope, physical assumptions, deployment selection | Model construction and shading |
| [Oilrig game client](../../apps/client/src/world/drone.ts) | Simulation-to-visual conversion, pose, clustered lights, spray, audio, HUD, controls, local prediction | Model authoring and installation |
| [World server](../../apps/server/src/world/world.ts) | Schedule, crew, boarding range, accepted motion, shared state and broadcasts | Meshes, TSL, JavaScript supplied by a player |

The four reusable packages use the personal npm scope `@marco.machado`. Oilrig's client, server and shared simulation use the internal workspace scope `@oilrig`. Package names are independent of the stable model IDs in presets, so existing `manta` and `rescue-vtol` presets still work.

The aircraft packages require only Three.js at runtime. Each factory satisfies the model API by its structure, without extending a base class or initializing a global registry. The model API imports Three.js types only. The server imports `/definition` entry points to avoid loading browser code.

## Start another project

Use Node 24 and the workspace pnpm version to produce the archives. The pack scripts compile the TypeScript packages to ESM and declarations. Workspace development resolves the original sources. The tarballs resolve `dist` and pin the Studio dependency on `@marco.machado/model-api` to a concrete version.

```sh
pnpm install --frozen-lockfile
pnpm pack:models
demo=$(mktemp -d)
cp examples/modelkit/* output/models/marco.machado-*.tgz "$demo/"
cd "$demo"
npm install
npm run dev
```

The example uses Vite and the same Three.js revision as Oilrig. The destination directory can live on another computer. The four archives and example sources are sufficient with a package manager and access to the example's remaining dependencies. They are local builds, with no registry publication step.

For a game that needs only one aircraft, install only its archive and Three.js. Add matching Three.js types for TypeScript. Use a single Three.js installation for both the host and its models.

```sh
npm install three@0.187.0 ./marco.machado-manta-0.1.0.tgz
npm install -D @types/three@0.187.0
```

Manta uses browser canvases and node materials. Use `WebGPURenderer` from `three/webgpu`, which can fall back to WebGL2. The Rescue factory uses regular Three.js materials and can also construct geometry in Node. Oilrig itself still requires WebGPU.

### Embed the inspector

Give the container a real height, for example `height: 80dvh`. This is a trusted registration path. The application explicitly imports the code it chooses to run.

```ts
import { mountStudio } from '@marco.machado/design-studio';
import * as manta from '@marco.machado/manta';
import * as rescue from '@marco.machado/rescue-vtol';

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

The generic shell supports trusted catalog selection, orbit, reset, parameter editing, physical metadata, JSON load/save and GLB snapshots. Applications with their own UI can import `parameterForm`, `layoutEditor`, `loadGLB`, `encodeGLB`, `sandboxPreview` and `configuredModule` separately. Oilrig's custom renderer, file menus and model-specific views stay in its adapter. An offline HTML export of one model is a viewer for that model, not the entire catalog.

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
- `createModel(options)` is the editor-facing convenience factory. The two aircraft and generated modules retain previous parameter values across partial updates. The native factories use their own typed inputs. They do not require a Studio class.

### Use Manta in a game loop

```ts
import { createManta, type Inputs } from '@marco.machado/manta';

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
import { createRescueVTOL } from '@marco.machado/rescue-vtol';

const rescue = createRescueVTOL({ length: 12 });
scene.add(rescue.group);
rescue.update(0, { rotorRpm: 0, nacelleTiltRad: Math.PI / 6 });
console.log(rescue.validate());
```

The lower-level factory takes radians, with positive tilt toward the nose. Pass both values each frame. Omitted RPM defaults to 900 and omitted tilt defaults to zero. The higher-level `createModel` accepts `length`, `color`, `rotorRpm` and `tilt` in degrees, starts parked and retains patches. See the [package guide](../../packages/rescue-vtol/README.md).

## Registry and data interchange

A `Definition` supplies a stable `id`, exact `version`, `parameters` and optional ordered `parts`. A `StudioEntry` adds `createModel(options)`, an optional label and an optional `layoutScale(values)`. The latter converts reference dimensions when the model scales a child inside its root. Leave it at 1 when the root already carries the scale.

```ts
import { Registry, preset, type Definition } from '@marco.machado/model-api';
import { definition } from '@marco.machado/rescue-vtol/definition';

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

### Add another model or game

1. Create an ESM package with an isolated factory, an optional metadata-only entry point and a Three.js peer dependency. Import no application stores, renderer singletons or browser controls. Put the interactive renderer in a host. Keep pure constants accessible without constructing a model.
2. Choose a stable ID and version. Declare only parameters that the visual consumes. Test a zero-delta update, two independent instances, a non-identity parent transform and a cleanup cycle. Include any required texture data or declare how the host provides it.
3. Register the package with `mountStudio` in the [independent example](../../examples/modelkit/main.ts). Verify controls, axes, contact points and preview scale. Save and reload a JSON preset. Create adapters in other games that map their own telemetry into the same typed inputs.
4. For Oilrig-specific views add an entry in [catalog.ts](../../apps/client/src/design-studio/catalog.ts) and a [StudioModel](../../apps/client/src/design-studio/model.ts) adapter. Register a browser export factory in [studio-exports.ts](../../apps/client/studio-exports.ts). The Vite plugin bundles each trusted model separately, leaving Three.js external for JavaScript downloads and embedding the pinned renderer for HTML.
5. For a new playable aircraft, review its data in the shared fleet, supply the flight tuning and collider conversion, then add the client visual adapter. Check seat count, network assumptions, airborne camera clearance, light placement, boarding, exits, collision and autopilot. Adding an arbitrary visual to the viewer does not implement those rules.
6. Keep the generic editor independent. A new game should supply its own catalog and custom host controls. Oilrig's archived OR-04 and five agent factories are still local to its catalog. Their JavaScript downloads are portable single-model exports. They have no individual npm packages.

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
- To use this preview in another host, supply `sandboxPreview(container, source, runtime, onSettings)` with bundled ES module strings for `three`, `three/webgpu`, `three/tsl` and `player`. The player must export `mount`. The helper returns a cleanup function. Oilrig provides these strings through its Vite plugin. The plain inspector requires no such plugin.

## Verification and troubleshooting

```sh
pnpm check
pnpm build
pnpm studio:build
pnpm pack:models
pnpm exec playwright test tests/e2e/design-studio.spec.ts tests/e2e/studio-files.spec.ts tests/e2e/modelkit.spec.ts
```

Run the repository's default Manta regression suite against the checked-in Manta preset. The [Rescue world test](../../tests/unit/rescue-world.test.ts) selects a second configuration in an isolated module graph. [Browser tests](../../tests/e2e/modelkit.spec.ts) exercise a real offline flight, instrument changes, physical edits, preset validation and a sandboxed JavaScript round trip. The [unit suite](../../tests/unit/modelkit.test.ts) checks scale agreement, identity, schema validation and copy isolation.

For an extraction check, build the example in a directory outside this checkout using only the tarballs. Inspect the original knot, change models repeatedly, save a preset and open it in Oilrig Studio. Verify that the standalone application can render with no Oilrig server, assets, import aliases or source directories. Test with the published entry points, since workspace links can hide missing files.

| Symptom | Check |
| --- | --- |
| Unknown model or incompatible preset | Match ID, format and exact definition version. Supply the original registered model before opening its preset. |
| Changed model in Studio but not in Oilrig | Validate and write the deployment file, rebuild both sides and check for an offline query override. |
| Live import reports an unresolved module | Bundle relative sources and add-ons into one file. Keep only the supported Three.js imports external. |
| Instrument is blank | Supply cockpit power or rotor RPM. Check the browser canvas and node-material renderer. |
| Collider appears scaled | Values use reference coordinates. Apply the model scale once when converting to world coordinates. |
| Static export lost a shader or motion | GLB snapshots freeze the current pose and approximate unsupported finishes. Use the module or offline HTML for live behavior. |
| Changing packages has no effect | Repack, reinstall the updated archives and restart Vite. Keep local package versions consistent. |
