import { z } from '@hono/zod-openapi';
import { DIMS } from '@oilrig/shared';
import { INTERACT_ACTIONS } from './interactables.ts';

// Request/response schemas shared by the REST API (OpenAPI) and the MCP tools.

const num = z.number().finite();
export const Vec3 = z.tuple([num, num, num]).readonly().describe('x (east), y (up), z (south) in metres').openapi({ example: [42, 20, 0] });

export const ErrorBody = z
  .object({ error: z.object({ code: z.string(), message: z.string() }) })
  .openapi('Error');

export const TaskResult = z
  .object({
    task: z.enum(['move_to', 'walk', 'turn']),
    status: z.enum(['arrived', 'nearest', 'blocked', 'unreachable', 'done', 'interrupted', 'timeout']),
    message: z.string(),
    position: Vec3,
    heading: z.number().describe('Compass degrees, 0 = north, 90 = east'),
    travelled: z.number(),
    doorsOpened: z.array(z.string()).describe('Automatic doors that opened for the avatar on the way'),
  })
  .openapi('TaskResult');

export const Unread = z
  .object({
    messages: z.number().int().describe('Chat lines the avatar has not read yet (GET /avatars/{id}/messages), its own not counted'),
    private: z.number().int().describe('How many of them are private lines to it'),
  })
  .openapi('Unread');

export const Body = z
  .discriminatedUnion('kind', [z.object({ kind: z.literal('walking') }), z.object({ kind: z.literal('seated'), seat: z.number().int().min(1).max(DIMS.DRONE.seats.length - 1) })])
  .describe('walking: on foot (riding the elevator too); seated: in the passenger seat of the drone (seat 1; the pilot has seat 0), where move_to, walk and turn are refused until it climbs out')
  .openapi('Body');

export const AvatarStatus = z
  .object({
    id: z.string().describe('The same each time the same key joins under the same name'),
    name: z.string(),
    position: Vec3,
    heading: z.number(),
    task: z.string().nullable().describe('What the avatar is doing now, if anything'),
    lastResult: TaskResult.nullable(),
    joinedAt: z.number(),
    unread: Unread,
    body: Body,
  })
  .openapi('AvatarStatus');

export const Place = z.object({ id: z.string(), name: z.string(), position: Vec3 }).openapi('Place');

export const ChatMessage = z
  .object({
    id: z.string(),
    from: z.string(),
    name: z.string(),
    text: z.string(),
    t: z.number().describe('Server time, ms since epoch'),
    to: z.object({ id: z.string(), name: z.string() }).optional().describe('Who a private line is for'),
    private: z.boolean().describe('Only its sender and `to` see it'),
  })
  .openapi('ChatMessage');

const Time = z.object({ local: z.string(), hour: z.number(), daylight: z.enum(['day', 'twilight', 'night']), sunElevation: z.number() });
const Weather = z.object({
  kind: z.string(),
  windSpeedMs: z.number(),
  windFrom: z.string(),
  windFromDeg: z.number(),
  waveHeightM: z.number(),
  rain: z.number(),
  fog: z.number(),
  cloudCover: z.number(),
});

export const WorldStatus = z
  .object({
    time: Time,
    weather: Weather,
    avatars: z.array(
      z.object({ id: z.string(), name: z.string(), kind: z.enum(['human', 'agent']), position: Vec3, area: z.string().nullable() }),
    ),
    doors: z.record(z.string(), z.enum(['open', 'closed'])),
    drone: z.object({
      phase: z.enum(['away', 'approach', 'hold', 'descend', 'landed', 'depart', 'return', 'piloted']),
      position: Vec3.nullable(),
      nextArrival: z.string().nullable().describe('ISO time of the next scheduled arrival, while away'),
      departs: z.string().nullable().describe('ISO time it leaves on its own, while landed'),
      pilot: z.string().nullable().describe('Name of the person flying it'),
      passengers: z.number(),
    }),
    elevator: z.object({
      at: z.string().nullable().describe('Stop where the car stands, null while it travels'),
      moving: z.boolean(),
      doors: z.enum(['open', 'closed']),
    }),
  })
  .openapi('WorldStatus');

const Seen = z.object({
  id: z.string(),
  kind: z.string(),
  name: z.string(),
  distance: z.number(),
  bearing: z.number().describe('Degrees from straight ahead, positive to the right'),
  direction: z.string(),
  heightDelta: z.number(),
  state: z.string().optional(),
  actions: z.array(z.string()).readonly().optional().describe(`On what interact operates: the actions it takes now (${INTERACT_ACTIONS.join(', ')}), the default first`),
});

