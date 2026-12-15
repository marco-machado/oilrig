# Embedded inspector example

This private Vite app mounts the reusable inspector with Manta, Rescue VTOL and a locally defined rotating knot. It has no dependency on the game or the full Studio app.

From the repository root, run `pnpm install --frozen-lockfile` and `pnpm --filter @oilrig/studio-example dev`. Open the printed URL, change models, edit parameters, save and reload a preset, then export a GLB.

[main.ts](main.ts) demonstrates registration and teardown. Run `pnpm verify:studio` to build this example and the Studio in a temporary workspace that omits the game sources. See the [architecture guide](../../docs/design-studio/architecture.md) for the model contract and dependency boundaries.
