import { DIMS, type DoorDef, type ElevatorController, type ElevatorState, doorsOpenAt, elevatorPanels, elevatorPose, travelMs } from '@oilrig/shared';
import type { Agent } from '../agents/agent.ts';
import { AgentError } from '../agents/manager.ts';
import { DRONE_NAME, LIFT_CAR_NAME, liftCallName } from '../agents/perception.ts';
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
        return { status: 'boarded', message: `Sat down in the passenger seat of the drone. ${flying} To climb out, interact with "drone" again.` };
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

const { stopNames, dwellMs, doorMs } = DIMS.ELEVATOR;
const stopName = (stop: number) => stopNames[stop].toLowerCase();
/** How often a wait for the car looks again once nothing about it is due: someone in the doorway
 * holds it past its dwell, and a press where it stands drops the call waiting unannounced. */
const LOOK_AGAIN_MS = 1000;

/** Whether the car stands at `stop` with its doors fully open. */
function standsOpen(s: ElevatorState, stop: number, now: number) {
  const p = elevatorPose(s, now);
  return p.stop === stop && p.phase === 'open';
}

/** When the car should stand open at `stop`: at the end of this trip, or after the dwell at its end and one more. */
function openingAt(s: ElevatorState, stop: number, now: number) {
  if (s.to === stop) return doorsOpenAt(s);
  return Math.max(now, doorsOpenAt(s) + dwellMs) + 2 * doorMs + travelMs(s.to, stop);
}

/**
 * Whether the car is still coming to `stop`: going or standing there, or with the call for it
 * waiting. The controller keeps one call at a time, so another one can drop it: a call at a stop
 * whose doors are closing reopens them there, and one for the stop where the car stands, or
 * made while it travels, takes the place of the call waiting.
 */
function comingTo(e: ElevatorController, stop: number) {
  return e.state.to === stop || e.pending === stop;
}

/**
 * Whether the car stands open at `stop` by the deadline: `open` once it does, `dropped` as soon
 * as it is no longer coming there, `late` at the deadline or when the agent leaves. It looks
 * again whenever the car's state changes (a trip starts, the doors reopen), when the doors
 * should open, when the car should set off after its dwell, and every second after that while
 * it stands there: a call dropped at a standing car changes nothing that is announced.
 */
function standsOpenBy(world: World, a: Agent, stop: number, deadline: number): Promise<'open' | 'dropped' | 'late'> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (r: 'open' | 'dropped' | 'late') => {
      clearTimeout(timer);
      world.off('elevator', check);
      a.gone.removeEventListener('abort', gone);
      resolve(r);
    };
    const gone = () => end('late');
    function check() {
      const now = Date.now();
      if (standsOpen(world.elevator.state, stop, now)) return end('open');
      if (!comingTo(world.elevator, stop)) return end('dropped');
      if (now >= deadline) return end('late');
      clearTimeout(timer);
      const at = doorsOpenAt(world.elevator.state);
      const next = [at, at + dwellMs].find((t) => t > now) ?? now + LOOK_AGAIN_MS;
      timer = setTimeout(check, Math.min(next, deadline) - now + 1);
    }
    world.on('elevator', check);
    a.gone.addEventListener('abort', gone);
    if (a.gone.aborted) return end('late');
    check();
  });
}

/** A call button (0: the boat landing, 1: the main deck), or the button inside the car. */
function liftButton(world: World, button: 0 | 1 | 'car'): Interactable {
  const id = button === 'car' ? 'lift-car' : `lift-call-${button}`;
  const hint: Record<string, string> = {
    'too-far': `(move_to "${id}" first.)`,
    'not-in-car': '(Step in first: move_to "lift-car" while the elevator stands open at your level.)',
    moving: '(Press it once the car stands at a stop.)',
  };
  return {
    id,
    kind: 'elevator-button',
    name: button === 'car' ? LIFT_CAR_NAME : liftCallName(button),
    actions: () => ['press'],
    async perform(a, _action, now, { wait, timeoutMs }) {
      const r = world.pressElevator(a.player, button, now);
      if (!r.ok) throw refused(r, hint[r.code]);
      const at = stopName(r.stop);
      const here =
        button === 'car'
          ? `The elevator is at the ${at}, doors open: move_to a place on that level to step out.`
          : `The elevator is here at the ${at}, doors open: move_to "lift-car" to step in.`;
      if (standsOpen(world.elevator.state, r.stop, now)) return { status: 'here', message: here };
      if (!wait) {
        const s = Math.max(1, Math.round((openingAt(world.elevator.state, r.stop, now) - now) / 1000));
        return { status: 'moving', message: `The elevator is on its way to the ${at}: its doors should open there in about ${s} s.` };
      }
      const came = await standsOpenBy(world, a, r.stop, now + timeoutMs);
      if (came === 'open') return { status: 'here', message: here };
      if (came === 'dropped') {
        return { status: 'not-coming', message: `Another call took the elevator over: it is no longer coming to the ${at}. Press the button again (interact "${id}") if you still want it there.` };
      }
      return { status: 'moving', message: `The elevator is still on its way to the ${at} after ${Math.round(timeoutMs / 1000)} s.` };
    },
  };
}

/** Everything interact operates, by id. */
export function interactables(world: World): ReadonlyMap<string, Interactable> {
  const lift = [...elevatorPanels().map((b) => liftButton(world, b.stop as 0 | 1)), liftButton(world, 'car')];
  const all = [...world.layout.doors.map((d) => door(world, d)), drone(world), ...lift];
  return new Map(all.map((i) => [i.id, i]));
}
