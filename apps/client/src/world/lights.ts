import { createLighting, type Lamp } from '@oilrig/lighting';
import type { Layout, LightKind, PropKind } from '@oilrig/shared';
import { U } from '../state.ts';
import type { MaterialSet } from './materials.ts';
import type { Batches } from './rig.ts';

const LAMPS: Record<LightKind, Lamp['fixture']> = {
  bulkhead: 'bulkhead-lamp',
  flood: 'floodlight',
  helipadEdge: 'helipad-edge-light',
  obstruction: 'obstruction-light',
  downlight: 'downlight',
  deckLamp: 'bollard-lamp',
};
/** Lights whose fixture comes with them. The others light the deck around a prop, from beside it. */
const FITTED = new Set<LightKind>(['downlight', 'bulkhead', 'obstruction']);
/** Props that are fixtures. They stand on the deck. */
const FIXTURES: Partial<Record<PropKind, Lamp['fixture']>> = {
  bollard: 'bollard-lamp',
  helipadLight: 'helipad-edge-light',
  flood: 'floodlight',
};

/** Whether `buildLights` draws a prop. `buildProps` draws the others. */
export const isFixture = (kind: PropKind) => kind in FIXTURES;

const STANDING = new Set(Object.values(FIXTURES));

/**
 * Point lights (clustered) and their emissive fixtures, switched on at dusk. The fixtures set in the
 * building are part of it, the bollards, floods and edge lights are clutter. Without `into` they are all in `group`.
 */
export function buildLights(layout: Layout, materials: MaterialSet, into?: Batches) {
  const { group, update, dispose } = createLighting({
    lamps: layout.lights.filter((l) => l.casts).map((l) => ({ ...l, fixture: LAMPS[l.kind] })),
    fixtures: [
      ...layout.lights.filter((l) => FITTED.has(l.kind)).map((l) => ({ fixture: LAMPS[l.kind], position: l.position })),
      ...layout.props.flatMap(({ kind, position, rotationY }) => {
        const fixture = FIXTURES[kind];
        return fixture ? [{ fixture, position, rotationY }] : [];
      }),
    ],
    finishes: materials,
    into: into && ((fixture) => (STANDING.has(fixture) ? into.clutter : into.building)),
  });
  group.name = 'night-lights';
  return { group, update: (time: number) => update(time, U.nightLights.value), dispose };
}
