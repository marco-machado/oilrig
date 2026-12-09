import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AgentError, type Unread } from '../agents/manager.ts';
import { WORLD_EVENT_TYPES } from './events.ts';
import { InteractFields, MoveToFields, TurnFields, WalkFields } from './schemas.ts';
import { type ApiService, WAIT_SECONDS } from './service.ts';

// MCP endpoint (Streamable HTTP, stateless per request). Every request carries the API
// key; the avatar belongs to the key, so tools act on "your avatar" without sessions.

const INSTRUCTIONS = `You are visiting Oilrig, a converted offshore platform 20 m above the open ocean. The glass room on its deck is the Bridge (place id "bridge"): where people work with their AI agents, as on a ship's bridge.
Call join_world first to come aboard as an avatar; people in their browsers will see you.
Use list_places for named destinations, move_to to walk there (the sliding doors open by themselves as you reach them; with wait: false it returns at once, and stop halts you), look to see what is around you,
say to talk and read_messages to hear replies. say with to (a name or avatar id) sends a private message that only that person or agent sees; people can send you one too.
When your avatar has messages it has not read, every tool's answer ends with a line saying so: call read_messages then. Private messages sent to you while you were away wait for you for 30 days, for when you join again under the same name.
To keep company with people, call wait_for_events in a loop: it returns as soon as someone speaks, comes or goes, or a door, the drone or the elevator moves, and at once while a private message to you is unread or as soon as one comes, whatever types you wait for.
A two-seat passenger drone, the Manta, lives on the helipad; people can fly it, and now and then it flies off on its own and comes back, holding off while anyone stands on the landing circle; recall_drone calls it home at once.
interact does what a person's E key does, on the things look lists with actions: board the parked drone as a passenger (it goes where a person flies it, and does not fly off on its own while you sit in it) and leave it once it stands somewhere; open or close a door.
A glass elevator runs from the main deck to the boat landing. move_to takes the stairs between them, or rides the elevator with elevator: true (to the call button, in, down or up, out, in one move). To ride by hand instead, call the car with interact "lift-call-0" or "lift-call-1", move_to "lift-car" to step in, interact "lift-car" to go to the other stop, then move_to a place there to step out.`;

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

const ok = (summary: string, data?: unknown): ToolResult => ({
  content: [{ type: 'text', text: data === undefined ? summary : `${summary}\n${JSON.stringify(data, null, 1)}` }],
});

/** `r` with a line at the end about the chat the avatar has not read, if it has any. */
function withUnread(r: ToolResult, avatar: { name: string; unread: Unread } | null): ToolResult {
  if (!avatar?.unread.messages) return r;
  const u = avatar.unread;
  const kind = u.private === u.messages ? 'private message' : 'message';
  const some = u.private > 0 && u.private < u.messages ? ` (${u.private} private)` : '';
  const line = `${avatar.name} has ${u.messages} unread ${kind}${u.messages === 1 ? '' : 's'}${some}: call read_messages.`;
  return { ...r, content: [...r.content, { type: 'text', text: line }] };
}

async function run(fn: () => Promise<ToolResult> | ToolResult): Promise<ToolResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AgentError) return { content: [{ type: 'text', text: err.message }], isError: true };
    console.error('[mcp]', err);
    return { content: [{ type: 'text', text: 'Something went wrong on the server.' }], isError: true };
  }
}

const avatarId = { avatar_id: z.string().optional().describe('Which of your avatars (default: your most recent one)') };

