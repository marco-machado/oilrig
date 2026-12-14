# Standalone Design Studio starter

This is a standalone browser project. It imports four local archives and Three.js. No game server, workspace resolver, Oilrig build plugin or game source is required.

If you received the starter ZIP, unpack it and run `npm install` followed by `npm run dev` in this directory with Node 24. Open the local URL printed by Vite. Run `npm run build` to generate deployable files in `dist/`. The optional `modelkit.html` in the ZIP is a prebuilt offline preview. Double-click it to inspect the three models without installing anything.

From the source repository, first run `pnpm pack:models` at the root. Copy the contents of `examples/modelkit/` and the four `output/models/marco.machado-*.tgz` archives into the same fresh directory. Install and run there.

## Try it

1. Open Manta. Change altitude, heading or pitch. Orbit and zoom into the pilot display.
2. Select Rescue VTOL. Open Physical layout, select the hull and adjust the box size. Change length and tilt. Save a preset.
3. Open that JSON file in Oilrig Studio or the independent Studio. The registered model must have the matching definition version.
4. Select Local example. This knot comes entirely from `main.ts`. Use its factory and parameters as a starting point for your own model.

The inspector mounts inside a host element with a defined height. The model factory returns a local Three.js group. The editor owns rendering, controls and the clock. Register trusted modules here. Use the isolated JavaScript preview in Oilrig Studio for single-file external modules.

Read `architecture.md` in the starter ZIP or `docs/design-studio/architecture.md` in the repository for the API, physical conventions and integration workflow.