export const Perception = z
  .object({
    self: z.object({
      id: z.string(),
      name: z.string(),
      position: Vec3,
      heading: z.number(),
      facing: z.string(),
      zone: z.string().nullable(),
      area: z.object({ id: z.string(), name: z.string(), distance: z.number() }).nullable(),
      surface: z.string().nullable(),
      task: z.string().nullable(),
      body: Body,
    }),
    time: Time,
    weather: Weather,
    visible: z.array(Seen),
    avatars: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        kind: z.enum(['human', 'agent']),
        distance: z.number(),
        bearing: z.number(),
        direction: z.string(),
        visible: z.boolean(),
        moving: z.boolean(),
      }),
    ),
    drone: z
      .object({
        phase: z.string(),
        visible: z.boolean(),
        distance: z.number(),
        bearing: z.number(),
        direction: z.string(),
        pilot: z.string().nullable(),
        passengers: z.number(),
      })
      .nullable(),
    unread: Unread,
  })
  .openapi('Perception');

// ---------- actions ----------

export const MoveToFields = {
  place: z.string().optional().describe('A place id from /places (e.g. "bridge", "helipad"), or an object id such as "lounge-sofa-west"'),
  object: z.string().optional().describe('Walk up to an object seen in perception (furniture, door, landmark, "drone"); "lift-car" walks into the elevator car while it stands open at your level'),
  avatar: z.string().optional().describe('Walk up to another avatar (id or name)'),
  position: Vec3.optional(),
  run: z.boolean().optional(),
  elevator: z
    .boolean()
    .optional()
    .describe(
      'true: a trip between the boat landing and the decks above rides the elevator: walk to the call button, call the car, step in, ride, step out and walk on. Without it, move_to takes the stairs',
    ),
};
export const WalkFields = {
  direction: z.enum(['forward', 'backward', 'left', 'right']).optional().describe('Relative to where the avatar faces; default forward'),
  distance: z.number().min(0.1).max(30).optional().describe('Metres; give this or seconds'),
  seconds: z.number().min(0.1).max(20).optional(),
  run: z.boolean().optional(),
};
export const TurnFields = {
  degrees: z.number().min(-360).max(360).optional().describe('Turn by this much; positive is clockwise (to the right)'),
  heading: z.number().min(0).max(360).optional().describe('Face this compass heading (0 = north, 90 = east)'),
  face: z.string().optional().describe('Face an object, avatar or place by id'),
};
export const InteractFields = {
  target: z.string().describe('A door id ("door-south-1"), "drone", or an elevator button: "lift-call-0" (boat landing), "lift-call-1" (main deck), "lift-car" (inside the car)'),
  action: z
    .enum(INTERACT_ACTIONS)
    .optional()
    .describe('Doors: toggle (default), open, close. Elevator buttons: press. Drone: board on foot, leave when seated. Default: what look lists first'),
};

export const Action = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('move_to'), ...MoveToFields }),
    z.object({ type: z.literal('walk'), ...WalkFields }),
    z.object({ type: z.literal('turn'), ...TurnFields }),
    z.object({ type: z.literal('interact'), ...InteractFields }),
    z.object({ type: z.literal('stop') }),
    z.object({ type: z.literal('recall_drone') }),
  ])
  .openapi('Action');
export type Action = z.infer<typeof Action>;

export const ActionRequest = z
  .object({
    action: Action,
    wait: z.boolean().optional().describe('Wait for the movement to finish, or for the elevator to stand open where a button sent it (default true)'),
    timeoutSeconds: z.number().min(1).max(120).optional().describe('How long to wait (default 90)'),
  })
  .openapi('ActionRequest');

export const ActionResult = z
  .object({
    status: z
      .string()
      .describe(
        'arrived, nearest, blocked, unreachable, done, interrupted, moving (still going); interact: opened, closed, open (a door held open), here (the elevator stands there, doors open), moving (it is on its way), not-coming (another call took the elevator over: press again), boarded, left; recall_drone: coming, already-coming, here',
      ),
    message: z.string(),
    result: TaskResult.nullable(),
    avatar: AvatarStatus,
    eta: z
      .string()
      .nullable()
      .optional()
      .describe('recall_drone: ISO time the drone should touch down on the pad if nobody stands on the landing circle; null when it is there already'),
  })
  .openapi('ActionResult');
