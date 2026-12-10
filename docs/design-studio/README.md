# Design Studio

Design Studio is a standalone tool for building and reviewing Oilrig assets. It shares rendering code with Oilrig and ships separately from the playable game. Models are authored in TypeScript and previewed in the browser.

Inspect the two-seat **Manta** or the four-seat **OR-04** without joining a game. The Manta is the aircraft the game flies and opens by default: the Studio shows the game's own model, with its live flight display, rotors and lamps. The OR-04 is the air taxi the game flew before it. It is kept here as an archive, with both of its cabins, and is no longer in the game.

## Open Design Studio

From the repository root, run `pnpm studio` to open the viewer. No game server or sign-in is required.

For an offline review, run `pnpm studio:build` and share **`apps/client/dist/design-studio/design-studio.html`**. Open the file directly in a browser with hardware graphics enabled. The renderer, fonts and reference images are embedded.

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

Copy the address after selecting the view. It records the vehicle, view preset, OR-04 cabin design, environment and lighting. Manual camera adjustments and rotor motion are temporary. For offline reviews, send the HTML file along with the part of the address starting at `#`.

| Example | Address |
| --- | --- |
| Manta on the helipad at night | `/design-studio.html?view=aircraft&environment=helipad&time=night` |
| Original OR-04 cabin in the studio | `/design-studio.html?model=or-04&view=cabin&design=original&environment=studio` |
| Offline Manta passenger view | `design-studio.html#model=manta&view=passenger&environment=studio` |

## Manta

In **Aircraft**, orbit overhead to see how each silver Wishbone support branches into two separate fan rings. Select **Reference** to compare the model with the approved concept. Manta’s reference changes with the view. **Cutaway** shares the **Seating** reference.

![Manta in Design Studio from above, showing both Wishbone supports and four fan rings](manta-wishbone.jpg)

**Pilot** and **Passenger** look from the game's own seated eyes, so what they show is what each seat sees aboard. Compare them to check the single pilot-side display, which reads the model's pose as it does in flight: **Run rotors** changes its RPM and state. **Seating** and **Cutaway** remove the canopy. At night, check the headlights on the helipad and switch to **Aft** to see the continuous red tail light.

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

## Add a model

1. Create a module under `apps/client/src/design-studio/` that exports a factory returning `StudioModel`. Use `aircraft.ts` as an example. Keep experimental assets inside the tool until they are ready for the game; an asset the game uses is built by the game's own module and only shown here, as the Manta is.
2. Return a Three.js `group` positioned on the stage and a `frame(view, camera)` function. Set the camera position and lens. Return a world-space target for orbit controls, or orient the camera and return `null` for a fixed viewpoint.
3. Register the factory in `catalog.ts` with a stable ID, display label, title, code and ordered view names. The first view is the default. The viewer creates each model on first selection and reuses it when switching back.
4. Leave optional hooks out for a static prop. The current variant and animation controls are for cabin comparison and rotors. Use `reference` for concept images and `update` for lighting changes. Import assets through Vite so the offline build embeds them.
5. Open `/design-studio.html?model=your-id&environment=studio` and check the framing at desktop and phone widths. Switch models and verify the controls match each selection.

## Development

The viewer controls and URL state live in `apps/client/src/design-studio/viewer.ts`. Environment setup lives in `stages.ts`. The Manta is the game's: its airframe, cabin and finishes are in `apps/client/src/world/manta/`, its dimensions in `DIMS.DRONE` (`packages/shared`), and `aircraft.ts` shows the game's `Drone` (`world/drone.ts`), so a change there changes the game. Only the Studio's cameras and reference images for it are in the adjacent `manta/` directory. The OR-04 is the Studio's alone: its geometry, finishes and dimensions are in `or04/` (the original cabin in `originalCabin.ts`), and nothing in the game imports them.

Run `pnpm exec playwright test tests/e2e/design-studio.spec.ts` from the repository root for the viewer tests. After rebuilding, open the standalone file offline and check both vehicles, the reference images and night lighting.
