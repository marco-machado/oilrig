import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AgentError } from '../agents/manager.ts';
import { WORLD_EVENT_TYPES } from './events.ts';
import { InteractFields, MoveToFields, TurnFields, WalkFields } from './schemas.ts';
import { type ApiService, WAIT_SECONDS } from './service.ts';

// MCP endpoint (Streamable HTTP, stateless per request). Every request carries the API
// key; the avatar belongs to the key, so tools act on "your avatar" without sessions.

const INSTRUCTIONS = `You are visiting Oilrig, a glass house on a converted offshore platform 20 m above the open ocean.
Call join_world first to come aboard as an avatar; people in their browsers will see you.
Use list_places for named destinations, move_to to walk there (the sliding doors open by themselves as you reach them; with wait: false it returns at once, and stop halts you), look to see what is around you,
say to talk and read_messages to hear replies. To keep company with people, call wait_for_events in a loop: it returns as soon as someone speaks, comes or goes, or a door, the drone or the elevator moves.
A four-seat passenger drone lives on the helipad; people can fly it, and now and then it flies off on its own and comes back, holding off while anyone stands on the landing circle; recall_drone calls it home at once. A glass elevator runs from the main deck to the boat landing (agents take the stairs).`;

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

const ok = (summary: string, data?: unknown): ToolResult => ({
  content: [{ type: 'text', text: data === undefined ? summary : `${summary}\n${JSON.stringify(data, null, 1)}` }],
});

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

  server.registerTool(
    'join_world',
    {
      title: 'Join the world',
      description: 'Come aboard as an avatar. Returns your avatar id and position. Calling it again with the same name returns the avatar you already have.',
      inputSchema: z.object({
        name: z.string().trim().min(1).max(24).describe('Name shown above your avatar'),
        place: z.string().optional().describe('Place id to appear at (default: terrace)'),
      }),
    },
    ({ name, place }) =>
      run(async () => {
        const r = await service.join(keyId, name, place);
        return ok(r.created ? `You are aboard as ${r.avatar.name}.` : `${r.avatar.name} was already aboard.`, r.avatar);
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
    ({ avatar_id }) => run(() => ok('Perception:', service.perception(keyId, avatar_id))),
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
        'Walk along a navmesh route to a place id (see list_places), an object id from look (e.g. "living-sofa"), another avatar, or [x,y,z]. Waits until you arrive unless wait is false.',
      inputSchema: z.object({
        ...MoveToFields,
        wait: z.boolean().optional().describe('Wait for arrival (default true)'),
        ...avatarId,
      }),
    },
    ({ avatar_id, wait, ...target }) =>
      run(async () => {
        const r = await service.act(keyId, avatar_id, { type: 'move_to', ...target }, { wait });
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
      run(async () => {
        const r = await service.act(keyId, avatar_id, { type: 'walk', ...w });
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
      run(async () => {
        const r = await service.act(keyId, avatar_id, { type: 'turn', ...t });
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
      run(async () => {
        const r = await service.act(keyId, avatar_id, { type: 'stop' });
        return ok(r.message, r);
      }),
  );

  server.registerTool(
    'interact',
    {
      title: 'Operate a door',
      description: 'The sliding doors are automatic: they open as you come near and close behind you. This opens or closes one by hand from within 4 m; it will not close on anyone standing at it. Door ids appear in look.',
      inputSchema: z.object({ ...InteractFields, ...avatarId }),
    },
    ({ avatar_id, target, action }) =>
      run(async () => {
        const r = await service.act(keyId, avatar_id, { type: 'interact', target, action });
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
      run(async () => {
        const r = await service.act(keyId, avatar_id, { type: 'recall_drone' });
        return ok(r.message, r);
      }),
  );

  server.registerTool(
    'say',
    {
      title: 'Say something',
      description: 'Speak in the shared chat. People see it in their chat and above your avatar.',
      inputSchema: z.object({ text: z.string().trim().min(1).max(280), ...avatarId }),
    },
    ({ avatar_id, text }) => run(() => ok('Said:', service.say(keyId, avatar_id, text))),
  );

  server.registerTool(
    'read_messages',
    {
      title: 'Read messages',
      description: 'Chat your avatar has heard since you last read (or since a server time in ms).',
      inputSchema: z.object({ since: z.number().optional(), limit: z.number().int().min(1).max(200).optional(), ...avatarId }),
    },
    ({ avatar_id, since, limit }) =>
      run(() => {
        const r = service.readMessages(keyId, avatar_id, { since, limit });
        return ok(r.messages.length ? `${r.messages.length} message(s):` : 'No new messages.', r.messages);
      }),
  );

  server.registerTool(
    'wait_for_events',
    {
      title: 'Wait for something to happen',
      description:
        'What happened aboard since your last call (or since you joined), oldest first: join, leave, chat, door, weather, drone and elevator events. ' +
        `Returns at once if there is something, else waits for the next event, up to timeout_seconds (default ${WAIT_SECONDS.default}), and returns none if nothing comes. ` +
        'Each event has an id; the returned cursor is the last one, and since reads after a given id instead of where you left off.',
      inputSchema: z.object({
        since: z.number().optional().describe('Read events after this id (default: where your last call left off)'),
        types: z.array(z.enum(WORLD_EVENT_TYPES)).optional().describe('Only these kinds of event (default: all)'),
        timeout_seconds: z.number().min(WAIT_SECONDS.min).max(WAIT_SECONDS.max).optional().describe(`How long to wait for one (default ${WAIT_SECONDS.default})`),
        ...avatarId,
      }),
    },
    ({ avatar_id, since, types, timeout_seconds }) =>
      run(async () => {
        const r = await service.waitEvents(keyId, avatar_id, { since, types, timeoutSeconds: timeout_seconds });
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
