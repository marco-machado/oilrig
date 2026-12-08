# Moving about

Aboard, a person walks and runs with the keys, looks around with the mouse, has the pavilion's
sliding doors open as they come near, and can see who else is aboard. The server checks every
pose, so where the person is for everyone else is where the server says.

## Sub-features

- `move-walk` walks with W A S D or the arrows.
- `move-run` runs while Shift is held.
- `move-look` turns the view with the mouse while the pointer is locked.
- `move-door` opens a sliding door for whoever comes within 2.5 m and shuts it 1.5 s after they have gone.
- `move-seen` shows the person's position to the others aboard and to the API.
- `move-aboard-list` lists who is aboard while Tab is held.

## How to get to it (user POV)

- Aboard, with the menu closed: hold W, A, S, D or an arrow key; add Shift to run.
- Move the mouse.
- Hold Tab.
- The same keys work offline (`/?offline`, `Come aboard`), where no server checks the poses.

## Driving it with verify.ts

Preconditions:

- `$V doctor` ends with `worth driving`.
- Aboard as Verifier (session `a`) and aboard as Second (session `b`), just come aboard for the first time in this run: `$V browser eval '__oilrig.player.feet.toArray()'` prints about `[-6, 20.07, 7]` (the terrace), `$V browser eval '__oilrig.controls.yaw'` prints `0` (facing north) and `$V browser eval '__oilrig.controls.locked'` prints `true`.
- `$V api GET /world` shows every door `closed`.

- **Walk.** Hold W for 2.5 s. Run `$V browser hold KeyW 2500`. `$V browser eval '__oilrig.player.feet.toArray()'` prints about `[-6, 20.07, 2.88]`: 4.1 m north, towards the pavilion.
- **The door opens.** Run `$V api GET /world`. `doors.door-south-1` is `open` and the others `closed`; the avatar `Verifier` is at about `[-6, 20.1, 2.9]`.
- **The door shuts.** Walk back and wait. Run `$V browser hold KeyS 2500`, then `$V api GET /world` 2.5 s later. `doors.door-south-1` is `closed`.
- **Look.** Turn a quarter turn to the right. Run `$V browser look 714 0`. `$V browser eval '__oilrig.controls.yaw'` prints about `-1.57` and `$V browser text '.oh-compass-deg'` prints `090°` (it printed `000°` before).
- **Run.** Hold Shift and W for 2 s. Run `$V browser hold ShiftLeft+KeyW 2000`. `$V browser eval '__oilrig.player.feet.toArray()'` prints about `[5.7, 20.07, 6.9]`: more than 11 m east, the way the view now faces.
- **Seen by the other person.** Run `$V browser --as b eval '[...__oilrig.avatars.avatars.values()].map(a => a.root.position.toArray())'`. Its one entry is within 0.2 m of where `a` stands, and `$V api GET /world` gives the same position for `Verifier`.
- **Who is aboard.** Hold Tab. Run `$V browser keydown Tab`, `$V browser text '.oh-aboard'` and `$V browser keyup Tab`. The text reads `ON BOARD · 2` with `Verifier`, `YOU` and `Second`; after the key is up `$V browser visible '.oh-aboard'` prints `false`.
- **Proof.** Capture the view at the start, at the open door and after the run (`$V browser shot moving-about/01-terrace`, `02-door-open`, `03-after-run`), the `$V api GET /world` output at the open door, and the other person's view of the end (`$V browser --as b shot moving-about/04-seen-by-second`). Then `$V browser console --errors` for `a` and `b`.

## Gotchas

- `look` needs the pointer locked. With the menu or the chat open it stops with a message: choose `Back to the world` first.
- The world remembers where a person stood: someone who leaves and comes back, or whose page reloaded, is where they were, not on the terrace. Read the position before asserting a distance.
- Distances depend on how long the key is held, and `hold` is exact to a frame or two. Assert within 0.3 m.
- There is no shortcut to a far place online: the server puts a teleported person back. Walk, or check that part offline, where `__oilrig.player.teleport(…)` is set-up and not proof.
- The doors open for agents too, so an avatar left standing at a doorway keeps that door `open`.
- A restart of the server (an edit under `apps/server/src` or `packages/shared/src`) puts everyone back on the start screen.
- Jumping, the elevator and the drone are not mapped yet (README, "Not mapped yet").
