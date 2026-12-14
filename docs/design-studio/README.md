# Design Studio

Design Studio is a standalone tool for building and reviewing Oilrig assets. It shares rendering code with Oilrig and ships separately from the playable game. Models are authored in TypeScript or JavaScript and previewed in the browser.

Manta opens by default. The playable game can use either Manta or the Heavy Rescue VTOL. The OR-04 remains an archive with both cabins.

**Building another game?** Read the [architecture, API and deployment guide](architecture.md) and try the [standalone project](../../examples/modelkit/README.md). Run `pnpm pack:models` for the four installable `@marco.machado` packages.

## Open Design Studio

From the repository root, run `pnpm studio` to open the viewer. No game server or sign-in is required.

For an offline review, run `pnpm studio:build` and share **`apps/client/dist/design-studio/design-studio.html`**. Open the file directly in a browser with hardware graphics enabled. The renderer, fonts and reference images are embedded.

## Tune a model

Choose **Parameters** and drag a slider, select an option or pick a paint color. The controls follow the selected model. You can orbit while the panel is open. **Restore defaults** resets the selected model's settings. **Reset camera** changes only the view.

| Model | Parameters |
| --- | --- |
| Manta | Rotor speed, cockpit power, altitude, height above ground, airspeed, vertical speed, heading, pitch and roll |
| OR-04 | Rotor speed and cabin design |
| Rescue VTOL | Fuselage length (6–18 m, scaling the entire aircraft), hull paint, rotor speed and nacelle tilt (0–90°) |
| Agents | Movement from idle to full travel and animation speed |
| Animated GLB | Play or pause, clip selection and speed |

## Presets, physical layout and live models

