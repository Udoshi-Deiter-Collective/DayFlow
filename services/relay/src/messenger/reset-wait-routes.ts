/**
 * The wait of 24 hours before a weaker proof counts (D-40, D-41, D-44): starting it, with the email
 * that announces it, and stopping it. A session alone starts nothing; any approved device, and
 * whoever holds the link of the email, can stop.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type AuthContext, hashClientIp } from '../auth/sessions.js';
import {
  authenticateSession,
  openStepUp,
  requireStepUp,
  type StepUpPurpose,
  type StepUpSession,
} from '../auth/step-up.js';
import { STEP_UP_LIMITS, withinLimit } from '../auth/step-up-limits.js';
import { hmacDigest } from '../crypto/envelope.js';
import { generateOpaqueToken } from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';
import { isOnFor, type MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, isPlainId, noStore, refuse } from './http.js';
import { isWithin } from './identity-check.js';
import type { LostFactor, ResetStore, WaitOverview } from './reset-store.js';
import { startsOf } from './reset-wait.js';
import { announcementEmail } from './reset-wait-email.js';
import {
  isSameStart,
  LOST_LISTS,
  planFor,
  possibleAt,
  proofLimits,
  startsAnswer,
  type WaitStart,
  waitAnswer,
} from './reset-wait-plan.js';

/** Every route of this file. Hidden while the messenger is off. */
export const RESET_WAIT_ROUTES = [
  ['POST', '/v1/messenger/reset-waits/check'],
  ['POST', '/v1/messenger/reset-waits'],
  ['POST', '/v1/messenger/reset-waits/stop'],
  ['PUT', '/v1/messenger/reset-waits/:id/shown'],
  ['DELETE', '/v1/messenger/reset-waits/:id'],
] as const;

/** A purpose of its own: this proof starts a wait and gives no permission. */
export const START_WAIT: StepUpPurpose = 'messenger.start_wait';

/** The page outside the app that holds the one button (UI-SPEC S1). */
export const STOP_PAGE = '/stop-start-again.html';

const WRITES = 10;

const lostField = z
  .array(z.enum(['passkey', 'totp']))
  .max(2)
  .refine((lost) => LOST_LISTS.some((list) => list.join(',') === lost.join(',')));
const checkBody = z.strictObject({ lost: lostField });
const startBody = z.strictObject({ lost: lostField, stepUpProof: z.string().min(20).max(128) });
const stopBody = z.strictObject({ token: z.string().min(1).max(256) });

export const stopTokenHash = (hmacKey: Buffer, token: string): string =>
  hmacDigest(hmacKey, `messenger_wait_stop:${token}`);

const badRequest = (reply: FastifyReply): FastifyReply =>
  refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
const wayNotOpen = (reply: FastifyReply): FastifyReply =>
  refuse(reply, 409, 'WAY_NOT_OPEN', 'This way is not open now.');

/**
 * One of the answers after which "the wait has not begun" may be said (UI-SPEC section 9, row 16).
 * `details` stands beside `error`, where the clients read it.
 */
function notStarted(
  reply: FastifyReply,
  reason: 'email' | 'limit' | 'refused',
  at: number | null = null,
): FastifyReply {
  return reply.code(409).send({
    error: { code: 'WAIT_NOT_STARTED', message: 'The wait has not begun.' },
    details: { reason, possibleAt: at === null ? null : new Date(at).toISOString() },
  });
}

