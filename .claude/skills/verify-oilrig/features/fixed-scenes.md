# Fixed scenes

Query parameters put the game in a fixed scene with no server and no sign-in: a named camera, an
hour and date, a weather, a graphics preset, a drone phase, and rendering features switched off.
This is how a change to what the world looks like is checked: same scene, before and after.

## Sub-features

- `scene-open` renders a scene from `?offline&cam=…` with no start screen in the way.
- `scene-conditions` fixes the hour, date and weather.
- `scene-drone` fixes the drone in a phase of its flight.
- `scene-preset` renders at `q=low`, `medium`, `high` or `ultra`.
- `scene-off` switches rendering features off with `off=`.
- `scene-clean` renders without console or WebGPU errors.

## How to get to it (user POV)

- Open the game with `?offline&cam=<camera>` and any of `hour`, `date`, `weather`, `q`, `drone`, `droneT`, `off`, `perf`, `fixedres`. README "Visual debug URLs" lists the cameras (`ref`, `aerial`, `deck`, `pad`, `waterline`, `interior`, `tender`, `lift`, `doors`, …), weathers and drone phases.

## Driving it with verify.ts

Preconditions:

- `$V doctor` ends with `worth driving`, with `WebGPU` showing an adapter. An attached run (`$V up --attach http://localhost:5173`) is enough: `?offline` touches nothing shared.
- The scene's URL is written down, so the same one is opened before and after a change.

- **Open the scene.** Run `$V browser --as scene goto '/?offline&cam=pad&drone=landed&hour=17.5&weather=fair&q=high&date=2026-12-21'`. It returns once frames advance; a browser the game cannot start in fails here with the page's own message.
- **Let it settle.** Run `$V browser --as scene wait '__oilrig.stats.frames > 120'`. The first frames compile shaders and bake the interior's light probes; a picture taken at once can show them unfinished.
- **Read what it is showing.** Run `$V browser --as scene eval '({ frames: __oilrig.stats.frames, drone: __oilrig.droneState().phase, hour: __oilrig.dbg.hour, off: [...__oilrig.dbg.off], overlay: __oilrig.ui.overlayVisible })'`. `drone` is `landed`, `hour` is `17.5`, `off` is empty and `overlay` is `false`.
- **Capture it.** Run `$V browser --as scene shot fixed-scenes/pad-1730-fair-high`. Open the picture: the Manta stands on the helipad in late light.
- **Check it is clean.** Run `$V browser --as scene console --errors`. It prints `no errors`.
- **Switch features off.** Run `$V browser --as scene goto '/?offline&cam=waterline&hour=11&weather=fair&q=low&off=ocean,rain'` and the same `eval`. `off` is `["ocean","rain"]`, and the picture has no sea.
- **Another preset.** Open the first URL with `q=ultra` and capture it under its own name. Every preset must render and stay clean.
- **Proof.** For a change to the look of something: the same URL captured before the change and after it, under names that say which (`…-before`, `…-after`), each with its `eval` output and `console --errors`. Say which cameras were looked at; one camera proves one view.

## Gotchas

- A URL without `cam=` shows the start screen. Offline it has `Come aboard` and no sign-in; choose it to walk the scene ([Moving about](./moving-about.md) works there, with nothing checked by a server).
- An edit to a client file reloads the page, also in the middle of a capture. Capture "before" from the unchanged tree first (or from `git stash`), then make the change.
- Frame times read here are a headless Chrome's on this machine with other work going on. Use `pnpm perf` or `pnpm bench timing` for numbers (CLAUDE.md), not `__oilrig.perf.report()` from this page.
- Views that show the tender (the cameras `tender` and `lift`, and the wide `ref` views) differ by a few pixels from run to run, because the boat follows waves read back from the GPU. Compare those by eye, not by pixel.
- Rain and storm are dark on purpose and lit only by the sky and the lamps (CLAUDE.md, "Under a closed sky there is no sun"). A dark picture there is not a failure.
- For the 27 reference pictures of a whole build, and a pixel comparison of two builds, use `pnpm bench shots` and `pnpm bench diff` (`docs/performance.md`) instead of capturing them one by one here.
- `pnpm test:render` is what proves that every preset starts with no error on a clean server; this recipe looks at particular scenes.
