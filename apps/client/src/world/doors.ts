import type { Group } from 'three/webgpu';
import { type DoorPanel, createSlidingDoors } from '@oilrig/bridge/sliding-door';
import type { DoorDef, Layout, StaticWorld } from '@oilrig/shared';
import { U } from '../state.ts';
import type { MaterialSet } from './materials.ts';

interface DoorView {
  def: DoorDef;
  panel: DoorPanel;
  open: boolean;
}

/**
 * The Bridge's sliding doors in the game: the package draws and moves the panels, the server's
 * and the player's sensors (sim/doors.ts) decide which are open, and each has its collider here.
 */
export class Doors {
  readonly group: Group;
  /** Takes the doors out of the scene. The glass and the steel are the host's. */
  readonly dispose: () => void;
  private readonly views = new Map<string, DoorView>();
  private readonly sw: Pick<StaticWorld, 'setDoorOpen'>;
  /** Called when a door starts to move, with how long until it stops (s): less than a full slide when it turns back part-way. For its sound. */
  onMove: ((def: DoorDef, seconds: number) => void) | null = null;

  constructor(layout: Layout, materials: MaterialSet, sw: Pick<StaticWorld, 'setDoorOpen'>) {
    this.sw = sw;
    const { group, panels, dispose } = createSlidingDoors(layout.doors, { glass: materials.glass, sill: materials.steelGray, nightLights: U.nightLights });
    this.group = group;
    this.dispose = dispose;
    layout.doors.forEach((def, i) => this.views.set(def.id, { def, panel: panels[i], open: false }));
  }

  isOpen(id: string) {
    return this.views.get(id)?.open ?? false;
  }

  setOpen(id: string, open: boolean) {
    const v = this.views.get(id);
    if (!v || v.open === open) return;
    this.onMove?.(v.def, v.panel.remaining(open ? 1 : 0));
    v.open = open;
    this.sw.setDoorOpen(id, open);
  }

  update(dt: number) {
    for (const v of this.views.values()) v.panel.advance(dt, v.open ? 1 : 0);
  }
}
