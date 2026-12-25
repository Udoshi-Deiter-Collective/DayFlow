/**
 * How people agree to be in contact: messaging profile, invites, contacts and blocks. No answer says
 * why something was refused, or anything about another person except the name they chose for this.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import { isOnFor, type MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, isPlainId, noStore, refuse } from './http.js';
import { localpartOf, matrixUserId } from './identifiers.js';
import { inviteTokenHmac, newCode, newLinkToken, readInviteToken } from './invite-tokens.js';
import { AGE_BANDS } from './pair-rules.js';
import type { RoomWorker } from './room-worker.js';
import type { Block, BlockTarget, Contact, SafetyStore } from './safety-store.js';
import type { MessengerService } from './service.js';

/** Every route of this file. Hidden while the messenger is off. */
export const CONTACT_ROUTES = [
  ['GET', '/v1/messenger/profile'],
  ['PUT', '/v1/messenger/profile'],
  ['POST', '/v1/messenger/invites'],
  ['GET', '/v1/messenger/invites'],
  ['DELETE', '/v1/messenger/invites/:id'],
  ['POST', '/v1/messenger/invites/redeem'],
  ['GET', '/v1/messenger/contacts'],
  ['POST', '/v1/messenger/contacts/:id/accept'],
  ['POST', '/v1/messenger/contacts/:id/decline'],
  ['DELETE', '/v1/messenger/contacts/:id'],
  ['GET', '/v1/messenger/blocks'],
  ['POST', '/v1/messenger/blocks'],
  ['DELETE', '/v1/messenger/blocks/:id'],
] as const;

const READS = 60;
const WRITES = 20;
const REDEMPTIONS = 10;

const profileBody = z.union([
  z.strictObject({ ageBand: z.enum(AGE_BANDS), displayName: z.string().default('') }),
  z.strictObject({ ageBand: z.literal('under-13') }),
]);
const inviteBody = z.strictObject({ kind: z.enum(['link', 'code']) });
const redeemBody = z.strictObject({ token: z.string() });
const blockBody = z.union([
  z.strictObject({ contactId: z.string() }),
  z.strictObject({ userId: z.string() }),
]);

