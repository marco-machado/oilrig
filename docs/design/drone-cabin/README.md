# OR-04 cabin review

Open the standalone HTML in a browser with hardware graphics enabled. It opens on the complete aircraft. Choose **Cabin**, then switch between **Original** and **In game** to compare the earlier interior and the approved pearl cabin from the same position. **Reference** opens the supplied image at its original resolution.

| Control | What to inspect |
| --- | --- |
| **Aircraft** | Drag to orbit the airframe and scroll or pinch to zoom. Select **Studio** to orbit underneath. |
| **Cabin** | Compare the central flight display, the pearl shoulders at each end, and the light reflected from the recessed cyan strip. |
| **Pilot** | Look straight ahead from the game's seated eye position and boarding pitch. The rotor button changes the displayed RPM and parked state. |
| **Seating** | Inspect the four forward-facing chairs, the clear left sill, and the headliner. Drag to look around. |
| **Cutaway** | Orbit the open cabin to see all four seats, their mounts, and aisle clearance. |

Keys **1–5** select the views in order. **R** restores the selected camera. The helipad uses WebGPU. Browsers using WebGL2 open the Studio environment.

## Design and fit

The game, standalone review and object viewer all instantiate `Drone` from `apps/client/src/world/drone.ts`. It builds the approved fittings in the same file and updates the physical instruments from the aircraft pose, ground height and seat occupancy. The standalone review can also display the previous interior from game revision `c78ee07`.

The flight display measures **1.55 m along the glass**, down from 2.16 m in the first review. The height is 0.17 m. The indicator, labels, and five flight readings are laid out on a canvas sized to the physical face, with even spacing along its curve. The left joystick, its pedestal, and its switch have been removed. The front passenger seat points straight forward on its original mount.

The windscreen uses the aircraft's carbon arch. The pearl overhead lining starts behind the pilot's eye. The two forward rotor joints meet the outside of the arch through tapered fittings, then follow the original boom centrelines out to the ducts. These fittings are visible from both inside and outside the aircraft.

![The physical dashboard and forward view immediately after boarding the drone in Oilrig](pilot.webp)

![Whole aircraft on Oilrig's helipad](aircraft.webp)

| Original cabin | In-game pearl cabin |
| --- | --- |
| ![Oilrig interior at the comparison camera](original.webp) | ![Pearl interior at the same camera](cabin.webp) |

[Four-seat cutaway](cutaway.webp) · [Forward-facing seats and left sill](seating.webp)

## Run the viewer

```sh
pnpm drone:review
```

To rebuild the self-contained file, run `pnpm drone:build`. The output is `apps/client/dist/drone-review/drone.html`. The file embeds its renderer, fonts, and reference image and also opens directly from disk.

## Verification

The production game and the standalone viewer each matched all 47 meshes in the approved review, including all 21 cabin meshes across both upholstery detail levels. The comparison checked vertex attributes, indices and instance matrices. Chrome opened the single HTML with networking disabled, rendered all five views, decoded the embedded 1731 × 908 reference and made zero HTTP requests.

The in-game boarding test approaches the parked aircraft, boards with **E**, takes off with **Space** and switches between the cabin and chase view with **V**. It checks the pilot's eye position, instrument power and live RPM. The on-screen flight HUD appears only in chase view for both pilots and passengers. Both builds, TypeScript checks, 160 unit and server tests and 12 browser tests passed.

A grid of 555 rays sampled the view from the pilot's eye, covering 45° on either side of the nose and elevations from 10° below to 25° above the horizon. In the first review, 292 rays hit the proposed overhead lining. In this revision, zero hit it. The carbon frame and the aircraft's exterior hardware are visible around the edge of the windscreen.

The following counts cover the entire parked scene, including the helipad, water, and post-processing. The desktop viewport was 1500 × 920. Portrait used a 390 × 844 browser viewport on the same computer.

| Helipad view | Draw calls | Triangles | Resident geometries | Resident textures |
| --- | ---: | ---: | ---: | ---: |
| Original cabin | 33 | 147,798 | 35 | 33 |
| Pearl cabin | 41 | 288,666 | 45 | 40 |
| Whole aircraft | 48 | 208,482 | 46 | 40 |
| Whole aircraft, portrait | 48 | 179,602 | 46 | 40 |

With the rotors running and shadows updating, the whole-aircraft view peaked at 92 calls and 371,442 triangles on desktop and 73 calls and 262,858 triangles in portrait. The chairs share vertex buffers across all four mounts. Beyond 8.5 metres they retain their shape and woven material at a coarser resolution. Moving back into the cabin restores the individual stitches and shell edging.

At the same cabin camera, the canvas inspector measured a 5th-to-95th percentile luminance span of 81.8 for the original and 194.7 for the proposal on a 0–255 scale. The helipad uses one shadow-casting sun with a 2048-pixel desktop or 1024-pixel portrait shadow map. The detailed upholstery and the ocean render are the largest sources of triangles.

### Visual assessment

These judgments cover the cabin at the matched camera and the pilot and seating views. The scale runs from 0 for placeholder work to 3 for showcase detail.

| Surface | Original | In game | Visible difference |
| --- | ---: | ---: | --- |
| Cabin forms | 1.5 | 2.5 | The moulding sweeps around the doors and meets the glazing. Every chair has a contoured shell and a floor pedestal. |
| Materials | 1 | 2.5 | Pearl lacquer, brushed trim, woven cloth, microsuede, and carpet give distinct responses to the same sunlight. |
| Lighting | 1.5 | 2.5 | Rotor and pillar shadows cross a readable footwell. Light from the recessed strip fades across the lining. |
| Flight instruments | 1 | 3 | The artificial horizon, labelled telemetry and changing rotor indicator fit the physical curved panel at the pilot's eye height. |
