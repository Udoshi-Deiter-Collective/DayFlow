/** The names that people in a group see of each other. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import type { MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, noStore, refuse } from './http.js';
import { localpartOf, matrixUserId } from './identifiers.js';
import type { MatrixGroups } from './matrix-client.js';
import type { SafetyStore } from './safety-store.js';

/** In the body, so that the ID of a room reaches no log of addresses. */
const namesBody = z.strictObject({ roomId: z.string() });
/** As Matrix writes one. Anything else gets the answer of a room that does not exist. */
const ROOM_ID = /^![\x21-\x7e]{1,254}$/;

export function registerMessengerNameRoute(
  app: FastifyInstance,
  ctx: AuthContext,
  messenger: {
    readonly config: MessengerConfig;
    readonly safety: Pick<SafetyStore, 'localpartOf' | 'messagingNames'>;
    readonly matrix: MatrixGroups;
  } | null,
): void {
  const url = '/v1/messenger/names';
  if (messenger === null) {
    app.post(url, { onRequest: [noStore, hideRoute] }, hideRoute);
    return;
  }
  const { config, safety, matrix } = messenger;

  const options = {
    onRequest: noStore,
    errorHandler: handleMessengerError,
    // Unrecorded, like the contact routes (D-58).
    logLevel: 'error' as const,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' }, isUnrecorded: true },
  };
  app.post(url, options, async (request, reply) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return reply;
    const body = namesBody.safeParse(request.body);
    if (!body.success) return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
    const { roomId } = body.data;

    const caller = ROOM_ID.test(roomId) ? await safety.localpartOf(principal.accountId) : null;
    const people =
      caller === null
        ? null
        : await matrix.groupPeople(matrixUserId(caller, config.serverName), roomId);
    if (people !== null && !people.ok) {
      return refuse(
        reply,
        503,
        'MESSENGER_UNAVAILABLE',
        'Messages are not available right now. Please try again shortly.',
      );
    }
    // One answer for every reason: another would tell whether a room exists.
    if (people === null || people.value === null) {
      return refuse(reply, 404, 'NOT_FOUND', 'Not found.');
    }

    // Exactly the people Synapse named, never a list from the client.
    const localparts = people.value.flatMap((id) => localpartOf(id, config.serverName) ?? []);
    const names = await safety.messagingNames(localparts);
    return {
      people: names
        .map(({ localpart, displayName }) => ({
          userId: matrixUserId(localpart, config.serverName),
          displayName,
        }))
        .sort((a, b) => (a.userId < b.userId ? -1 : 1)),
    };
  });
}