export function registerMessengerResetWaitRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  messenger: { readonly config: MessengerConfig; readonly reset: ResetStore } | null,
): void {
  if (messenger === null) {
    for (const [method, url] of RESET_WAIT_ROUTES) {
      app.route({ method, url, onRequest: [noStore, hideRoute], handler: hideRoute });
    }
    return;
  }
  const { config, reset } = messenger;

  // Unrecorded like the identity check: path and time would show who lost their keys, and when.
  const options = (max: number) => ({
    onRequest: noStore,
    errorHandler: handleMessengerError,
    logLevel: 'error' as const,
    config: { rateLimit: { max, timeWindow: '1 minute' }, isUnrecorded: true },
  });

  /** Starting is for an account that may use messages and is not on its way out. */
  const starterOf = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<StepUpSession | null> => {
    const session = await authenticateSession(ctx, request, reply);
    if (!session) return null;
    const account = await ctx.repo.getAccount(session.accountId);
    if (!account || !isOnFor(config, session.accountId)) {
      refuse(reply, 403, 'MESSENGER_NOT_AVAILABLE', 'Messages are not available for this account.');
      return null;
    }
    if (account.deletionScheduledFor !== null) {
      refuse(
        reply,
        403,
        'ACCOUNT_DELETION_SCHEDULED',
        'This account is scheduled for deletion. Cancel the deletion to use messages.',
      );
      return null;
    }
    return session;
  };
  /** Fresh facts and the wait as it is now, and what a start with this list would be. */
  const look = async (session: StepUpSession, lost: readonly LostFactor[]) => {
    const { accountId, deviceId, familyId } = session;
    const [facts, overview] = await Promise.all([
      reset.readFacts(accountId, familyId),
      reset.readWaits(accountId, deviceId),
    ]);
    return { overview, plan: planFor(facts, lost, overview.wait) };
  };
  const waitNow = async ({ accountId, deviceId }: StepUpSession) =>
    waitAnswer((await reset.readWaits(accountId, deviceId)).wait);
  const freeFrom = ({ now, starts }: WaitOverview, { needs }: WaitStart): number | null =>
    possibleAt(startsOf(now, starts), needs);
  const hasStarts = ({ now, starts }: WaitOverview, { needs }: WaitStart): boolean =>
    startsOf(now, starts).left >= needs;
  /** The one refusal of the shared check, in its words. It never says what was wrong. */
  const refuseProof = async (
    reply: FastifyReply,
    session: StepUpSession,
  ): Promise<FastifyReply> => {
    await requireStepUp(ctx, reply, session, START_WAIT, undefined, proofLimits(null));
    return reply;
  };
  const recordFailed = (
    request: FastifyRequest,
    { accountId, deviceId }: StepUpSession,
    method: string | null,
  ): Promise<void> =>
    ctx.repo.appendAuditEvent(accountId, {
      id: newUlid(),
      deviceId,
      eventType: 'messenger.identity_check_failed',
      ipHash: hashClientIp(ctx.config, request.ip),
      metadata: { method },
    });

  app.post('/v1/messenger/reset-waits/check', options(WRITES), async (request, reply) => {
    const session = await starterOf(request, reply);
    if (!session) return reply;
    const body = checkBody.safeParse(request.body);
    if (!body.success) return badRequest(reply);

    const { overview, plan } = await look(session, body.data.lost);
    if (plan.kind === 'exists') return { wait: waitAnswer(plan.wait) };
    // Nothing is opened and no email goes out. The app reads the choice again.
    if (plan.kind === 'none') return wayNotOpen(reply);
    if (!hasStarts(overview, plan.start)) {
      return notStarted(reply, 'limit', freeFrom(overview, plan.start));
    }
    if (!(await withinLimit(ctx, reply, session, STEP_UP_LIMITS.open))) return reply;
    const opened = await openStepUp(ctx, session, START_WAIT, proofLimits(plan.start));
    // Empty if the factor went away in this very moment.
    if (!opened || opened.methods.length === 0) return wayNotOpen(reply);
    const { checkId, methods, expiresInSeconds } = opened;
    return { checkId, methods, expiresInSeconds };
  });

  app.post('/v1/messenger/reset-waits', options(WRITES), async (request, reply) => {
    const session = await starterOf(request, reply);
    if (!session) return reply;
    const body = startBody.safeParse(request.body);
    if (!body.success) return badRequest(reply);
    const { lost, stepUpProof } = body.data;
    const { accountId, deviceId } = session;

    const before = await look(session, lost);
    // A second start changes nothing and sends nothing. The proof stays unused and runs out.
    if (before.plan.kind === 'exists') return { wait: waitAnswer(before.plan.wait) };
    const wanted = before.plan.kind === 'start' ? before.plan.start : null;
    // Without a way the limits are empty: the proof is used up all the same, and refused.
    const result = await requireStepUp(
      ctx,
      reply,
      session,
      START_WAIT,
      stepUpProof,
      proofLimits(wanted),
    );
    if (!result || wanted === null) {
      await recordFailed(request, session, wanted?.proof ?? null);
      return result ? refuseProof(reply, session) : reply;
    }
    // Once more after the proof was used: a factor may have changed while it was checked.
    const { overview, plan } = await look(session, lost);
    if (plan.kind === 'exists') return { wait: waitAnswer(plan.wait) };
    const isUnchanged = plan.kind === 'start' && isSameStart(plan.start, wanted);
    if (!isUnchanged || !isWithin(result, proofLimits(wanted))) {
      await recordFailed(request, session, wanted.proof);
      return refuseProof(reply, session);
    }
    if (!hasStarts(overview, wanted)) return notStarted(reply, 'limit', freeFrom(overview, wanted));
    const account = await ctx.repo.getAccount(accountId);
    if (!account || account.emailVerifiedAt === null) return notStarted(reply, 'refused');

    const [id, token] = [newUlid(), generateOpaqueToken(32)];
    const created = await reset.createWait(accountId, {
      id,
      deviceId,
      method: wanted.method,
      lost,
      steps: wanted.steps,
      previousId: wanted.previousId,
      tokenHash: stopTokenHash(ctx.config.tokenHmacKey, token),
    });
    if (created === 'exists') return { wait: await waitNow(session) };
    if (created === 'limit') {
      const fresh = await reset.readWaits(accountId, deviceId);
      return notStarted(reply, 'limit', freeFrom(fresh, wanted));
    }
    if (created === 'refused') return notStarted(reply, 'refused');

    // The email goes out inside the request: without it the wait must not begin.
    try {
      await ctx.mailer.sendTimedNotice({
        to: account.email,
        ...announcementEmail({
          kind: wanted.email,
          at: new Date(overview.now).toISOString(),
          confirmedBy: wanted.proof,
          // Behind `#`, so that opening the link sends the token to no server and no log.
          link: `${ctx.config.webOrigin}${STOP_PAGE}#${token}`,
        }),
      });
    } catch {
      // Not taken, or not in time: no wait, and the start does not count. Mail servers repeat the
      // address in their errors, so the error stays out of the log.
      await reset.dropWait(accountId, id);
      app.log.warn({ reason: 'mail_unavailable' }, 'The announcement of a wait could not be sent');
      return notStarted(reply, 'email');
    }
    const begun = await reset.beginWait(accountId, id);
    // `refused`: something changed while the email was sent. `gone`: it took longer than a start may.
    if (begun !== 'begun') return notStarted(reply, 'refused');
    return { wait: await waitNow(session) };
  });

  // Stopping is about the safety of the account, so it also works where messages are not allowed.
  app.delete('/v1/messenger/reset-waits/:id', options(WRITES * 2), async (request, reply) => {
    const session = await authenticateSession(ctx, request, reply);
    if (!session) return reply;
    const { id } = request.params as { readonly id: string };
    if (!isPlainId(id)) return badRequest(reply);
    const { accountId, deviceId } = session;
    const { stopped, used } = await reset.stopWait({ accountId, deviceId, waitId: id });
    const starts = startsAnswer(await reset.readWaits(accountId, deviceId));
    return { result: stopped ? 'stopped' : 'nothing', used, starts };
  });

  app.put('/v1/messenger/reset-waits/:id/shown', options(WRITES * 2), async (request, reply) => {
    const session = await authenticateSession(ctx, request, reply);
    if (!session) return reply;
    const { id } = request.params as { readonly id: string };
    if (!isPlainId(id)) return badRequest(reply);
    const { accountId, deviceId } = session;
    const shown = await reset.markWaitShown(accountId, { waitId: id, deviceId });
    // The same for a wait of somebody else, one that still runs and one that was shown before.
    return { shown };
  });

  /**
   * The link of the email. Nobody is signed in: the token is all there is, and it can only stop.
   * An unknown, old or used token gets the same answer as any other text, and learns nothing.
   */
  app.post('/v1/messenger/reset-waits/stop', options(WRITES), async (request, reply) => {
    const body = stopBody.safeParse(request.body);
    if (!body.success) return badRequest(reply);
    const tokenHash = stopTokenHash(ctx.config.tokenHmacKey, body.data.token);
    const { stopped, used } = await reset.stopWait({ tokenHash });
    return stopped ? { result: 'stopped', used } : { result: 'nothing' };
  });
}
