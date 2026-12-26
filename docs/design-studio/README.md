# Design Studio

Design Studio is an independent browser app in this repository. Preview three aircraft, five animated characters, the offshore platform, and rain and rotor spray under neutral lighting, edit their controls and physical layouts, and export selected models. The game and Studio use the same model source.

Manta opens by default. The playable game can use either Manta or the Heavy Rescue VTOL. The OR-04 remains an archive with both cabins.

Read the [architecture, model API and deployment guide](architecture.md). All workspaces are private to this repository.

## Open Design Studio

Run `pnpm studio` from the repository root. The [Studio](http://127.0.0.1:5186/) runs independently of the game server and requires no sign-in.

For an offline review, run `pnpm studio:build` and share **`apps/design-studio/dist/design-studio.html`**. Open the file directly in a browser with hardware graphics enabled. The renderer, fonts and reference images are embedded.

## Tune a model

Choose **Parameters** and drag a slider, select an option or pick a paint color. The controls follow the selected model. You can orbit while the panel is open. **Restore defaults** resets the selected model's settings. **Reset camera** changes only the view.

| Model | Parameters |
| --- | --- |
| Manta | Rotor speed, cockpit power, altitude, height above ground, airspeed, vertical speed, heading, pitch and roll |
| OR-04 | Rotor speed and cabin design |
| Rescue VTOL | Fuselage length (6–18 m, scaling the entire aircraft), hull paint, rotor speed and nacelle tilt (0–90°) |
| Characters | Movement from idle to full travel and animation speed |
| Platform | Wetness, night lighting, elevator doors, car height and call button, and a switch for each section |
| Rain and spray | Amount of rain and number of drops, night lights, lightning, sky light, wind speed and direction, a roof, the splash surface, and the strength, place and light of the spray |
| Animated GLB | Play or pause, clip selection and speed |

## Presets, physical layout and live models

Open **Parameters → Physical layout** on Manta or Rescue. Select a marker to edit its position, or choose the hull to edit its full collision dimensions. Coordinates use reference metres. The [layout guide](architecture.md#physical-layout) explains how scale and seat order work.

Choose **Export → Preset JSON** to share values and layout. Use **Import** or drop the file to reopen it. This selects the matching built-in model. URL sharing excludes physical edits.

For an external single-file ES module, choose **Import** and select a `.js` or `.mjs` file. **Isolated preview** runs it in a sandboxed frame with its own controls. Choose **Save JavaScript** to keep the edited settings. Read the [module contract and trust boundaries](architecture.md#external-javascript-and-trust-boundaries) before loading code.

To fly Rescue, run `pnpm dev`, open `/?offline&aircraft=rescue-vtol` on the game server and board at the helipad. [Deployment instructions](architecture.md#oilrig-integration-and-deployment) explain how to validate and select a preset for a shared world.

## Import a GLB

Choose **Import** or drop a self-contained binary glTF 2.0 file onto the viewport. The Studio reads it locally, centers it and scales it to fit the stage for inspection. Choose **Overview**, **Front**, **Profile** or **Top**. The preview uses the Studio's lighting. The original file keeps its units, origin, lights and embedded assets.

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

For GLB, pose the aircraft or pause a character before exporting. The exporter freezes live instrument screens as images and approximates custom finishes with standard materials. The platform’s painted steel, decking and grating are shaders, so they export plain white. Shader effects, clipping planes, procedural generators, live logic, stage lighting and camera presets are omitted. A hidden canopy stays hidden. To include the complete aircraft, use **Aircraft**.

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

## Inspect a character

Choose a body in the header. **Body** shows a three-quarter view. Choose **Front**, **Profile**, or **Rear** to compare silhouettes from the same angle, or press **1–4**. The studio keeps the selected angle when you switch characters.

Select **Idle** or **Move** to blend between cycles in place. **Pause** freezes the pose for inspection from any angle. **Play** resumes it. The studio starts paused when the device requests reduced motion. To share a moving view, use an address such as `/?model=heron&motion=move`.

| Character | Idle | Move |
| --- | --- | --- |
| [Skipper](skipper.webp) | Shifts weight, turns its helmet and blinks | Walks with heavy boots and swinging arms |
| [Fiddler](fiddler.webp) | Scans on eyestalks and opens its claws | Scuttles sideways on alternating sets of three legs |
| [Courier](courier.webp) | Balances on one wheel and glances around | Leans into turns with a bouncing aerial and cargo case |
| [Medusa](medusa.webp) | Drifts and scans with a single eye | Pulses its bell and trails eight curling probes |
| [Heron](heron.webp) | Tilts its head and dips its beak | Wades with high steps and spreading wing panels |

Each character owns its body and motion under [packages/models/characters](../../packages/models/characters). In-game agents continue to use their existing avatars. Server AI and navigation remain in Oilrig.

## Inspect an aircraft

Choose a vehicle in the header. The number keys follow the visible views from left to right.

| View | Manta | OR-04 | What to inspect |
| --- | --- | --- | --- |
| Aircraft | 1 | 1 | Orbit the whole airframe. Orbit below the floor to inspect the underside. |
| Cabin | 2 | 2 | Compare the dashboard, windshield and interior finishes. |
| Pilot | 3 | 3 | Check the forward sightline and instrument position. |
| Passenger | 4 | — | Look through Manta’s canopy from the right seat. |
| Seating | 5 | 4 | Inspect the seats and surrounding trim. |
| Cutaway | 6 | 5 | Orbit the open cabin to check layout and clearance. |
| Aft | 7 | — | Inspect Manta’s tail light and rear bodywork. |

Drag to orbit outside or look around from a fixed eye position inside. Scroll or pinch to zoom. Press **R** or select **Reset** to restore the current view. **Run rotors** starts the fans. **Stop rotors** parks them for closer inspection.

Choose **Bright** or **Dim** and adjust **Exposure** to inspect reflections, lights and shadows without moving the camera. The floor is at the model origin. The stage works with WebGPU and a WebGL2 fallback. Use the game to inspect the helipad, sky and ocean.

## Inspect the platform

Choose **Platform** in the header. The floor stands for the sea, at the model's origin. Press **1–5** for the views.

| View | What to inspect |
| --- | --- |
| Platform | Orbit the whole structure above the water. |
| Front | Check the south elevation, with the boat landing, stair tower and elevator. |
| Top | Read the deck plan, with north at the top. |
| Elevator | Inspect the shaft. Set **Car floor** and **Door opening** in **Parameters**. |
| Jacket | Look up from below the floor at the submerged legs and bracing. |

Turn sections off in **Parameters** to see behind them. **Dim** also lights the elevator. In **Bright**, use **Night lighting**.

## Inspect the rain and spray

Choose **Rain and spray** in the header. The rain falls around the camera, wherever it is. The floor is darker than for the other models in **Bright**, because the effects are pale. Press **1–4** for the views.

| View | What to inspect |
| --- | --- |
| Effects | See the rain and the ring of spray together, from standing height. |
| Rain | Look at the streaks, their slant and their spread of brightness. Change **Wind speed** in **Parameters**. |
| Splashes | Look down at the rings that drops leave on the floor. |
| Spray | Orbit the ring that the rotors kick up. |

These effects exist only in their shaders, so there is no **GLB** export. Choose JavaScript or HTML.

## Share a view

Copy the address after selecting the view. It records the built-in model, view preset, exposure, lighting and parameter values, including target RPM. Manual camera adjustments and the current animation frame are temporary. For offline reviews, send the full Studio HTML file along with the part of the address starting at `#`.

| Example | Address |
| --- | --- |
| Manta under dim light | `/?view=aircraft&time=night&exposure=0.92` |
| Original OR-04 cabin in the studio | `/?model=or-04&view=cabin&design=original` |
| Rescue VTOL from above | `/?model=rescue-vtol&view=top` |
| 10 m Rescue VTOL with fans tilted 45° | `/?model=rescue-vtol&p.length=10&p.tilt=45` |
| Platform with the elevator car at the main deck | `/?model=platform&view=elevator&p.carHeight=20` |
| Drizzle without spray | `/?model=particle-effects&view=rain&p.rain=0.2&p.sprayStrength=0` |
| Offline Manta passenger view | `design-studio.html#model=manta&view=passenger` |

## Manta

In **Aircraft**, orbit overhead to see how each silver Wishbone support branches into two separate fan rings. Select **Reference** to compare the model with the approved concept. Manta’s reference changes with the view. **Cutaway** shares the **Seating** reference.

![Manta in Design Studio from above, showing both Wishbone supports and four fan rings](manta-wishbone.jpg)

**Pilot** and **Passenger** use the aircraft’s seat cameras. Change **Parameters** to exercise the pilot display with simulated readings. **Run rotors** changes its RPM and state. **Seating** and **Cutaway** remove the canopy. In **Dim** lighting, inspect the headlight pools on the floor and switch to **Aft** to see the continuous red tail light.

## Heavy Rescue VTOL

Select **Rescue VTOL** for the 12 m search-and-rescue concept. Press **1–5** for **Aircraft**, **Front**, **Profile**, **Top** and **Rear**. Open **Reference** to compare these exterior views with the concept sheet. In **Top**, start the rotors to see the diagonal pairs turn in opposite directions. In **Profile**, select **Tilt 30°** to point all four fans forward or **Hover** to level them. The shared address preserves this setting.

The Studio imports [`@oilrig/rescue-vtol`](../../packages/models/aircraft/rescue-vtol/README.md) directly. The adapter supplies the inspection cameras and reference picture. The fill applies to aircraft finishes only.

Use **Export → JavaScript** to download a live model. Inside the repository, a workspace can also use the native factory directly.

```js
import { createRescueVTOL } from '@oilrig/rescue-vtol';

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
| **Aircraft** | Drag to orbit the airframe and scroll or pinch to zoom. Orbit freely beneath the airframe. |
| **Cabin** | Compare the central flight display, the pearl shoulders at each end, and the light reflected from the recessed cyan strip. |
| **Pilot** | Look straight ahead from the OR-04's seated eye position and boarding pitch. The rotor button changes the displayed RPM and parked state. |
| **Seating** | Inspect the four forward-facing chairs, the clear left sill, and the headliner. Drag to look around. |
| **Cutaway** | Orbit the open cabin to see all four seats, their mounts, and aisle clearance. |

[OR-04 design notes and historical measurements](or-04.md)

## Model API

The [`Model<Inputs>` interface](../../packages/model-api/src/model.ts) depends only on Three.js types. A factory takes construction options such as fuselage length and returns a fresh instance. Static models only need a `group` (any Three.js `Object3D`). A live model also provides `update(deltaSeconds, inputs)`. Each model defines its own inputs, such as RPM and tilt in radians for the Rescue VTOL.

The host supplies elapsed seconds and read-only inputs. Pass zero seconds to apply a pose without advancing time. A host that depends on `@oilrig/heron` can pose Heron directly.

```ts
import { createHeron } from '@oilrig/heron';

const bird = createHeron();
scene.add(bird.group);
bird.update(0, { time: 1.5, movement: 1, travelTime: 1.5 });
```

For [character motion](../../packages/model-api/src/character.ts), `time` selects a point in the animation in seconds, `movement` blends from idle (0) to moving (1), and `travelTime` accumulates `deltaSeconds * movement` so Courier's wheel turns continuously through a speed change.

## Add a model to the Studio

Follow the [workspace and catalog workflow](architecture.md#add-a-model). The [catalog](../../apps/design-studio/src/catalog.ts) connects each model to its views. The [export plugin](../../apps/design-studio/studio-exports.ts) builds one JavaScript module for each factory.

## Development

`pnpm check` validates dependencies, data contracts, standalone builds and isolated imports. Run `pnpm test:studio` with a GPU and Chrome to exercise the cameras, controls, exported modules, file handling and Oilrig integration.
