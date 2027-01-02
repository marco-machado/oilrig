# Startup: shader and pipeline compilation

**Status:** on. three is r187 since 21 Nov 2026, and `main.ts` runs the precompile when `REVISION` is 187 or later. Of the checklist at the end, steps 1, 2 and 4 are done, and `docs/performance.md` has warm and cold startup timings on r187 (step 5); the precompile match (step 3) and the night screenshots against r186 have not been checked.
**Area:** `apps/client` startup: the loading screen's "Compiling shaders" and "Warming up the ocean and lighting" steps.

## Summary

The "Warming up the ocean and lighting" step is the game's first frame. On three r186 that frame builds every material's shader (396 node graphs, about 3 s of CPU) and creates 367 GPU pipelines one at a time. Chrome compiles each pipeline on its GPU process's main thread and shows no frames meanwhile. When the browser has those pipelines cached from an earlier visit, that costs nothing. When it doesn't (a first visit, and after any change to the shaders), it took 15–20 s more, partly after the loading screen had gone, with the game frozen.

| Build (High, 2560×1440) | Warm: loader gone / 120 frames | Cold: loader gone / 120 frames |
|---|---|---|
| three r186, as shipped | 3.8 / 5.8 s | 7.8 / 25.4 s |
| three dev, code unchanged | 0.6 / 2.7 s | 21.7 / 23.7 s |
| three dev (+ two open PRs, below), scene pass precompiled | 0.9 / 2.85 s | 5.3 / 24.4 s |
| three dev, everything precompiled (this fix) | 1.0–1.1 / 3.0 s | 4.1–4.3 / 6.0–6.3 s |

Times drifted up by as much as 20% over the hours of measuring as the machine warmed up, so compare rows measured together. Run alternately, the shipped code and the code with the fix (switched off) loaded in the same time on r186, and the committed fix matched the prototype on three dev.

## How it was measured

- Headless Chrome with Playwright's own profile, `--enable-unsafe-webgpu --use-angle=metal`, on an Apple M5 Pro. The production build was served from disk, with `?offline&q=high` at 2560×1440.
- The time of each loading step came from the loader's text, and frame counts from `__oilrig.stats.frames`. The profiler (`perf.ts`) gave each frame's CPU time and gap.
- **Cold** runs changed a constant in the fog shader (`fogFactor` in `env/atmosphere.ts`) for every run. That makes every lit material's shader new to the GPU, the way a first visit or a shader edit does. Post-processing and compute shaders don't use fog, so they stayed cached: a real first visit is somewhat slower than "cold" here.
- **three dev** builds pointed Vite aliases for `three`, `three/webgpu`, `three/tsl` and `three/addons/*` at a checkout of three's dev branch (commit `087f01f`, 22 Oct 2026). None of this changed the repo.

## Why the first frame did all the work

1. **`renderer.compileAsync(scene, camera)` was wasted (0.7 s).** It compiles for the plain screen. Every frame renders through the post-processing scene pass, which renders one call depth deeper, and r186 keeps shader builds per call depth. So the first frame built everything again. Calling `PassNode.compileAsync()` instead doesn't help on r186: the first frame still rebuilt all 396, and the loading screen stayed up for 6.4 s instead of 3.8 s (warm).
2. **r186 compiles one object at a time.** `compileAsync()` waits for each object's pipelines before starting the next, so the GPU never compiles in parallel.
3. **The drone starts hidden** (`world/drone.ts`) until its first update, so no precompile saw its ~30 materials.
4. **The light-probe bake needs its own pipelines.** `LightProbeGrid.bake()` swaps the sun for a `DirectionalLight`, hides the grid and adds an unlit copy of it for bounce light. That makes a different light set, so the scene needs a second set of pipelines, and nothing precompiles them. Cold, that alone was about 17 s (24.4 s against 7.7 s with `?off=probes`).
5. **The first bake changes every lit shader.** Once it has baked, the grid takes part in the lighting of every lit material. A precompile run before any bake therefore compiled shaders the first frame no longer uses.

## Upstream (three r187)

Merged into three's dev branch for r187:

