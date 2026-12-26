/** Where a browser asks to be let into a call. LiveKit accepts only what this hands out. */

import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import type { Calls } from './calls.js';
import { handleMessengerError, hideRoute, noStore, refuse } from './http.js';

/** As Matrix writes a room ID. */
const roomId = z.string().regex(/^![\x21-\x7e]{1,254}$/);
const joinBody = z.strictObject({ roomId, matrixDeviceId: z.string().regex(/^[0-9a-f]{32}$/) });
const stateBody = z.strictObject({ roomId });

const invalid = (reply: FastifyReply) =>
  refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
const unavailable = (reply: FastifyReply) =>
  refuse(reply, 503, 'CALLS_UNAVAILABLE', 'Calls are not available right now.');
/** One answer for every reason: another would tell of a block or of a room. */
const refused = (reply: FastifyReply) => refuse(reply, 404, 'NOT_FOUND', 'Not found.');

export function registerMessengerCallRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  calls: {
    readonly calls: Calls;
    readonly url: string;
    readonly isOnFor: (accountId: string) => boolean;
  } | null,
): void {
  const options = (max: number) => ({
    onRequest: noStore,
    errorHandler: handleMessengerError,
    // Unrecorded, or the log of requests would show when people call.
    logLevel: 'error' as const,
    config: { rateLimit: { max, timeWindow: '1 minute' }, isUnrecorded: true },
  });

  if (calls === null) {
    const hidden = { onRequest: [noStore, hideRoute] };
    app.get('/v1/messenger/calls', hidden, hideRoute);
    app.post('/v1/messenger/calls/token', hidden, hideRoute);
    app.post('/v1/messenger/calls/state', hidden, hideRoute);
    return;
  }

  app.get('/v1/messenger/calls', options(30), async (request, reply) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return reply;
    return { available: calls.isOnFor(principal.accountId) };
  });

  app.post('/v1/messenger/calls/token', options(30), async (request, reply) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return reply;
    const body = joinBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    const { accountId, deviceId, familyId } = principal;
    // A token without a sign-in behind it could not be taken back.
    if (familyId === null) return refused(reply);
    const caller = { accountId, deviceId, familyId };
    const result = await calls.calls.join(caller, body.data.roomId, body.data.matrixDeviceId);
    switch (result.kind) {
      case 'joined':
        return { url: calls.url, token: result.token, identity: result.identity };
      case 'full':
        return refuse(reply, 409, 'CALL_FULL', 'This call is full.');
      case 'refused':
        return refused(reply);
      default:
        return unavailable(reply);
    }
  });

  // Asked every few seconds while a chat is open.
  app.post('/v1/messenger/calls/state', options(120), async (request, reply) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return reply;
    const body = stateBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    const count = await calls.calls.count(principal.accountId, body.data.roomId);
    if (count === null) return refused(reply);
    return count === 'unavailable' ? unavailable(reply) : { participants: count };
  });
}
