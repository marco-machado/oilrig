import { createBridge } from '@oilrig/bridge';
import { Fittings } from '@oilrig/geometry';
import { disposeGeometry } from '@oilrig/geometry/finishes';
import { createPlatform } from '@oilrig/platform';
import { DIMS, type Layout } from '@oilrig/shared';
import { Mesh } from 'three/webgpu';
import { U } from '../state.ts';
import { buildFurniture } from './furniture.ts';
import { buildLights } from './lights.ts';
import type { MaterialSet } from './materials.ts';
import { buildProps } from './props.ts';

/** What stands still on the rig, collected from every package so that each finish is drawn once. */
export interface Batches {
  /** Seen by the light probes. */
  building: Fittings;
  /** Hidden while the probes bake. */
  clutter: Fittings;
}

const { x0, x1, z0, z1, floor } = DIMS.BRIDGE;

/** Everything on the platform that stays where the layout has it, each part drawn by its package with the game's finishes. */
export function buildRig(layout: Layout, materials: MaterialSet, grassDensity: number) {
  const batches: Batches = { building: new Fittings(), clutter: new Fittings() };
  const platform = createPlatform({ finishes: materials, nightLights: U.nightLights, into: batches.building });
  const bridge = createBridge({ finishes: materials, origin: [(x0 + x1) / 2, floor, (z0 + z1) / 2], into: batches.building });
  const props = buildProps(layout, materials, grassDensity, batches);
  const furniture = buildFurniture(layout, materials, batches.building);
  const lights = buildLights(layout, materials, batches);
  const building = batches.building.build('building');
  const clutter = batches.clutter.build('clutter');
  const parts = [platform, bridge, props, furniture, lights];
  return {
    platform, props, lights, furniture, building, clutter,
    /** All that goes in the scene. A part that was collected whole has nothing left to add. */
    groups: [building, clutter, ...parts.map((part) => part.group)].filter((group) => group.children.length),
    /** The building's panes, which the probe bakes leave out. */
    glass: building.children.filter((o) => o instanceof Mesh && (o.material === materials.glass || o.material === materials.glassThin)),
    /** The finishes stay with the caller. */
    dispose() {
      for (const group of [building, clutter]) disposeGeometry(group);
      for (const part of parts) part.dispose();
    },
  };
}
