/** Alerts for messages: the settings of a device, and the push gateway that Synapse reports to. */

import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import { DEFAULT_QUIET, isTimeZone } from './alerts.js';
import { isOnFor, type MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, noStore, refuse } from './http.js';
import type { PushStore } from './push-store.js';
import { isPushEndpoint, type PushFetch, sendEmptyPush, vapidPublicKey } from './web-push.js';

const minute = z.number().int().min(0).max(1439);
const subscribeBody = z.strictObject({
  endpoint: z.string().max(2048).refine(isPushEndpoint),
  quietStart: minute.default(DEFAULT_QUIET.quietStart),
  quietEnd: minute.default(DEFAULT_QUIET.quietEnd),
  timeZone: z.string().max(64).refine(isTimeZone),
});
const roomBody = z.strictObject({
  roomId: z.string().regex(/^![\x21-\x7e]{1,254}$/),
  raised: z.boolean(),
});

/** Only what is used of Synapse's report. Everything else it may hold is dropped unread. */
const notifyBody = z.object({
  notification: z.object({
    room_id: z.string().max(255).optional(),
    devices: z.array(z.object({ pushkey: z.string().max(512) })).max(20),
  }),
});

export interface PushDeps {
  readonly config: MessengerConfig;
  readonly store: PushStore;
  readonly fetch: PushFetch;
  readonly now: () => number;
}

export function registerMessengerPushRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  deps: PushDeps | null,
): void {
  const url = '/v1/messenger/push';
  const push = deps?.config.push ?? null;
  if (deps === null || push === null) {
    const hidden = { onRequest: [noStore, hideRoute] };
    app.get(url, hidden, hideRoute);
    app.post(url, hidden, hideRoute);
    app.delete(url, hidden, hideRoute);
    app.put(`${url}/rooms`, hidden, hideRoute);
    return;
  }
  const { config, store } = deps;
  const options = {
    onRequest: noStore,
    errorHandler: handleMessengerError,
    logLevel: 'error' as const,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' }, isUnrecorded: true },
  };
  const signedIn = async (request: FastifyRequest, reply: FastifyReply) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return null;
    if (isOnFor(config, principal.accountId)) return principal;
    await refuse(reply, 403, 'MESSENGER_NOT_AVAILABLE', 'Messages are not available.');
    return null;
  };

  app.get(url, options, async (request, reply) => {
    const principal = await signedIn(request, reply);
    if (!principal) return reply;
    return {
      vapidPublicKey: vapidPublicKey(push.vapidKey),
      gatewayUrl: push.gatewayUrl,
      raisedRooms: await store.raisedRooms(principal.accountId),
    };
  });

  app.post(url, options, async (request, reply) => {
    const principal = await signedIn(request, reply);
    if (!principal) return reply;
    const body = subscribeBody.safeParse(request.body);
    if (!body.success) return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
    const pushkey = randomBytes(32).toString('base64url');
    await store.save({
      ...body.data,
      pushkey,
      accountId: principal.accountId,
      deviceId: principal.deviceId,
    });
    return { pushkey, gatewayUrl: push.gatewayUrl };
  });

  app.delete(url, options, async (request, reply) => {
    const principal = await signedIn(request, reply);
    if (!principal) return reply;
    await store.remove(principal.accountId, principal.deviceId);
    return { ok: true };
  });

  app.put(`${url}/rooms`, options, async (request, reply) => {
    const principal = await signedIn(request, reply);
    if (!principal) return reply;
    const body = roomBody.safeParse(request.body);
    if (!body.success) return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
    const { roomId, raised } = body.data;
    if (!(await store.setRaised(principal.accountId, roomId, raised))) {
      return refuse(reply, 409, 'MESSENGER_ALERT_LIMIT', 'Too many chats have alerts.');
    }
    return { ok: true };
  });

  // Inside only: the public proxy sends `/_matrix/` to Synapse, never here. Synapse can't sign its
  // report, so the unguessable pushkey is the proof, and all it can cause is one empty push.
  app.post(
    '/_matrix/push/v1/notify',
    { logLevel: 'error', config: { rateLimit: false, isUnrecorded: true } },
    async (request, reply) => {
      const body = notifyBody.safeParse(request.body);
      if (!body.success) return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
      const { room_id: roomId, devices } = body.data.notification;
      const rejected: string[] = [];
      for (const { pushkey } of devices) {
        const target = await store.target(pushkey);
        // `rejected` makes Synapse delete the pusher.
        if (target === null) {
          rejected.push(pushkey);
          continue;
        }
        // A report without a room only moves a badge.
        if (roomId === undefined || !isOnFor(config, target.accountId)) continue;
        const now = deps.now();
        if ((await store.claim(target, roomId, now)) !== 'push') continue;
        const outcome = await sendEmptyPush({
          endpoint: target.endpoint,
          privateKey: push.vapidKey,
          subject: push.subject,
          now,
          fetch: deps.fetch,
        });
        if (outcome === 'gone') {
          await store.forget(target.accountId, pushkey);
          rejected.push(pushkey);
        }
      }
      return { rejected };
    },
  );
}
