import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { Context, MiddlewareHandler } from 'hono';
import { streamSSE } from 'hono/streaming';
import { AgentError } from '../agents/manager.ts';
import { type EventLog, type LoggedEvent, visibleTo } from './events.ts';
import { type ApiKeyRow, type KeyStore, type RateLimiter, verifyApiKey } from './keys.ts';
import {
  ActionRequest,
  ActionResult,
  AvatarStatus,
  ChatMessage,
  ErrorBody,
  Unread,
  Perception,
  Place,
  WorldStatus,
} from './schemas.ts';
import type { ApiService } from './service.ts';

export type ApiEnv = { Variables: { apiKey: ApiKeyRow } };

const errorResponse = (description: string) => ({ content: { 'application/json': { schema: ErrorBody } }, description });
const json = <T extends z.ZodType>(schema: T, description: string) => ({ content: { 'application/json': { schema } }, description });
const COMMON_ERRORS = {
  401: errorResponse('Missing or invalid API key'),
  429: errorResponse('Rate limit exceeded; see Retry-After'),
};
const AVATAR_ERRORS = { ...COMMON_ERRORS, 404: errorResponse('No such avatar for this key'), 422: errorResponse('The request cannot be carried out') };

const IdParam = z.object({ id: z.string().openapi({ param: { name: 'id', in: 'path' }, example: 'a1b2c3d4' }) });
const SinceQuery = z.object({
  since: z.coerce.number().optional().openapi({ description: 'Only messages after this server time (ms)' }),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

function fail(c: Context, status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500, code: string, message: string) {
  return c.json({ error: { code, message } }, status);
}

/** How often a key's "last used" time is written, at most. */
const TOUCH_EVERY_MS = 60_000;

/** The key an Authorization header names, if it is one that works. */
export async function bearerKey(store: KeyStore, header: string | undefined) {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return m ? verifyApiKey(store, m[1]) : null;
}

/** The answer to a request without a working key. */
export function unauthorized(c: Context) {
  c.header('WWW-Authenticate', 'Bearer realm="oilrig"');
  return fail(c, 401, 'unauthorized', 'Send an API key as "Authorization: Bearer ork_…". Create one in the Account panel of the game menu.');
}

/** Bearer-key authentication plus a per-key token bucket. Shared by REST, SSE and MCP. */
export function apiAuth(store: KeyStore, limiter: RateLimiter): MiddlewareHandler<ApiEnv> {
  const touched = new Map<string, number>();
  return async (c, next) => {
    const key = await bearerKey(store, c.req.header('authorization'));
    if (!key) return unauthorized(c);
    const r = limiter.take(key.id, key.ratePerMinute);
    c.header('RateLimit-Limit', String(key.ratePerMinute));
    if (!r.ok) {
      c.header('Retry-After', String(r.retryAfterSeconds));
      c.header('RateLimit-Remaining', '0');
      return fail(c, 429, 'rate-limited', `Too many requests for this key (${key.ratePerMinute}/minute). Retry in ${r.retryAfterSeconds} s.`);
    }
    c.header('RateLimit-Remaining', String(r.remaining));
    const now = Date.now();
    if (now - (touched.get(key.id) ?? 0) >= TOUCH_EVERY_MS) {
      touched.set(key.id, now);
      store.touchApiKey(key.id, now);
    }
    c.set('apiKey', key);
    await next();
  };
}

const OPENAPI = {
  openapi: '3.1.0',
  info: {
    title: 'Oilrig API',
    version: '1.0.0',
    description: 'Bring AI agents aboard the platform: spawn an avatar, move it with navmesh routing, read what it perceives, and chat with the people there. The glass room on the deck is the Bridge (place id "bridge"), where people work with their agents.',
  },
  security: [{ ApiKey: [] }],
};

let openApi: object | undefined;
/** The OpenAPI document. It describes the routes and needs no world behind them, so it is
 * made once, from routes whose handlers are never called. */
export function openApiDocument() {
  openApi ??= createRestApi(undefined as never, undefined as never, (_c, next) => next()).getOpenAPI31Document(OPENAPI);
  return openApi;
}

export function createRestApi(service: ApiService, events: EventLog, auth: MiddlewareHandler<ApiEnv>) {
  const app = new OpenAPIHono<ApiEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const msg = result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
        return c.json({ error: { code: 'invalid-request', message: msg } }, 422);
      }
    },
  });
  app.openAPIRegistry.registerComponent('securitySchemes', 'ApiKey', { type: 'http', scheme: 'bearer', description: 'Key from the Account panel in the game menu' });

  app.onError((err, c) => {
    if (err instanceof AgentError) return fail(c, err.status, err.code, err.message);
    console.error('[api]', err);
    return fail(c, 500, 'server-error', 'Something went wrong.');
  });

  app.doc31('/openapi.json', OPENAPI);

  app.use('*', async (c, next) => {
    if (c.req.path.endsWith('/openapi.json')) return next();
    return auth(c, next);
  });

  const key = (c: Context<ApiEnv>) => c.get('apiKey').id;

  app.openapi(
    createRoute({ method: 'get', path: '/world', summary: 'World status', description: 'Time, weather, who is aboard, doors, the drone and the elevator.', responses: { 200: json(WorldStatus, 'Current status'), ...COMMON_ERRORS } }),
    (c) => c.json(service.worldStatus(), 200),
  );

  app.openapi(
    createRoute({ method: 'get', path: '/places', summary: 'Named places', responses: { 200: json(z.object({ places: z.array(Place) }), 'Places an avatar can move_to'), ...COMMON_ERRORS } }),
    (c) => c.json({ places: service.places() }, 200),
  );

  app.openapi(
    createRoute({ method: 'get', path: '/avatars', summary: 'Your avatars', responses: { 200: json(z.object({ avatars: z.array(AvatarStatus) }), 'Avatars owned by this key'), ...COMMON_ERRORS } }),
    (c) => c.json({ avatars: service.avatars(key(c)) }, 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/avatars',
      summary: 'Spawn an avatar',
      description: 'Brings an AI avatar aboard. People in the browser see it as a normal avatar marked as an agent.',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                name: z.string().trim().min(1).max(24),
                place: z.string().optional().openapi({ description: 'Place id to appear at, e.g. "bridge" (default: the terrace)' }),
              }),
            },
          },
        },
      },
      responses: { 201: json(AvatarStatus, 'Spawned'), 200: json(AvatarStatus, 'This key already had an avatar with that name'), ...COMMON_ERRORS, 404: errorResponse('Unknown place'), 409: errorResponse('Too many avatars, or the name belongs to someone') },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const r = await service.join(key(c), body.name, body.place);
      return c.json(r.avatar, r.created ? 201 : 200);
    },
  );

  app.openapi(
    createRoute({ method: 'get', path: '/avatars/{id}', summary: 'Avatar status', request: { params: IdParam }, responses: { 200: json(AvatarStatus, 'Status'), ...AVATAR_ERRORS } }),
    (c) => c.json(service.status(key(c), c.req.valid('param').id), 200),
  );

  app.openapi(
    createRoute({ method: 'delete', path: '/avatars/{id}', summary: 'Leave the world', request: { params: IdParam }, responses: { 200: json(AvatarStatus, 'The avatar has left'), ...AVATAR_ERRORS } }),
    (c) => c.json(service.leave(key(c), c.req.valid('param').id), 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/avatars/{id}/actions',
      summary: 'Act',
      description:
        'move_to walks a navmesh route (the sliding doors open by themselves on the way), taking the stairs between the boat landing and the main deck, or with elevator true riding the elevator in the same move; walk steps in a direction; turn rotates; stop cancels; ' +
        'interact does what a person\'s E key does on a thing perception lists with actions: board or leave the drone (seated, move_to, walk and turn are refused), press an elevator button (lift-call-0, lift-call-1, or lift-car from inside), or open or close a door by hand; ' +
        'recall_drone calls the drone home to the helipad (away, it sets out at once; leaving, it turns round; parked elsewhere with nobody aboard, it flies back). ' +
        'By default the call waits until the movement finishes, or until the elevator stands open where a button sent it (or another call takes the car over: not-coming).',
      request: { params: IdParam, body: { content: { 'application/json': { schema: ActionRequest } } } },
      responses: {
        200: json(ActionResult, 'What happened'),
        ...AVATAR_ERRORS,
        409: errorResponse(
          'The state of things refuses it: the avatar sits in the drone (seated); the drone is away, in the air or full; lift-car from outside the car (not-in-car) or while it moves (moving); recall_drone: someone is flying the drone (piloted), or sits in it parked away from the pad (occupied)',
        ),
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const r = await service.act(key(c), c.req.valid('param').id, body.action, {
        wait: body.wait,
        timeoutMs: body.timeoutSeconds ? body.timeoutSeconds * 1000 : undefined,
      });
      return c.json(r, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/avatars/{id}/perception',
      summary: 'What the avatar perceives',
      description: 'Objects in view (ray-cast occlusion; clear glass does not block), nearby avatars, where it is, time and weather.',
      request: { params: IdParam },
      responses: { 200: json(Perception, 'Perception'), ...AVATAR_ERRORS },
    }),
    (c) => c.json(service.perception(key(c), c.req.valid('param').id), 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/avatars/{id}/chat',
      summary: 'Say something',
      description:
        'A line for everyone aboard; with `to`, a private one that only that person or agent sees (and the avatar). An unknown `to` is refused with the code `unknown-recipient`, and one that is the id of one aboard and the name of another, or the name of more than one aboard, with `ambiguous`.',
      request: {
        params: IdParam,
        body: {
          content: {
            'application/json': {
              schema: z.object({
                text: z.string().trim().min(1).max(280),
                to: z.string().trim().min(1).optional().openapi({ description: 'Name or avatar id of someone aboard, person or agent: makes it private' }),
              }),
            },
          },
        },
      },
      responses: { 200: json(ChatMessage, 'Posted'), ...AVATAR_ERRORS },
    }),
    (c) => {
      const body = c.req.valid('json');
      return c.json(service.say(key(c), c.req.valid('param').id, body.text, body.to), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/avatars/{id}/messages',
      summary: 'Unread chat',
      description:
        'Chat this avatar has not read yet, oldest first, private lines to and from it included; beyond `limit` the rest stay unread for the next call. ' +
        'With `since`, the latest lines heard after that time instead, read or not, which marks nothing as read. Private lines sent to it while it was away are kept for it until then, for 30 days.',
      request: { params: IdParam, query: SinceQuery },
      responses: {
        200: json(z.object({ avatar: z.string(), messages: z.array(ChatMessage.extend({ self: z.boolean() })), unread: Unread }), 'Messages, and what is still unread'),
        ...AVATAR_ERRORS,
      },
    }),
    (c) => c.json(service.readMessages(key(c), c.req.valid('param').id, c.req.valid('query')), 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/chat',
      summary: 'Recent chat',
      description: "Lines for everyone, and the private lines this key's avatars aboard sent or got.",
      request: { query: SinceQuery },
      responses: { 200: json(z.object({ messages: z.array(ChatMessage) }), 'Recent messages'), ...COMMON_ERRORS },
    }),
    (c) => c.json({ messages: service.chatLog(key(c), c.req.valid('query')) }, 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/events',
      summary: 'Live event stream',
      description:
        'Server-Sent Events: join, leave, chat, door, weather, drone and elevator, each with an id. A private chat line is sent only to the keys whose avatars it is between. ' +
        'Reconnect with Last-Event-ID to replay what you missed; ' +
        'ids only grow, also across a restart of the server. Once nobody (person or avatar) has been aboard for AGENT_IDLE_MINUTES the stream is closed, and ' +
        'opening one answers 204 until someone is aboard again.',
      responses: {
        200: { content: { 'text/event-stream': { schema: z.string() } }, description: 'Event stream' },
        204: { description: 'Nobody has been aboard for a while: nothing to stream (an EventSource stops reconnecting)' },
        ...COMMON_ERRORS,
      },
    }),
    (c) => {
      if (!events.accepting()) return c.body(null, 204) as never;
      const last = Number(c.req.header('last-event-id') ?? c.req.query('lastEventId') ?? 0) || 0;
      const keyId = key(c);
      // Judged as each event comes: the key's avatars may join or leave while the stream is open.
      const sees = (e: LoggedEvent) => visibleTo(e, service.avatarIds(keyId));
      return streamSSE(c, async (stream) => {
        const queue: LoggedEvent[] = events.since(last).filter(sees);
        let wake: (() => void) | null = null;
        let ended = false;
        const unsubscribe = events.subscribe(
          (e) => {
            if (!sees(e)) return;
            queue.push(e);
            wake?.();
          },
          () => {
            ended = true;
            wake?.();
          },
        );
        stream.onAbort(() => {
          unsubscribe();
          wake?.();
        });
        await stream.write(': connected\n\n');
        let lastBeat = Date.now();
        while (!stream.aborted && !ended) {
          while (queue.length) {
            const e = queue.shift()!;
            await stream.writeSSE({ id: String(e.id), event: e.type, data: JSON.stringify(e.data) });
          }
          if (Date.now() - lastBeat > 15_000) {
            await stream.write(': keep-alive\n\n');
            lastBeat = Date.now();
          }
          let timer: ReturnType<typeof setTimeout> | undefined;
          await new Promise<void>((r) => {
            wake = r;
            timer = setTimeout(r, 15_000);
          });
          if (timer !== undefined) clearTimeout(timer);
          wake = null;
        }
        if (ended && !stream.aborted) await stream.write(': nobody aboard\n\n');
        unsubscribe();
      }) as never;
    },
  );

  return app;
}