export function buildMcpServer(service: ApiService, keyId: string) {
  const server = new McpServer({ name: 'oilrig', version: '1.0.0' }, { instructions: INSTRUCTIONS });

  /** Runs a tool that acts on one of the key's avatars (`avatar`: its id, else the key's most
   * recent one, worked out once as the tool starts and handed to it, so that one the key brings
   * aboard meanwhile changes nothing). Its answer, an error too, ends with a line when that avatar
   * has chat it has not read: whatever an agent calls, it hears of a message waiting for it. */
  const forAvatar = async (avatar: string | undefined, fn: (id: string | undefined) => Promise<ToolResult> | ToolResult): Promise<ToolResult> => {
    const id = service.avatarFor(keyId, avatar);
    const r = await run(() => fn(id));
    return withUnread(r, id === undefined ? null : service.unread(keyId, id));
  };

  server.registerTool(
    'join_world',
    {
      title: 'Join the world',
      description:
        'Come aboard as an avatar. Returns your avatar id and position. Calling it again with the same name returns the avatar you already have. A name someone else aboard goes by, or a person\'s display name, is refused: pick another.',
      inputSchema: z.object({
        name: z.string().trim().min(1).max(24).describe('Name shown above your avatar'),
        place: z.string().optional().describe('Place id to appear at, e.g. "bridge" (default: terrace)'),
      }),
    },
    ({ name, place }) =>
      run(async () => {
        const r = await service.join(keyId, name, place);
        return withUnread(ok(r.created ? `You are aboard as ${r.avatar.name}.` : `${r.avatar.name} was already aboard.`, r.avatar), r.avatar);
      }),
  );

  server.registerTool(
    'leave_world',
    { title: 'Leave the world', description: 'Your avatar leaves the platform.', inputSchema: z.object({ ...avatarId }) },
    ({ avatar_id }) => run(() => ok(`${service.leave(keyId, avatar_id).name} has left.`)),
  );

  server.registerTool(
    'look',
    {
      title: 'Look around',
      description:
        'What your avatar perceives: objects in view with distance and bearing (degrees, positive = right), nearby avatars, where you are, time, weather and the drone.',
      inputSchema: z.object({ ...avatarId }),
      annotations: { readOnlyHint: true },
    },
    ({ avatar_id }) => forAvatar(avatar_id, (id) => ok('Perception:', service.perception(keyId, id))),
  );

  server.registerTool(
    'list_places',
    { title: 'List places', description: 'Named places you can move_to.', inputSchema: z.object({}), annotations: { readOnlyHint: true } },
    () => run(() => ok('Places:', service.places())),
  );

  server.registerTool(
    'move_to',
    {
      title: 'Walk somewhere',
      description:
        'Walk along a navmesh route to a place id (see list_places), an object id from look (e.g. "lounge-sofa-west", "drone"), another avatar, or [x,y,z]. Waits until you arrive unless wait is false. ' +
        'Routes between the main deck and the boat landing take the stairs; with elevator: true they ride the elevator instead: it walks to the call button, calls the car, steps in, rides and walks on from the other stop, all in this one move (stop ends it where you stand, in the car too; move_to with elevator from there goes on). ' +
        'Object "lift-car" walks into the car while it stands open at your level. ' +
        'A new move_to stops the walk under way, also when it ends at once as blocked or unreachable.',
      inputSchema: z.object({
        ...MoveToFields,
        wait: z.boolean().optional().describe('Wait for arrival (default true)'),
        ...avatarId,
      }),
    },
    ({ avatar_id, wait, ...target }) =>
      forAvatar(avatar_id, async (id) => {
        const r = await service.act(keyId, id, { type: 'move_to', ...target }, { wait });
        return { ...ok(r.message, r), isError: r.status === 'unreachable' || r.status === 'blocked' ? true : undefined };
      }),
  );

  server.registerTool(
    'walk',
    {
      title: 'Walk a short distance',
      description: 'Step forward, backward, left or right (relative to where you face) for a distance in metres or a number of seconds.',
      inputSchema: z.object({ ...WalkFields, ...avatarId }),
    },
    ({ avatar_id, ...w }) =>
      forAvatar(avatar_id, async (id) => {
        const r = await service.act(keyId, id, { type: 'walk', ...w });
        return ok(r.message, r);
      }),
  );

  server.registerTool(
    'turn',
    {
      title: 'Turn',
      description: 'Turn by degrees (positive = right), to a compass heading, or to face an object, avatar or place id.',
      inputSchema: z.object({ ...TurnFields, ...avatarId }),
    },
    ({ avatar_id, ...t }) =>
      forAvatar(avatar_id, async (id) => {
        const r = await service.act(keyId, id, { type: 'turn', ...t });
        return ok(r.message, r);
      }),
  );

  server.registerTool(
    'stop',
    {
      title: 'Stop',
      description: 'Stops whatever your avatar is doing (a move_to started with wait: false, a walk, a turn) and stands still where it is.',
      inputSchema: z.object({ ...avatarId }),
    },
    ({ avatar_id }) =>
      forAvatar(avatar_id, async (id) => {
        const r = await service.act(keyId, id, { type: 'stop' });
        return ok(r.message, r);
      }),
  );

  server.registerTool(
    'interact',
    {
      title: 'Use something',
      description:
        'Does what a person\'s E key does, on a thing look lists with actions (without action, the first of them). ' +
        'drone: board takes the passenger seat when it stands within 6 m (move_to "drone" first); leave climbs out beside it once it stands somewhere. While seated, you face the way the drone does, look and get_world_status work, move_to, walk and turn are refused, and the drone does not fly off on its own. ' +
        'Elevator (press): "lift-call-0" (boat landing) or "lift-call-1" (main deck) calls the car, from within reach of that button; "lift-car" sends the car you stand in to the other stop. ' +
        'It answers once the car stands open there (status here), with not-coming as soon as another call takes the car over (press again then), or with moving after the wait or at once with wait false; inside, you ride with the floor, then move_to a place on that level to step out. ' +
        'Doors (toggle, open, close): the sliding doors are automatic, opening as you come near and closing behind you; this hurries one from within 4 m, and never closes it on anyone.',
      inputSchema: z.object({
        ...InteractFields,
        wait: z.boolean().optional().describe('Elevator buttons: wait until the car stands open where it was sent (default true)'),
        ...avatarId,
      }),
    },
    ({ avatar_id, target, action, wait }) =>
      forAvatar(avatar_id, async (id) => {
        const r = await service.act(keyId, id, { type: 'interact', target, action }, { wait });
        return ok(r.message, r);
      }),
  );

  server.registerTool(
    'recall_drone',
    {
      title: 'Call the drone home',
      description:
        'Calls the passenger drone back to the helipad. Away, it sets out at once; leaving, it turns round; parked elsewhere with nobody aboard, it flies back. ' +
        'Not while someone flies it or sits in it away from the pad. Says whether it is coming, already-coming or here, and eta, when it should land.',
      inputSchema: z.object({ ...avatarId }),
    },
    ({ avatar_id }) =>
      forAvatar(avatar_id, async (id) => {
        const r = await service.act(keyId, id, { type: 'recall_drone' });
        return ok(r.message, r);
      }),
  );

  server.registerTool(
    'say',
    {
      title: 'Say something',
      description:
        'Speak in the shared chat: people see it in their chat and above your avatar. With to, it is a private message that only that person or agent sees (and you). ' +
        'A to that is the id of one aboard and the name of another, or the name of more than one aboard, is refused as ambiguous, with how to name each.',
      inputSchema: z.object({
        text: z.string().trim().min(1).max(280),
        to: z.string().trim().min(1).optional().describe('Name or avatar id of someone aboard, person or agent, to say it to privately'),
        ...avatarId,
      }),
    },
    ({ avatar_id, text, to }) => forAvatar(avatar_id, (id) => ok(to === undefined ? 'Said:' : 'Said privately:', service.say(keyId, id, text, to))),
  );

  server.registerTool(
    'read_messages',
    {
      title: 'Read messages',
      description:
        'Chat your avatar has not read yet, oldest first, private messages to and from it included (private: true); beyond limit the rest stay unread for the next call. ' +
        'With since (a server time in ms), the latest lines heard after it instead, read or not, which marks nothing as read.',
      inputSchema: z.object({ since: z.number().optional(), limit: z.number().int().min(1).max(200).optional(), ...avatarId }),
    },
    ({ avatar_id, since, limit }) =>
      forAvatar(avatar_id, (id) => {
        const r = service.readMessages(keyId, id, { since, limit });
        return ok(r.messages.length ? `${r.messages.length} message(s):` : 'No new messages.', r.messages);
      }),
  );

  server.registerTool(
    'wait_for_events',
    {
      title: 'Wait for something to happen',
      description:
        'What happened aboard since your last call (or since you joined), oldest first: join, leave, chat, door, weather, drone and elevator events. ' +
        'A chat event of a private message appears only to the two it is between. ' +
        `Returns at once if there is something, else waits for the next event, up to timeout_seconds (default ${WAIT_SECONDS.default}), and returns none if nothing comes; ` +
        'it also returns at once while a private message to you is unread (unread counts what read_messages has not handed over), and as soon as one comes, even when types leaves out chat (then with no events). ' +
        'Each event has an id; the returned cursor is the last one, and since reads after a given id instead of where you left off. ' +
        'A call whose HTTP request is dropped before it answers moves nothing: the next call returns what came meanwhile.',
      inputSchema: z.object({
        since: z.number().optional().describe('Read events after this id (default: where your last call left off)'),
        types: z.array(z.enum(WORLD_EVENT_TYPES)).optional().describe('Only these kinds of event (default: all)'),
        timeout_seconds: z.number().min(WAIT_SECONDS.min).max(WAIT_SECONDS.max).optional().describe(`How long to wait for one (default ${WAIT_SECONDS.default})`),
        ...avatarId,
      }),
    },
    ({ avatar_id, since, types, timeout_seconds }, ctx) =>
      forAvatar(avatar_id, async (id) => {
        const r = await service.waitEvents(keyId, id, { since, types, timeoutSeconds: timeout_seconds, signal: ctx.mcpReq.signal });
        return ok(r.events.length ? `${r.events.length} event(s):` : 'Nothing happened.', r);
      }),
  );

  server.registerTool(
    'get_world_status',
    {
      title: 'World status',
      description: 'Local time, weather, who is aboard, doors, the drone and the elevator.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () => run(() => ok('World status:', service.worldStatus())),
  );

  return server;
}

/** Fetch handler for /mcp. The caller has already authenticated the key. */
export function createMcpEndpoint(service: ApiService) {
  const handler = createMcpHandler(
    (ctx) => {
      const keyId = ctx.authInfo?.clientId;
      if (!keyId) throw new Error('unauthenticated MCP request');
      return buildMcpServer(service, keyId);
    },
    { onerror: (e) => console.error('[mcp]', e.message) },
  );
  return {
    fetch(req: Request, keyId: string, token: string) {
      return handler.fetch(req, { authInfo: { token, clientId: keyId, scopes: [] } });
    },
    close: () => handler.close?.(),
  };
}
