/**
 * The People list: every adult who turned messaging on, by messaging name, and who is online. The
 * answers hold no email address and no account ID, and no refusal says why.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import type { PresenceStore } from '../redis/presence.js';
import { isOnFor, type MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, isPlainId, noStore, refuse } from './http.js';
import { matrixUserId } from './identifiers.js';
import type { SafetyStore } from './safety-store.js';

/** Every route of this file. Hidden while the messenger is off. */
export const PEOPLE_ROUTES = [
  ['GET', '/v1/messenger/people'],
  ['POST', '/v1/messenger/people/listing'],
  ['DELETE', '/v1/messenger/people/listing'],
  ['POST', '/v1/messenger/people/requests'],
  ['POST', '/v1/messenger/presence'],
] as const;

const requestBody = z.strictObject({ personId: z.string() });

const notAvailable = (reply: FastifyReply): FastifyReply =>
  refuse(reply, 403, 'MESSENGER_NOT_AVAILABLE', 'Messages are not available for this account.');

export function registerMessengerPeopleRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  messenger: {
    readonly config: MessengerConfig;
    readonly safety: Pick<
      SafetyStore,
      'peopleAccess' | 'joinPeople' | 'leavePeople' | 'listPeople' | 'requestPerson'
    >;
    readonly presence: PresenceStore;
  } | null,
): void {
  if (messenger === null) {
    for (const [method, url] of PEOPLE_ROUTES) {
      app.route({ method, url, onRequest: [noStore, hideRoute], handler: hideRoute });
    }
    return;
  }
  const { config, safety, presence } = messenger;

  /** Unrecorded, like the contact routes (D-58): who asked whom and who was online stay out of logs. */
  const options = (max: number) => ({
    onRequest: noStore,
    errorHandler: handleMessengerError,
    logLevel: 'error' as const,
    config: { rateLimit: { max, timeWindow: '1 minute' }, isUnrecorded: true },
  });

  /** An approved device of an account that may use messenger. Otherwise the answer is sent. */
  const signedIn = async (request: FastifyRequest, reply: FastifyReply): Promise<string | null> => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return null;
    if (isOnFor(config, principal.accountId)) return principal.accountId;
    notAvailable(reply);
    return null;
  };

  app.get('/v1/messenger/people', options(60), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    const access = await safety.peopleAccess(accountId);
    if (access === 'refused') return notAvailable(reply);
    if (access === 'notice') return { isNoticeNeeded: true, people: [] };

    const listed = (await safety.listPeople(accountId)).filter((person) =>
      isOnFor(config, person.accountId),
    );
    const online = await presence.online(listed.map((person) => person.accountId));
    const people = listed
      .map(({ accountId: other, listingId, displayName, contact }) => ({
        id: listingId,
        displayName,
        isOnline: online.has(other),
        contact: contact && {
          id: contact.id,
          status: contact.status,
          isMineToAnswer: contact.isMineToAnswer,
          userId:
            contact.localpart === null ? null : matrixUserId(contact.localpart, config.serverName),
        },
      }))
      .sort(
        (a, b) =>
          Number(b.isOnline) - Number(a.isOnline) ||
          a.displayName.localeCompare(b.displayName) ||
          (a.id < b.id ? -1 : 1),
      );
    return { isNoticeNeeded: false, people };
  });

  app.post('/v1/messenger/people/listing', options(20), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    if (!(await safety.joinPeople(accountId))) return notAvailable(reply);
    await presence.beat(accountId);
    return { ok: true };
  });

  app.delete('/v1/messenger/people/listing', options(20), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    await safety.leavePeople(accountId);
    await presence.forget(accountId);
    return { ok: true };
  });

  app.post('/v1/messenger/people/requests', options(10), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    const body = requestBody.safeParse(request.body);
    if (!body.success) return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
    const { personId } = body.data;
    const contactId = isPlainId(personId) ? await safety.requestPerson(accountId, personId) : null;
    return contactId === null
      ? refuse(reply, 403, 'MESSENGER_REQUEST_REFUSED', 'This request cannot be sent.')
      : reply.code(201).send({ contactId });
  });

  app.post('/v1/messenger/presence', options(60), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    // Only of people who are listed: of anyone else nothing is kept.
    if ((await safety.peopleAccess(accountId)) !== 'listed') return notAvailable(reply);
    await presence.beat(accountId);
    return { ok: true };
  });
}
