import type { DoorDef } from '@oilrig/shared';
import type { Agent } from '../agents/agent.ts';
import { AgentError } from '../agents/manager.ts';
import { DRONE_NAME } from '../agents/perception.ts';
import type { World } from '../world/world.ts';

// What `interact` operates, one entry per thing, behind both interact and the actions that look
// reports: the targets the game's E key has, plus the doors. Who can reach what is the World's
// to say; an entry only turns an action into the World's call and its answer into words.

export const INTERACT_ACTIONS = ['open', 'close', 'toggle', 'press', 'board', 'leave'] as const;
export type InteractAction = (typeof INTERACT_ACTIONS)[number];

/** What an interaction did: a word for programs, a sentence for language models. */
export interface Outcome {
  status: string;
  message: string;
}

/** Whether to wait for what the interaction set going, and for how long. */
export interface Waiting {
  wait: boolean;
  timeoutMs: number;
}

export interface Interactable {
  id: string;
  kind: 'door' | 'elevator-button' | 'drone';
  name: string;
  /** What interact accepts on it for this agent right now; the first is the default (what E would do). */
  actions(a: Agent, now: number): readonly InteractAction[];
  perform(a: Agent, action: InteractAction, now: number, waiting: Waiting): Outcome | Promise<Outcome>;
}

/** A refusal from the World, as the API reports it: out of reach is the caller's to fix (422), anything else is the state of things (409). */
function refused(r: { code: string; message: string }, hint = '') {
  return new AgentError(r.code, hint ? `${r.message} ${hint}` : r.message, r.code === 'too-far' ? 422 : 409);
}

function door(world: World, d: DoorDef): Interactable {
  return {
    id: d.id,
    kind: 'door',
    name: d.name,
    actions: () => ['toggle', 'open', 'close'],
    perform(a, action) {
      const open = action === 'toggle' ? !world.sw.isDoorOpen(d.id) : action === 'open';
      const r = world.setDoor(a.player, d.id, open);
      // The doors are automatic: one that sees somebody stays open, which is not a failure.
      if (!r.ok && r.code === 'held-open') return { status: 'open', message: `${d.name} is automatic: it stays open while someone is near it, and closes by itself afterwards.` };
      if (!r.ok) {
        const far = Math.hypot(d.center[0] - a.position[0], d.center[2] - a.position[2]);
        throw refused(r, `(${far.toFixed(1)} m away; move_to "${d.id}" first.)`);
      }
      const word = open ? 'opened' : 'closed';
      return { status: word, message: r.changed ? `${d.name} ${word}.` : `${d.name} was already ${open ? 'open' : 'closed'}.` };
    },
  };
}

function drone(world: World): Interactable {
  return {
    id: 'drone',
    kind: 'drone',
    name: DRONE_NAME,
    actions: (a) => (a.body.kind === 'seated' ? ['leave'] : ['board']),
    perform(a, action, now) {
      if (action === 'board') {
        const r = a.board(now);
        if (!r.ok) throw refused(r, r.code === 'too-far' ? '(move_to "drone" first.)' : '');
        const pilot = world.crew.pilot;
        const flying = pilot ? `${world.player(pilot)?.info.name ?? 'Someone'} is flying it.` : 'It does not fly off on its own while you sit in it.';
        return { status: 'boarded', message: `Sat down in seat ${r.seat} of the drone. ${flying} To climb out, interact with "drone" again.` };
      }
      const r = a.leaveDrone(now);
      if (!r.ok) throw refused(r);
      const [x, y, z] = r.position;
      const d = world.dronePose(now).position;
      const where = Math.hypot(x - d[0], z - d[2]) < 8 ? 'beside it' : 'on the terrace: there was no room beside it';
      return { status: 'left', message: `Climbed out of the drone, ${where} (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}).` };
    },
  };
}

/** Everything interact operates, by id. */
export function interactables(world: World): ReadonlyMap<string, Interactable> {
  const all = [...world.layout.doors.map((d) => door(world, d)), drone(world)];
  return new Map(all.map((i) => [i.id, i]));
}
