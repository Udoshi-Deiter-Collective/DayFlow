/** Sign-in to the messenger (ADR-0015). The browser never sees the token the relay signs. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import { isOnFor, type MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, noStore, refuse } from './http.js';
import { matrixUserId } from './identifiers.js';
import type { OpenDirectory } from './open-directory.js';
import type { MessengerService, StartSessionResult } from './service.js';

/**
 * No body asks for a new Matrix device, which ends the previous one. An empty object is refused, so
 * that a client which lost its device ID on the way does not end a session by accident.
 */
const sessionBody = z
  .strictObject({ resumeDeviceId: z.string().regex(/^[0-9a-f]{32}$/) })
  .nullish();

type RefusalKind = Exclude<StartSessionResult['kind'], 'started' | 'unavailable'>;
const REFUSALS: Readonly<Record<RefusalKind, readonly [number, string, string]>> = {
  session_ended: [401, 'MESSENGER_SESSION_ENDED', 'Sign in to DayFlow again to use messages.'],
  replaced: [409, 'MESSENGER_SESSION_REPLACED', 'This session was replaced or ended meanwhile.'],
  resume_mismatch: [409, 'MESSENGER_DEVICE_MISMATCH', 'That messenger session has ended.'],
  deletion_scheduled: [
    403,
    'ACCOUNT_DELETION_SCHEDULED',
    'This account is scheduled for deletion. Cancel the deletion to use messages.',
  ],
  age_band_required: [
    403,
    'MESSENGER_AGE_BAND_REQUIRED',
    'Choose your age group and a name before you use messages.',
  ],
  // The same for every cause.
  not_available: [403, 'MESSENGER_NOT_AVAILABLE', 'Messages are not available for this account.'],
};

const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export function registerMessengerRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  messenger: { readonly config: MessengerConfig; readonly service: MessengerService } | null,
  /** Null: the open directory is off, and there is no list. */
  directory: OpenDirectory | null = null,
): void {
  const options = (max: number) => ({
    onRequest: noStore,
    errorHandler: handleMessengerError,
    config: limit(max),
  });

  app.get('/v1/messenger/status', options(60), async (request, reply) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return reply;
    return { available: messenger !== null && isOnFor(messenger.config, principal.accountId) };
  });

  if (messenger === null) {
    const hidden = { onRequest: [noStore, hideRoute] };
    app.post('/v1/messenger/session', hidden, hideRoute);
    app.delete('/v1/messenger/session', hidden, hideRoute);
    app.get('/v1/messenger/directory', hidden, hideRoute);
    return;
  }
  const { config, service } = messenger;

  app.post('/v1/messenger/session', options(10), async (request, reply) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return reply;
    const body = sessionBody.safeParse(request.body);
    if (!body.success) {
      return refuse(
        reply,
        400,
        'INVALID_REQUEST',
        'Send no body, or the resumeDeviceId to continue.',
      );
    }

    if (!isOnFor(config, principal.accountId)) return refuse(reply, ...REFUSALS.not_available);
    const result = await service.startSession(
      principal.accountId,
      principal.deviceId,
      principal.familyId,
      body.data?.resumeDeviceId ?? null,
    );
    if (result.kind === 'started') {
      const { userId, deviceId, accessToken, refreshToken, expiresAt } = result;
      return {
        homeserverUrl: config.publicUrl,
        userId,
        deviceId,
        accessToken,
        refreshToken,
        expiresAt,
      };
    }
    if (result.kind === 'unavailable') {
      return refuse(
        reply,
        503,
        'MESSENGER_UNAVAILABLE',
        'Messages are not available right now. Please try again shortly.',
        result.retryAfterMs === null
          ? {}
          : { retryAfterSeconds: Math.ceil(result.retryAfterMs / 1000) },
      );
    }
    return refuse(reply, ...REFUSALS[result.kind]);
  });

  if (directory !== null) {
    /** The Matrix ID of everyone, by DayFlow account. Names and presence come from chat. */
    app.get('/v1/messenger/directory', options(60), async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return reply;
      if (!isOnFor(config, principal.accountId)) return refuse(reply, ...REFUSALS.not_available);
      const members = await directory.members();
      return {
        people: members
          .filter(({ accountId }) => isOnFor(config, accountId))
          .map(({ accountId, localpart }) => ({
            id: accountId,
            userId: matrixUserId(localpart, config.serverName),
          })),
      };
    });
  }

  app.delete('/v1/messenger/session', options(20), async (request, reply) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return reply;
    await service.endOwnSession(principal.accountId, principal.deviceId);
    return { ok: true };
  });
}