const MAX_NAME_LENGTH = 40;
/** Line breaks, control and text-direction characters, and halves of a character. */
const FORBIDDEN_IN_NAMES = /[@\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Bidi_Control}]/u;
/** What leaves no mark on the screen. A name of nothing else would look like no name. */
const INVISIBLE = /[\s\p{M}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** The name as it is stored and shown, or null if it is not allowed. */
export function readMessagingName(raw: string): string | null {
  // First, because it turns look-alikes such as the full-width @ into the plain character.
  const name = raw.normalize('NFKC').trim();
  const isAllowed =
    [...name].length <= MAX_NAME_LENGTH &&
    !FORBIDDEN_IN_NAMES.test(name) &&
    name.replace(INVISIBLE, '') !== '';
  return isAllowed ? name : null;
}

/** Stands for every token that cannot be read. No real token looks like this. */
const UNREADABLE = 'unreadable';

const notFound = (reply: FastifyReply): FastifyReply =>
  refuse(reply, 404, 'NOT_FOUND', 'Not found.');
const badRequest = (reply: FastifyReply): FastifyReply =>
  refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
/** The same for an answer under 13 and for any other band that cannot be set. */
const refuseBand = (reply: FastifyReply): FastifyReply =>
  refuse(reply, 403, 'MESSENGER_AGE_BAND_REFUSED', 'This age group cannot be set for messages.');

export function registerMessengerContactRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  messenger: {
    readonly config: MessengerConfig;
    readonly service: Pick<MessengerService, 'kick'>;
    readonly safety: SafetyStore;
    readonly rooms: Pick<RoomWorker, 'kick'>;
  } | null,
): void {
  if (messenger === null) {
    for (const [method, url] of CONTACT_ROUTES) {
      app.route({ method, url, onRequest: [noStore, hideRoute], handler: hideRoute });
    }
    return;
  }
  const { config, service, safety, rooms } = messenger;

  /**
   * No request to these routes is recorded, neither in the log nor in telemetry. Path, status and time
   * would show who answered under 13 (D-44), and who made contact with or blocked whom (D-58). A
   * missing record of one kind would tell as much, so all of them are missing.
   */
  const options = (max: number) => ({
    onRequest: noStore,
    errorHandler: handleMessengerError,
    logLevel: 'error' as const,
    config: { rateLimit: { max, timeWindow: '1 minute' }, isUnrecorded: true },
  });
  const signedIn = async (request: FastifyRequest, reply: FastifyReply): Promise<string | null> =>
    (await authenticateRequest(ctx, request, reply, { allowPending: false }))?.accountId ?? null;
  const hmacOf = (rawToken: string): string =>
    inviteTokenHmac(ctx.config.tokenHmacKey, readInviteToken(rawToken) ?? UNREADABLE);

  const userIdOf = (localpart: string | null): string | null =>
    localpart === null ? null : matrixUserId(localpart, config.serverName);
  const contactView = ({ localpart, ...contact }: Contact) => ({
    id: contact.id,
    status: contact.status,
    isMineToAnswer: contact.isMineToAnswer,
    displayName: contact.displayName,
    userId: userIdOf(localpart),
    updatedAt: contact.updatedAt,
  });
  const blockView = ({ id, displayName, localpart, createdAt }: Block) => ({
    id,
    displayName,
    userId: userIdOf(localpart),
    createdAt,
  });
  const profileView = async (accountId: string) => {
    const { ageBand, displayName, isReviewPending, isAvailable } = (await safety.getProfile(
      accountId,
    )) ?? { ageBand: null, displayName: null, isReviewPending: false, isAvailable: false };
    return { ageBand, displayName, isReviewPending, isAvailable };
  };

  /** For a change to one row that the caller names. An unknown ID and one of other people look alike. */
  const changing =
    (change: (accountId: string, id: string) => Promise<boolean>) =>
    async (request: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
      const accountId = await signedIn(request, reply);
      if (accountId === null) return reply;
      const { id } = request.params as { readonly id: string };
      const isDone = isPlainId(id) && (await change(accountId, id));
      return isDone ? { ok: true } : notFound(reply);
    };

  /** The change has queued work on Synapse. Start it, without making the caller wait. */
  const thenTidyRooms =
    (change: (accountId: string, id: string) => Promise<boolean>) =>
    async (accountId: string, id: string): Promise<boolean> => {
      const isDone = await change(accountId, id);
      if (isDone) rooms.kick();
      return isDone;
    };

  app.get('/v1/messenger/profile', options(READS), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    return accountId === null ? reply : profileView(accountId);
  });

  app.put('/v1/messenger/profile', options(WRITES), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    const body = profileBody.safeParse(request.body);
    if (!body.success) return badRequest(reply);
    if (body.data.ageBand === 'under-13') {
      if (await safety.requireReview(accountId)) service.kick();
      return refuseBand(reply);
    }
    // After the answer under 13, which must count also for someone who is no longer on the list.
    // Without a profile, no other route of the messenger does anything.
    if (!isOnFor(config, accountId)) return refuseBand(reply);
    const displayName = readMessagingName(body.data.displayName);
    if (displayName === null) {
      return refuse(
        reply,
        400,
        'MESSENGER_NAME_INVALID',
        `Choose a name of 1 to ${MAX_NAME_LENGTH} characters, without @, line breaks or hidden control characters.`,
      );
    }
    const { ageBand } = body.data;
    const result = await safety.setProfile(accountId, { ageBand, displayName });
    if (result === 'refused') return refuseBand(reply);
    if (result === 'review') service.kick();
    return profileView(accountId);
  });

  app.post('/v1/messenger/invites', options(WRITES), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    const body = inviteBody.safeParse(request.body);
    if (!body.success) return badRequest(reply);
    const { kind } = body.data;
    const token = kind === 'link' ? newLinkToken() : newCode();
    const invite = await safety.createInvite(accountId, kind, hmacOf(token));
    if (invite === null) {
      return refuse(
        reply,
        403,
        'MESSENGER_INVITE_UNAVAILABLE',
        'You cannot make an invite right now.',
      );
    }
    // The only time the token is shown.
    return reply.code(201).send({ id: invite.id, kind, token, expiresAt: invite.expiresAt });
  });

  app.get('/v1/messenger/invites', options(READS), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    return accountId === null ? reply : { invites: await safety.listInvites(accountId) };
  });

  app.delete('/v1/messenger/invites/:id', options(WRITES), changing(safety.revokeInvite));

  /** One path and one refusal, whatever is wrong. Every failure counts against the hourly limit. */
  const redeem = async (
    request: FastifyRequest,
    reply: FastifyReply,
    rawToken: string,
  ): Promise<FastifyReply> => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    const contactId = await safety.redeemInvite(accountId, hmacOf(rawToken));
    return contactId === null
      ? refuse(reply, 403, 'MESSENGER_INVITE_REFUSED', 'This invite cannot be used.')
      : reply.code(201).send({ contactId });
  };
  app.post(
    '/v1/messenger/invites/redeem',
    {
      ...options(REDEMPTIONS),
      // A body that Fastify could not read never gets to the handler, but must look the same.
      errorHandler: async (error, request, reply) => {
        const { statusCode = 500 } = error as { statusCode?: number };
        const isUnreadable = statusCode >= 400 && statusCode < 500 && statusCode !== 429;
        if (!isUnreadable) return handleMessengerError(error, request, reply);
        try {
          return await redeem(request, reply, '');
        } catch (cause) {
          return handleMessengerError(cause, request, reply);
        }
      },
    },
    async (request, reply) => {
      const body = redeemBody.safeParse(request.body);
      return redeem(request, reply, body.success ? body.data.token : '');
    },
  );

  app.get('/v1/messenger/contacts', options(READS), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    return { contacts: (await safety.listContacts(accountId)).map(contactView) };
  });

  app.post(
    '/v1/messenger/contacts/:id/accept',
    options(WRITES),
    changing((accountId, id) => safety.answerRequest(accountId, id, true)),
  );
  app.post(
    '/v1/messenger/contacts/:id/decline',
    options(WRITES),
    changing((accountId, id) => safety.answerRequest(accountId, id, false)),
  );
  app.delete(
    '/v1/messenger/contacts/:id',
    options(WRITES),
    changing(thenTidyRooms(safety.removeContact)),
  );

  app.get('/v1/messenger/blocks', options(READS), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    return { blocks: (await safety.listBlocks(accountId)).map(blockView) };
  });

  const readTarget = (body: z.infer<typeof blockBody>): BlockTarget | null => {
    if ('contactId' in body) return isPlainId(body.contactId) ? body : null;
    const localpart = localpartOf(body.userId, config.serverName);
    return localpart === null ? null : { localpart };
  };
  app.post('/v1/messenger/blocks', options(WRITES), async (request, reply) => {
    const accountId = await signedIn(request, reply);
    if (accountId === null) return reply;
    const body = blockBody.safeParse(request.body);
    if (!body.success) return badRequest(reply);
    const target = readTarget(body.data);
    if (target !== null) await safety.block(accountId, target);
    // Both whether or not anyone matched.
    rooms.kick();
    return { ok: true };
  });

  app.delete('/v1/messenger/blocks/:id', options(WRITES), changing(thenTidyRooms(safety.unblock)));
}