- [#34816](https://github.com/mrdoob/three.js/pull/34816): `compileAsync()` creates pipelines in parallel (up to 16 at a time).
- [#35014](https://github.com/mrdoob/three.js/pull/35014): shader builds are shared across call depths, so a pass reuses what `compileAsync()` built.
- [#35019](https://github.com/mrdoob/three.js/pull/35019): the cache key of shadow-casting lights no longer changes between `compileAsync()` and the first render.
- [#34909](https://github.com/mrdoob/three.js/pull/34909), [#35145](https://github.com/mrdoob/three.js/pull/35145), [#35150](https://github.com/mrdoob/three.js/pull/35150): faster probe bakes. The bake now captures 8 probes per render, through an `ArrayCamera`.

Still open, and not needed here: [#35168](https://github.com/mrdoob/three.js/pull/35168) (`PassNode.compileAsync()` with the pass's render settings) and [#35092](https://github.com/mrdoob/three.js/pull/35092) (shadow pipelines in `compileAsync()`). Without them a cold start took 6.2–6.3 s, the same as with them.

## The fix

`precompile()` in `game/precompile.ts` runs during "Compiling shaders", when three is r187 or later. Each step fixes one of the mismatches above:

1. It updates the atmosphere and lights once, so the environment map, sun and lamps are as the first frame will have them.
2. It makes every object visible and turns frustum culling off, so the hidden drone and objects outside the boot camera are compiled too.
3. `InteriorLight.compileAsync()` compiles the bake's pipelines. It copies the bake's setup: the same hidden objects, the grid hidden, the sun swapped, its bounce grid added, a half-float target, and an `ArrayCamera` of 8 probes × 6 faces. The order counts: the lights' order is part of a shader's cache key, so adding the bounce grid before the sun is swapped makes the bake build its pipelines again.
4. It bakes the first probe, so the grid is part of the lighting the way it is in the first frame.
5. It compiles the scene pass (`pipeline.scenePass.compileAsync()`), then restores visibility and culling.

Afterwards the first frame creates 36 render pipelines. 16 of them are identical to precompiled ones (the browser has them already), and 20 are post-processing passes. The game looks the same: screenshots of four views at day and night differ from the build without the fix by at most 0.12/255 on average.

## Upgrade checklist (three r187)

1. Update `three` and `@types/three`. The precompile turns on by itself.
2. **Port `render/stableClusteredLighting.ts`.** Done: it overrides `_updateLightsTexture` (renamed in r187; a stale override stops running with no error, and the aimed downlights then light the ceiling). Since the performance pass of November 2026 the cone is written into the spot row of three's lights texture, so three's own loop applies it; the `_getLightData` override and the separate aim texture are gone. The fixed cluster grid is gone, since r187 keeps the grid's dimensions in uniforms and a resize no longer rebuilds lit shaders. r187's clustered lighting also reads spot-light data (`spotDirection`), so it may be able to replace the aimed point lights. That hasn't been checked. r187 also dropped `LightProbeGrid.falloff` and moved the probes half a cell inside the grid's box, so the Bridge's grid now spans the whole room, at half the intensity (the floor and ceiling used to sit halfway through the falloff). And r187 clusters lights for the bake's `ArrayCamera` itself, not for its sub-cameras, so the bake lost the downlights and the room its bounce light: in an `ArrayCamera` render, `StableClusteredLightsNode` loops over every light instead. With both, night screenshots match r186 (mean brightness 71.0 against 71.1 in the interior, 52.0 against 51.9 on the terrace).
3. **Check that the precompile still matches.** `InteriorLight.compileAsync()` depends on the bake's internals: `_updateBounceGrid()`, `_bounceGrid`, 8 probes × 6 faces per capture, and a half-float target. If three changes them, the bake builds its own pipelines again. That means a slow cold start, but no error. In the profiler, the first frame should create about 36 render pipelines, and a cold start should take about 6–7 s here, not 25.
4. **Revisit `PER_FRAME`** in `world/interiorLight.ts`. r187 renders 8 probes per capture, so baking 1 probe per frame leaves 7 slots of each capture empty, and #34909 reports bakes about 4× faster. Done: 2 per frame, which halves a re-bake (2.24 s to 1.12 s at 60 Hz) for under 1 ms a frame; 4 or 8 cost 2–4 ms a frame (`docs/performance.md`).
5. Measure cold and warm startup again, and compare night screenshots with r186.
6. **Check that the ocean's work buffers are still taken.** `deviceArray` in `@oilrig/ocean` (`src/simulation.ts`) creates them on the device and sets `backend.get(attribute).buffer`; `createAttribute` in three's `WebGPUAttributeUtils` leaves such a buffer alone, and `createStorageAttribute` in `WebGPUBackend` asks for the usage that `deviceArray` gives. If three replaces one with its own, the console shows `OceanSimulation: three did not take a storage buffer…` after the first frame and `pnpm test:render` fails; a changed usage shows as a WebGPU validation error. If three stops reading that place altogether, nothing is logged and the buffers exist twice, so also run `pnpm bench count` against a build: GPU buffers alive on High should stay 65.3 MB, and the contents uploaded at creation 45.7 MB. Not part of the startup work: it is here because this is the upgrade checklist.
7. **Check the ocean's mipmaps on a GPU.** After each frame's simulation, `OceanSimulation.update()` in `@oilrig/ocean` calls three's private `textureUtils.generateMipmaps(texture, encoder)` for each displacement and derivative map. Verify that it still records all six mip chains into the supplied encoder and inspect the sea on screen. A call that silently does nothing leaves the sea solid white with no console error. If three removes or renames the function, the simulation leaves three's automatic mipmaps enabled.
8. **Check the baked sky light.** `OccludedSky` in `render/skyVisibility.ts` is the scene's `environmentNode`. three asks it twice, for the diffuse light and for reflections, and it tells them apart by `context.getTextureLevel()`, which is a constant for the diffuse light. If that changes, the Bridge's floor turns bright blue again by day, with no error. Compare the `interior` and `walkway` views of `pnpm bench shots`.
9. **Check that the occlusion still finds the indirect light.** `StableClusteredLightsNode.setup()` wraps `finish()` of three's lighting model to keep `reflectedLight.indirectDiffuse` and `indirectSpecular` apart for `render/pipeline.ts`. If three renames any of them, the occlusion fades on shaded surfaces or the shaders fail to build. Compare the `lounge-dusk` and `interior` views.

## Limits

- One machine (Apple M5 Pro), headless Chrome on macOS (Metal). Other GPUs and browsers weren't measured.
- In the cold runs, post-processing and compute pipelines stayed cached (see above).
- The fix was verified against three's dev branch of 22 Oct 2026, and r187 may differ.
