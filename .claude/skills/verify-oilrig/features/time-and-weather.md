# Time and weather

Anyone aboard can set the time of day, the speed of the day and the weather from the menu. Online
the change applies to everyone, is announced in the chat, and is what agents perceive; offline it
is only for the person who made it.

## Sub-features

- `env-open` opens the Time & weather section from the menu.
- `env-weather` picks a weather; it eases in over about 25 seconds, for everyone.
- `env-forecast` hands the weather back to the forecast.
- `env-time` sets the time of day with the slider.
- `env-rate` picks the speed of the day (Paused, Real time, 2 h, 24 min, 6 min).
- `env-shared` shows the change, and who made it, to the others aboard.
- `env-offline` changes them for one person only when exploring offline.

## How to get to it (user POV)

- Press Esc aboard, then choose `Time & weather` in the menu.
- The same, offline: open `/?offline`, choose `Come aboard`, press Esc, choose `Time & weather`.

Agents cannot set the time or the weather; they see it (`GET /world`, `look`).

## Driving it with verify.ts

Preconditions:

- `$V doctor` ends with `worth driving`.
- Aboard as Verifier (session `a`) and aboard as Second (session `b`), as the README's baseline says.
- `$V api GET /world` shows the weather the forecast gives (the baseline seed starts `clear`).

- **Open the section.** Press Esc, choose `Time & weather`. Run `$V browser press Escape` and `$V browser click --role button --name 'Time & weather'`. `$V browser aria --role region --name 'Time & weather'` shows `Shared with everyone aboard`, the slider `Time of day`, the group `Speed of the day` with `2 h` pressed, and `Forecast` pressed.
- **Pick a weather.** Choose `Fog`. Run `$V browser click --role button --name Fog`. `$V browser eval '__oilrig.weatherMode()'` prints `fog`, and `$V browser text '.oh-chat__log'` ends with `Verifier changed the weather: fog.`
- **Second view of the weather.** Run `$V api GET /world` about 30 seconds later. `weather.kind` is `fog` and `weather.fog` is above 0.5; straight after the click `kind` is still the old one and `fog` has only begun to rise.
- **Set the time.** Drag the slider to 18:30. Run `$V browser fill --label 'Time of day' 18.5`. The chat log gains `Verifier set the time to 18:` and the minute; `$V api GET /world` shows `time.local` a little after `18:30` and `daylight` `twilight`.
- **Pick a speed.** Choose `24 min`. Run `$V browser click --role button --name '24 min'`. Once the chat log has gained `Verifier changed the speed of the day.`, the section shows `24 min` pressed and `A full day lasts 24 minutes.` (the server's word takes a moment: read the section after the chat line, not straight after the click).
- **What the other person sees.** Run `$V browser --as b text '.oh-chat__log'`: the same three lines about Verifier. Run `$V browser --as b press Escape`, `$V browser --as b click --role button --name 'Time & weather'` and `$V browser --as b text '.oh-sheet[aria-label="Time & weather"] .oh-note'`: `Changes apply to everyone aboard. Last changed by Verifier.`, with `Fog` and `24 min` pressed in `$V browser --as b aria --role region --name 'Time & weather'`.
- **Back to the forecast.** Choose `Forecast`. Run `$V browser click --role button --name Forecast`. `$V browser eval '__oilrig.weatherMode()'` prints `auto`, and the chat log gains `Verifier changed the weather: back to the forecast.`
- **Offline entry.** Run `$V browser --as off goto '/?offline&q=low&name=Tester'`, `$V browser --as off click --role button --name 'Come aboard'`, `$V browser --as off press Escape`, `$V browser --as off click --role button --name 'Time & weather'` and `$V browser --as off click --role button --name Storm`. `$V browser --as off visible --text 'Only for you while offline'` prints `true`, `$V browser --as off eval '__oilrig.weatherMode()'` prints `storm`, and `$V api GET /world` is unchanged.
- **Proof.** Capture the section before the first change (`$V browser shot time-and-weather/01-forecast`) and once the speed is picked, before going back to the forecast (`$V browser shot time-and-weather/02-fog-1830`), the other person's section at that moment (`$V browser --as b aria --role region --name 'Time & weather' --out time-and-weather/03-second`) and their view of the world once the fog is in (`$V browser --as b shot time-and-weather/04-second-world-in-fog`, after `Back to the world`), and keep the `$V api GET /world` output that shows the fog and the hour (the journal records it). Then `$V browser console --errors` for `a` and `b`.

## Gotchas

- The weather eases in: `weather.kind` in `GET /world` changes only once the new weather has taken over. Assert on `__oilrig.weatherMode()` and the chat line at once, and on `GET /world` after 30 seconds.
- The minute in the chat line can differ by one between two people: each page writes it from its own estimate of the server's clock. A time set to 18:30 read `18:29` in the setter's log and `18:30` in the other person's (seen on 2026-12-07). Assert the hour from `GET /world`, and the chat line up to `set the time to 18:`.
- The slider takes quarter hours from 0 to 24. The clock keeps running, so the time read back is a little later than the time set; with the speed on `6 min` it is minutes later.
- Time, speed and weather are saved: they survive a restart of the server and later recipes inherit them. Put them back (`Forecast`, `2 h`) or start a new run; the time of day itself cannot be put back.
- Many changes in a row are cut down to a handful and the sender is told once. One change per step, as written here.
- Opening the menu frees the pointer; the world keeps running behind it. Choose `Back to the world` before a recipe that walks or looks.
