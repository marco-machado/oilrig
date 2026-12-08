# Platform map

The platform map shows every named place on the platform's three levels, with the id and
coordinates an agent uses to go there. It is a page of its own that needs no sign-in and no
WebGPU, and the same page opens as a dialog from the game's menu while the world keeps running.

## Sub-features

- `map-page` opens `/map.html` and shows the levels and the places of one level.
- `map-link` opens a place directly from `/map.html#<place id>` and keeps the address in step with the selection.
- `map-place` shows a selected place's name, id and coordinates.
- `map-views` switches between the 3D cutaway and the overhead view.
- `map-in-game` opens the map over the game from the menu and returns to the menu when closed.

## How to get to it (user POV)

- Open `/map.html`, or a place's link such as `/map.html#boat-landing`.
- Aboard, press Esc and choose `Platform map`. Esc, a click outside the map or `Close map` returns to the menu.

## Driving it with verify.ts

Preconditions:

- `$V doctor` ends with `worth driving` (an attached run will do for everything but the in-game entry online).
- For the in-game entry: aboard as Verifier (session `a`), menu closed.

- **Open a place's link.** Run `$V browser --as m goto '/map.html#boat-landing'`. The title is `Boat landing · Platform map · Oilrig`, `$V browser --as m text h2` prints `Boat landing` and `$V browser --as m text code` prints `boat-landing`.
- **The page's structure.** Run `$V browser --as m aria`. It shows the navigation `Levels` with `Main deck`, `Lower walkway` and `Landing`, the navigation `Places on this level`, the region `Platform model` and the button `Top view`.
- **Switch the view.** Run `$V browser --as m click --role button --name 'Top view'`. The button now reads `3D view`; choosing it switches back.
- **Choose a level and a place.** Run `$V browser --as m click --role link --name 'Main deck' --exact` and `$V browser --as m click '#places a[href="#helipad"]'`. `text h2` prints `Helipad`, `text code` prints `helipad`, and `$V browser --as m url` ends in `/map.html#helipad`.
- **The coordinates are the world's.** Run `$V browser --as m text main` and `$V api GET /places`. The page's text contains `X42 m Y20 m Z0 m` and the API gives `helipad` the position `[42, 20, 0]`.
- **Open it in the game.** Run `$V browser press Escape`, `$V browser click --role button --name 'Platform map'`. `$V browser visible --role dialog --name 'Platform map'` prints `true` and `$V browser eval '__oilrig.controls.enabled'` prints `false`.
- **Use it there.** Run `$V browser click --frame 'iframe[title="Platform map"]' --role link --name Landing --exact` and `$V browser click --frame 'iframe[title="Platform map"]' '#places a[href="#elevator-landing"]'`. `$V browser text --frame 'iframe[title="Platform map"]' h2` prints `Elevator (boat landing)`.
- **Close it.** Run `$V browser press Escape`. The dialog is gone (`visible` prints `false`), the menu is still open (`$V browser visible '.oh-rail'` prints `true`) and `__oilrig.controls.enabled` is `true` again.
- **Proof.** Capture the standalone page on a place (`$V browser --as m shot platform-map/01-helipad`, `$V browser --as m aria --out platform-map/02-helipad`), the dialog over the game (`$V browser shot platform-map/03-in-game`, taken while it is open) and the `$V api GET /places` output. Then `$V browser console --errors` for `m` and `a`.

## Gotchas

- The level link `Landing` needs `--exact`: `Boat landing` contains it.
- In the game the map is an iframe. Without `--frame 'iframe[title="Platform map"]'` nothing inside it is found.
- Esc closes only the dialog. The menu behind it stays open, with the focus back on `Platform map`.
- The standalone page draws its model with WebGL and falls back to an overhead chart without it; `tests/e2e/map.spec.ts` covers the fallback, this recipe does not.
- Every place of the layout must be on the map. `tests/e2e/map.spec.ts` compares the full lists; here, compare `$V api GET /places` with the links of each level when a place was added or renamed.
