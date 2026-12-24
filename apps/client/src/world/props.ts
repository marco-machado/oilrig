import { Group } from 'three/webgpu';
import { createDeckEquipment } from '@oilrig/deck-equipment';
import { createLandscaping } from '@oilrig/landscaping';
import type { Layout, PropKind } from '@oilrig/shared';
import { U } from '../state.ts';
import type { MaterialSet } from './materials.ts';
import type { Batches } from './rig.ts';

/**
 * The packages' planting and deck equipment, placed by the layout. The planters and the windsock's
 * mast are part of the building, the ladder and the fenders are clutter. Without `into` it is all in `group`.
 */
export function buildProps(layout: Layout, materials: MaterialSet, grassDensity: number, into?: Batches) {
  const positions = (kind: PropKind) => layout.props.filter((p) => p.kind === kind).map((p) => p.position);
  const landscaping = createLandscaping({
    planters: layout.elements.flatMap((e) => (e.type === 'box' && e.kind === 'planter' ? [e] : [])),
    beds: layout.props.flatMap(({ kind, position, size: [width, , depth] = [1, 0, 1] }, i) => (kind === 'grass' ? [{ position, width, depth, seed: 1000 + i }] : [])),
    density: grassDensity,
    corten: materials.corten,
    weather: U,
    into: into?.building,
  });
  const equipment = createDeckEquipment({
    masts: layout.elements.flatMap((e) => (e.type === 'tube' && e.kind === 'windsock-pole' ? [{ base: e.a, top: e.b, radius: e.radius }] : [])),
    windsocks: positions('windsock'),
    ladders: layout.props.flatMap(({ kind, position, size: [width, height] = [0.6, 3, 0] }) => (kind === 'ladder' ? [{ position, width, height }] : [])),
    fenders: positions('fender'),
    finishes: materials,
    wind: U,
    into: into && ((part) => (part === 'masts' ? into.building : into.clutter)),
  });
  const parts = [landscaping, equipment];
  const group = new Group();
  group.name = 'props';
  for (const part of parts) if (part.group.children.length) group.add(part.group);
  return {
    /** The grass and the windsock, which move. */
    group,
    update: equipment.update,
    dispose() {
      group.removeFromParent();
      for (const part of parts) part.dispose();
    },
  };
}
