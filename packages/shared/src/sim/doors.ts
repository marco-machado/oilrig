import type { DoorDef, Vec3 } from '../layout/types.ts';

// The sliding doors are automatic: a sensor over each doorway opens it for whoever comes near,
// from either side, and lets it close once nobody has been near for a moment. The rule is
// shared: the server decides for everyone aboard, and the browser applies it at once for its
// own player (so the door is already sliding when the server's word arrives) and by itself
// when offline.

export const AUTO_DOOR = {
  /** How far out from the doorway, on either side, the sensor sees (m): at a run, 0.4 s away. */
  approach: 2.5,
  /** How far it sees past each jamb (m). */
  beside: 0.5,
  /** Whoever keeps a door open is seen this much further out, so it does not flap at the zone's edge (m). */
  slack: 0.3,
  /** A door closes once nobody has been in its zone for this long (ms). */
  holdMs: 1500,
} as const;

/** Whether someone standing at `p` (feet) is where a door's sensor sees them. */
export function inDoorSensor(d: DoorDef, p: Vec3, slack = 0): boolean {
  const dx = p[0] - d.center[0];
  const dz = p[2] - d.center[2];
  const across = dx * d.outward[0] + dz * d.outward[1];
  const along = dx * d.outward[1] - dz * d.outward[0];
  const half = Math.max(d.size[0], d.size[2]) / 2;
  const floor = d.center[1] - d.size[1] / 2;
  return Math.abs(across) <= AUTO_DOOR.approach + slack && Math.abs(along) <= half + AUTO_DOOR.beside + slack && p[1] > floor - 0.6 && p[1] < floor + d.size[1];
}

export interface DoorChange {
  id: string;
  open: boolean;
  /** Who it opens for, as an index into the people given; -1 when it closes. */
  by: number;
}

/** The doors' sensors and their timers. It holds no door state: the caller says how each door stands. */
export class AutoDoors {
  private readonly doors: readonly DoorDef[];
  /** When each door last saw someone, or was last asked for (ms). */
  private readonly seen = new Map<string, number>();

  constructor(doors: readonly DoorDef[]) {
    this.doors = doors;
  }

  /** Who a door's sensor sees first among `people` (feet positions): an index, or -1. */
  sees(d: DoorDef, people: ReadonlyArray<Vec3>, slack = 0): number {
    return people.findIndex((p) => inDoorSensor(d, p, slack));
  }

  /** Whether someone at `p` stands where a door that is still shut would open for them. */
  wanted(p: Vec3, isOpen: (id: string) => boolean): boolean {
    return this.doors.some((d) => !isOpen(d.id) && inDoorSensor(d, p));
  }

  /** Counts a door as just used (opened by hand): it stays open as long as after a passer-by. */
  touch(id: string, now: number) {
    this.seen.set(id, now);
  }

  /** The doors that should move now, given where everyone on foot stands. */
  update(now: number, people: ReadonlyArray<Vec3>, isOpen: (id: string) => boolean): DoorChange[] {
    const changes: DoorChange[] = [];
    for (const d of this.doors) {
      const open = isOpen(d.id);
      const who = this.sees(d, people, open ? AUTO_DOOR.slack : 0);
      if (who >= 0) {
        this.seen.set(d.id, now);
        if (!open) changes.push({ id: d.id, open: true, by: who });
      } else if (open && now - (this.seen.get(d.id) ?? -Infinity) >= AUTO_DOOR.holdMs) {
        changes.push({ id: d.id, open: false, by: -1 });
      }
    }
    return changes;
  }
}