Open **Parameters → Physical layout** on Manta or Rescue. Select a marker to edit its position, or choose the hull to edit its full collision dimensions. Coordinates use reference metres. The [layout guide](architecture.md#physical-layout) explains how scale and seat order work.

Choose **Export → Preset JSON** to share values and layout. Use **Import** or drop the file to reopen it. This selects the matching built-in model. URL sharing excludes physical edits.

For an external single-file ES module, choose **Import** and select a `.js` or `.mjs` file. **Isolated preview** runs it in a sandboxed frame with its own controls. Choose **Save JavaScript** to keep the edited settings. Read the [module contract and trust boundaries](architecture.md#external-javascript-and-trust-boundaries) before loading code.

To fly Rescue, run `pnpm dev`, open `/?offline&aircraft=rescue-vtol` on the game server and board at the helipad. [Deployment instructions](architecture.md#oilrig-integration-and-deployment) explain how to validate and select a preset for a shared world.

## Import a GLB

Choose **Import** or drop a self-contained binary glTF 2.0 file onto the viewport. The Studio reads it locally, centers it and scales it to fit the pad for inspection. Choose **Overview**, **Front**, **Profile** or **Top**. The preview uses the Studio's lighting. The original file keeps its units, origin, lights and embedded assets.

**Local GLB** holds one file at a time. Switch back to any built-in model without losing the import. Opening another valid file replaces it. **Remove** or reloading the page clears it. The address cannot share the local file. Use **Export** to send someone a copy.

Embed all textures and buffers in the GLB. Files that require external assets or additional decoders such as Draco, Meshopt or KTX2 need to be converted first.

## Export the selected model

Choose **Export** in the viewport. The same choices work in the offline Studio.

| Format | What the recipient gets |
| --- | --- |
| **Preset JSON** | Built-in model ID, exact version, values and physical layout. No mesh or executable code. |
| **GLB** | A static snapshot of the current visible meshes, transforms, instancing and standard materials. For a local import, the original file is returned byte for byte, including animation clips. |
| **JavaScript** | An ES module with the selected model's factory, parameter definitions and current settings. A local import includes the GLB bytes and an asynchronous loader. |
| **Standalone HTML** | One file with the live model, Three.js, orbit controls, reset button and the model's parameters. Open it directly in a browser, even offline. It uses its own camera and lighting. |

For GLB, pose the aircraft or pause an agent before exporting. The exporter freezes live instrument screens as images and approximates custom finishes with standard materials. Shader effects, clipping planes, procedural generators, live logic, stage lighting and camera presets are omitted. A hidden canopy stays hidden. To include the complete aircraft, use **Aircraft**.

For live rotors, instrument logic or procedural motion, choose JavaScript or HTML. These start a fresh animation with the saved parameters. They do not save the playback position, manual camera pose or Studio environment.

### Use a downloaded module

Install `three@0.187.0` in the receiving project. Use a bundler that resolves Three.js imports. For models with node materials use `WebGPURenderer` from `three/webgpu`, which can fall back to WebGL2. Manta and OR-04 use browser canvases for their displays.

```js
import { createModel, parameters, settings } from './rescue-vtol.js';

const aircraft = await createModel({ color: '#406452' });
scene.add(aircraft.group);
console.log(parameters, settings);

// Call from the host's animation loop. Tilt is in degrees.
aircraft.update(deltaSeconds, { rotorRpm: 420, tilt: 30 });
```

`createModel()` is synchronous for built-in models. Using `await` also works with imported GLBs. Each instance starts with the exported `settings`, accepts overrides on creation and retains the last value of each parameter between updates. Pass elapsed seconds since the last frame. Use `update(0, changes)` to apply a pose without advancing time. The Rescue module also exposes the [lower-level factory](#heavy-rescue-vtol), which takes tilt in radians.

## Inspect an AI agent

Choose a body in the header. **Body** shows a three-quarter view. Choose **Front**, **Profile**, or **Rear** to compare silhouettes from the same angle, or press **1–4**. The studio keeps the selected angle when you switch agents.

Select **Idle** or **Move** to blend between cycles in place. **Pause** freezes the pose for inspection from any angle. **Play** resumes it. The studio starts paused when the device requests reduced motion. To share a moving view, use an address such as `/design-studio.html?model=heron&motion=move&environment=studio`.

| Agent | Idle | Move |
| --- | --- | --- |
| [Skipper](skipper.webp) | Shifts weight, turns its helmet and blinks | Walks with heavy boots and swinging arms |
| [Fiddler](fiddler.webp) | Scans on eyestalks and opens its claws | Scuttles sideways on alternating sets of three legs |
| [Courier](courier.webp) | Balances on one wheel and glances around | Leans into turns with a bouncing aerial and cargo case |
| [Medusa](medusa.webp) | Drifts and scans with a single eye | Pulses its bell and trails eight curling probes |
| [Heron](heron.webp) | Tilts its head and dips its beak | Wades with high steps and spreading wing panels |

The studio generates and animates the bodies in `apps/client/src/design-studio/agents/`. Connecting agents still use their existing avatars in the game.

## Inspect an aircraft

Choose a vehicle in the header. The number keys follow the visible views from left to right.

| View | Manta | OR-04 | What to inspect |
| --- | --- | --- | --- |
| Aircraft | 1 | 1 | Orbit the whole airframe. Choose the Design Studio environment to look underneath. |
| Cabin | 2 | 2 | Compare the dashboard, windshield and interior finishes. |
| Pilot | 3 | 3 | Check the forward sightline and instrument position. |
| Passenger | 4 | — | Look through Manta’s canopy from the right seat. |
| Seating | 5 | 4 | Inspect the seats and surrounding trim. |
| Cutaway | 6 | 5 | Orbit the open cabin to check layout and clearance. |
| Aft | 7 | — | Inspect Manta’s tail light and rear bodywork. |

Drag to orbit outside or look around from a fixed eye position inside. Scroll or pinch to zoom. Press **R** or select **Reset** to restore the current view. **Run rotors** starts the fans. **Stop rotors** parks them for closer inspection.

Select **Day** or **Night** to compare lighting from the same angle. **Helipad** requires WebGPU. If it is unavailable, the viewer uses WebGL2 in the **Design Studio** environment.

## Share a view

Copy the address after selecting the view. It records the built-in model, view preset, environment, lighting and parameter values, including target RPM. Manual camera adjustments and the current animation frame are temporary. For offline reviews, send the full Studio HTML file along with the part of the address starting at `#`.

| Example | Address |
| --- | --- |
| Manta on the helipad at night | `/design-studio.html?view=aircraft&environment=helipad&time=night` |
| Original OR-04 cabin in the studio | `/design-studio.html?model=or-04&view=cabin&design=original&environment=studio` |
| Rescue VTOL from above | `/design-studio.html?model=rescue-vtol&view=top&environment=studio` |
| 10 m Rescue VTOL with fans tilted 45° | `/design-studio.html?model=rescue-vtol&p.length=10&p.tilt=45&environment=studio` |
| Offline Manta passenger view | `design-studio.html#model=manta&view=passenger&environment=studio` |

## Manta

In **Aircraft**, orbit overhead to see how each silver Wishbone support branches into two separate fan rings. Select **Reference** to compare the model with the approved concept. Manta’s reference changes with the view. **Cutaway** shares the **Seating** reference.

![Manta in Design Studio from above, showing both Wishbone supports and four fan rings](manta-wishbone.jpg)

**Pilot** and **Passenger** look from the game's own seated eyes, so what they show is what each seat sees aboard. Compare them to check the single pilot-side display, which reads the model's pose as it does in flight: **Run rotors** changes its RPM and state. **Seating** and **Cutaway** remove the canopy. At night, check the headlights on the helipad and switch to **Aft** to see the continuous red tail light.

## Heavy Rescue VTOL

Select **Rescue VTOL** for the 12 m search-and-rescue concept. Press **1–5** for **Aircraft**, **Front**, **Profile**, **Top** and **Rear**. Open **Reference** to compare these exterior views with the concept sheet. In **Top**, start the rotors to see the diagonal pairs turn in opposite directions. In **Profile**, select **Tilt 30°** to point all four fans forward or **Hover** to level them. The shared address preserves this setting.

The Studio imports [`@marco.machado/rescue-vtol`](../../packages/rescue-vtol/README.md) from the workspace. The package uses the host's Three.js and builds the complete aircraft locally. The Studio adapter supplies the helipad placement, fill lighting, cameras and reference image.

To share the model, run `pnpm pack:rescue-vtol` from the repository root. Send `output/models/marco.machado-rescue-vtol-0.1.0.tgz` to the other project. Install it there with `npm install three@0.187.0 ./marco.machado-rescue-vtol-0.1.0.tgz`.

```js
import { createRescueVTOL } from '@marco.machado/rescue-vtol';

const { group, update, validate } = createRescueVTOL({ length: 12 });
scene.add(group);
console.log(validate());
// Call once per frame with elapsed seconds.
update(deltaSeconds, { rotorRpm: 900, nacelleTiltRad: Math.PI / 6 });
```

## OR-04 cabin

Select **OR-04** and choose **Cabin**, then switch between **Original** and **Pearl** to compare the earlier interior and the pearl cabin the game last flew from the same position. **Reference** opens the supplied image at its original resolution.

| Control | What to inspect |
| --- | --- |
| **Aircraft** | Drag to orbit the airframe and scroll or pinch to zoom. Select **Design Studio** to orbit underneath. |
| **Cabin** | Compare the central flight display, the pearl shoulders at each end, and the light reflected from the recessed cyan strip. |
| **Pilot** | Look straight ahead from the OR-04's seated eye position and boarding pitch. The rotor button changes the displayed RPM and parked state. |
| **Seating** | Inspect the four forward-facing chairs, the clear left sill, and the headliner. Drag to look around. |
| **Cutaway** | Orbit the open cabin to see all four seats, their mounts, and aisle clearance. |

[OR-04 design notes and historical measurements](or-04.md)

## Model API

The [`Model<Inputs>` interface](../../packages/model-api/src/model.ts) depends only on Three.js types. A factory takes construction options such as fuselage length and returns a fresh instance. Static models only need a `group` (any Three.js `Object3D`). A live model also provides `update(deltaSeconds, inputs)`. Each model defines its own inputs, such as RPM and tilt in radians for the Rescue VTOL.

The host supplies elapsed seconds and the current inputs. Treat the inputs as read-only and read them during the call, since the host can reuse the object. Pass zero seconds to apply a new state without advancing the simulation. For example, a host in `apps/client/src/` can pose Heron without opening the Studio.

```ts
import { heron } from './design-studio/agents/heron.ts';

const bird = heron();
scene.add(bird.group);
bird.update(0, { time: 1.5, movement: 1, travelTime: 1.5 });
```

For [agent motion](../../apps/client/src/design-studio/agents/model.ts), `time` selects a point in the animation in seconds, `movement` blends from idle (0) to moving (1), and `travelTime` accumulates `deltaSeconds * movement` so Courier's wheel turns continuously through a speed change.

## Add a model to the Studio

1. Build the model in local coordinates. Keep experimental assets in `apps/client/src/design-studio/`. For a model already in the game, reuse the game's factory or class as [Manta does](../../apps/client/src/design-studio/aircraft.ts).
2. Write a [`StudioModel` adapter](../../apps/client/src/design-studio/model.ts) that places the root on the stage. In `frame(view, camera)`, set the camera position and lens. Return a world-space target for orbit controls, or orient the camera and return `null` for a fixed viewpoint.
3. Declare a [parameter schema](../../packages/model-api/src/index.ts) using `range`, `toggle`, `select` or `color`. For example, `parameters: { speed: { type: 'range', label: 'Speed', min: 0, max: 2, step: 0.1, initial: 1 } }` generates a slider and makes its value available as `inputs.params.speed`. For a static model use `parameters: {}`. The Studio calls `update(0, inputs)` before framing so the camera fits the selected pose. Use `reference` for concept images and import assets through Vite so the offline build embeds them.
4. Register the adapter factory in [`catalog.ts`](../../apps/client/src/design-studio/catalog.ts) with a stable ID, display label, title, code and ordered view names. The first view is the default. The viewer creates each model on first selection and reuses it when switching back.
5. For live exports, register a factory under the same ID in [studio-exports.ts](../../apps/client/studio-exports.ts). Follow the adapters in [portable/](../../apps/client/src/design-studio/portable/). Build at the local origin and implement `update(dt, values)` using the same parameter names and units. The build bundles each model separately and keeps Three.js external to the downloaded JavaScript.
6. Open `/design-studio.html?model=your-id&environment=studio` and check the framing at desktop and phone widths. Switch models, check the generated controls, re-import the GLB and open the individual HTML file offline.

## Development

The viewer controls and URL state live in `apps/client/src/design-studio/viewer.ts`. Environment setup lives in `stages.ts`. The Manta's airframe, cabin, instruments and finishes live in `packages/manta/`. The game and Studio supply independent adapters. The archived OR-04 lives in `or04/` with its original cabin in `originalCabin.ts`.

Run `pnpm exec playwright test tests/e2e/design-studio.spec.ts tests/e2e/studio-files.spec.ts tests/e2e/modelkit.spec.ts` from the repository root for the viewer and export tests. After rebuilding, open the standalone file offline and check all vehicles, the reference images and night lighting.
