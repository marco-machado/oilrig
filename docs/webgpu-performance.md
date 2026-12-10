# WebGPU rendering measurements, 10 December 2026

At the High quality setting and a fixed 2560×1440 resolution, the optimized build averaged **14.8% more frames per second** over two uncapped 60-second flights through the world. With the frame rate limit off, the original ran first in one pair and second in the other. The gains were 12.8% and 17.0% respectively. Individual scenes and other hardware can differ.

[![The camera approaches the rig’s helipad over the ocean](media/webgpu-flight.jpg)](media/webgpu-flight.mp4)

[Watch the 60-second flight](media/webgpu-flight.mp4) · MP4, 1080p, 30 FPS. This separate recording follows the same eight camera moves in the optimized build, including the sections that pass through the deck and below the waterline. The table below uses the uncapped 1440p runs.

**Mean frame time** is the average gap between consecutive browser animation frames. In the first original flight, 60,010 milliseconds divided by 9,360 gaps gives 6.41 ms per frame. Giving each flight equal weight, the average fell from **6.84 ms to 5.95 ms**. That saves 0.89 ms per frame, a **13.0%** reduction. The [glossary](#glossary) explains the other measurements.

| Uncapped flight | Original | Optimized |
|---|---:|---:|
| FPS, original first | 155.99 | 176.00 |
| FPS, optimized first | 137.66 | 161.09 |
| Mean FPS | 146.83 | 168.55 |
| Mean of run-average frame times | 6.84 ms | 5.95 ms |
| Mean of run p95 | 9.50 ms | 8.80 ms |
| Mean of run p99 | 10.90 ms | 13.55 ms |
| Frames over 41.7 ms | 0 | 0 |

The average improved, but occasional slow frames took longer. The p99 rose from 10.90 ms to 13.55 ms. The percentage of frames exceeding 17.2 ms rose from 0% and 0.07% to 0.16% and 0.26%. Both builds completed the route at full resolution without console or page errors.

At the normal 60 Hz cap, both builds held 60 FPS on deck, indoors and at the waterline. Each view ran for six seconds after three seconds of settling. No frame exceeded 16.8 ms. Average wall time inside animation callbacks increased from 2.48–2.64 ms to 2.99–3.17 ms. That timing includes browser waits.

## Visual checks and GPU work

The 27 screenshot pairs had a **mean absolute RGB difference of 0.001/255**. Each pixel has red, green and blue values from 0 to 255. At the same spot in both images, a change from `(100, 150, 200)` to `(103, 149, 202)` gives differences of 3, 1 and 2. We ignore the direction so increases and decreases cannot cancel out. That pixel averages `(3 + 1 + 2) ÷ 3 = 2` on the 0–255 scale. The benchmark averages these results over all pixels and then over all pairs.

A small average can hide local changes. Of 42,467,328 pixels, 277 changed by more than 8 in at least one channel, including 195 in the Ultra north view. The drone landing had the largest per-image mean (0.025/255), though no channel there changed by more than 7. The quality presets, render scales, ocean geometry, shadow resolutions and effect settings are unchanged.

On the deck at High quality, median WebGPU dispatches fell from 21 to 9, render passes from 73 to 69 and queue submissions from 32 to 24 per frame. Skipping a full-screen copy of the bloom effect removed one triangle from the draw count. Estimated memory in use fell by 94.3 MiB for textures and 6.0 MiB for buffers. The shadow pass trades more bind group changes (240 to 324 across the frame) for fewer pipeline switches (153 to 97).

## Method

The comparison uses the production client from `272a4c2` and the optimized working tree on the same Apple M5 Pro, macOS 26.5.2, Chrome 158.0.8127.108 headless with WebGPU and Metal. The benchmark runs offline, fixes the weather seed and disables dynamic resolution. High renders at 2560×1440. The frame cap is off for throughput. The flight covers all eight camera legs in 60 seconds with the game clock running.

For the image comparison, both builds use the benchmark's default 60 Hz cap, seeded randomness and a fixed clock. The harness captures frame 420 at 1536×1024 across all four presets. It compares the absolute change in each RGB channel. The largest per-pixel changes can include the movement of the boat between asynchronous wave readbacks.

## What changed

- **Waves.** The GPU calculates ocean waves one row or column at a time. Two temporary storage areas in workgroup memory use 16 KiB in total at Ultra. Each butterfly reads its inputs once to calculate both outputs.
- **Water transparency.** The ocean uses one copy of the depth data to bend the underwater view and keep foreground objects out of it. It skips reading the background colour only where no light passes through the water. All six mip chains still run, sharing one command encoder through the WebGPU texture helper in Three.js release 187.
- **Shadows and lights.** Both shadow cascades now share one atlas pass. They retain their cameras, depth format, resolution and PCF filtering. The unused colour target has one channel. The game skips inactive lamps before calculating which light clusters they reach.
- **Surface detail and camera effects.** The concrete shader checks only nearby cells that could contain a visible speck. Lens flare reads the bloom texture directly, and the exposure pass no longer reserves an unused depth buffer.

## Glossary

### Reading the results

| Term | Meaning in this test |
|---|---|
| Frame, FPS and throughput | A frame is one image in the animation. Throughput is how many frames the game produces per second (FPS). Higher is faster. |
| Mean frame time and ms | Total time between the first and last frame divided by the number of gaps between frames, in milliseconds (1 ms is 1/1,000 of a second). Lower is faster. |
| Cap, uncapped and Hz | Hertz (Hz) counts refreshes per second. A 60 Hz cap allows about 16.7 ms per frame. Uncapped flights let the game run as fast as it can. |
| Mean and median | The mean adds the measurements and divides by their count. The median is the middle value when sorted. |
| p95 and p99 | In one run, 95% or 99% of frame times fall at or below that threshold. The table averages each threshold across the two runs. |
| Animation callback and wall time | The browser calls the game's update and drawing code each frame. Wall time measures elapsed time inside that code, including waits. |
| Preset, render scale and dynamic resolution | A preset such as High or Ultra selects graphics settings. Render scale controls how many pixels the game draws. Dynamic resolution adjusts that scale while playing. |
| Seed and fixed clock | A seed repeats a sequence of random choices. A fixed clock gives matching frames the same game time in both builds. |
| Absolute RGB difference | How much the red, green and blue values of matching pixels changed, ignoring whether each went up or down. Each colour is a channel. Zero difference in all three means an exact match. |

### How the game draws a frame

| Term | Meaning in this test |
|---|---|
| GPU, WebGPU and Metal | The graphics processing unit (GPU) draws the scene. The game sends work through the browser's WebGPU interface, which uses Apple's Metal graphics system on this Mac. |
| Headless Chrome | Chrome running without a visible browser window. |
| Shader, dispatch and render pass | A shader is a program on the GPU. A dispatch starts a batch of calculations. A render pass groups drawing commands that write to the same targets. |
| Command encoder and queue submission | An encoder records GPU commands. A submission sends recorded work to the GPU's queue. |
| Pipeline and bind group | A pipeline selects shaders and drawing rules. A bind group supplies the data those shaders use. |
| Texture, buffer, KiB and MiB | A texture stores image-like data. A buffer stores a sequence of bytes. One KiB is 1,024 bytes and one MiB is 1,024 KiB. |
| Workgroup memory and butterfly | GPU workers share temporary storage within a group. A butterfly combines two wave inputs into two outputs as the game calculates the ocean surface. |
| Depth buffer, refraction and transmission | Depth records how far surfaces are from the camera. Refraction bends the underwater view. Transmission controls how much light passes through water. Depth helps keep foreground objects out of that view. |
| Mip chain | A series of progressively smaller copies of a texture, useful for drawing distant or small details. |
| Shadow cascades, atlas and PCF | Cascades cover different distances from the camera. An atlas packs their shadow maps into one texture. Percentage-closer filtering (PCF) combines nearby shadow tests to soften edges. |
| Light cluster | A region of the view with a list of lamps that could illuminate it. |
| Bloom, lens flare and exposure | Bloom creates a glow around bright areas. Lens flare simulates reflections inside a camera lens. Exposure controls overall brightness. |
| Asynchronous wave readback | The game requests wave heights from the GPU and continues while it waits. The result can arrive on different frames, slightly shifting the boat between captures. |

## Reproduce

Build each revision with `pnpm build` and copy its `apps/client/dist/client` to a separate directory. Set `BASE` and `NEW` to the two copies. Run timing suites one at a time without other GPU tests running.

```sh
pnpm bench timing --uncapped --only high-path --runs 2 --settle 3 --build base="$BASE" --build new="$NEW"
pnpm bench timing --only high-deck,high-interior,high-waterline --settle 3 --seconds 6 --build base="$BASE" --build new="$NEW"
pnpm bench count --only high-deck --seconds 2 --build base="$BASE" --build new="$NEW"
pnpm bench shots --build base="$BASE" --build new="$NEW"
pnpm bench diff bench-results/shots/base bench-results/shots/new
```
