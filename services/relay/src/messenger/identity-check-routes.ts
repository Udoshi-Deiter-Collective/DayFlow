/**
 * Proving who one is before messages are started again, and the permission that the proof gives
 * (D-03, D-13, D-34). Thin routes over the shared identity check. A session alone gets nothing here.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type AuthContext, hashClientIp } from '../auth/sessions.js';
import {
  authenticateSession,
  openStepUp,
  requireStepUp,
  type StepUpSession,
} from '../auth/step-up.js';
import { STEP_UP_LIMITS, withinLimit } from '../auth/step-up-limits.js';
import { newUlid } from '../crypto/ulid.js';
import type { AccountRecord } from '../db/repository.js';
import { isOnFor, type MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, isPlainId, noStore, refuse } from './http.js';
import {
  choiceFor,
  isWithin,
  limitsFor,
  maskEmail,
  START_AGAIN,
  viewOf,
  WAYS,
  waysAfterLoss,
} from './identity-check.js';
import { MASTER_KEY_PATTERN, type ResetStore } from './reset-store.js';
import { startsAnswer, waitAnswer } from './reset-wait-plan.js';

/** Every route of this file. Hidden while the messenger is off. */
export const IDENTITY_CHECK_ROUTES = [
  ['GET', '/v1/messenger/identity-check'],
  ['POST', '/v1/messenger/identity-check'],
  ['POST', '/v1/messenger/reset-permissions'],
  ['PUT', '/v1/messenger/reset-permissions/:id/key'],
] as const;

const READS = 60;
const WRITES = 10;

// Strict: an unknown way, or a field that does not belong to it, is refused.
const checkBody = z.strictObject({ way: z.enum(WAYS) });
const permissionBody = z.strictObject({
  way: z.enum(WAYS),
  stepUpProof: z.string().min(20).max(128),
});
const keyBody = z.strictObject({ masterKey: z.string().regex(MASTER_KEY_PATTERN) });

const badRequest = (reply: FastifyReply): FastifyReply =>
  refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');

interface Caller {
  readonly session: StepUpSession;
  readonly account: AccountRecord;
}

export function registerMessengerIdentityCheckRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  messenger: { readonly config: MessengerConfig; readonly reset: ResetStore } | null,
): void {
  if (messenger === null) {
    for (const [method, url] of IDENTITY_CHECK_ROUTES) {
      app.route({ method, url, onRequest: [noStore, hideRoute], handler: hideRoute });
    }
    return;
  }
  const { config, reset } = messenger;

  /**
   * No request to these routes is recorded, neither in the log nor in telemetry: path, status and
   * time would show who lost their keys and when. The shared routes between them are recorded like
   * any other; their address says nothing about messages.
   */
  const options = (max: number) => ({
    onRequest: noStore,
    errorHandler: handleMessengerError,
    logLevel: 'error' as const,
    config: { rateLimit: { max, timeWindow: '1 minute' }, isUnrecorded: true },
  });

  /** A sign-in that still exists, on an approved device, of an account that may use messages. */
  const callerOf = async (request: FastifyRequest, reply: FastifyReply): Promise<Caller | null> => {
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
    return { session, account };
  };
  const factsOf = ({ accountId, familyId }: StepUpSession) => reset.readFacts(accountId, familyId);
  /** The one refusal of the shared check, in its words. It never says what was wrong. */
  const refuseProof = async (
    reply: FastifyReply,
    session: StepUpSession,
  ): Promise<FastifyReply> => {
    await requireStepUp(ctx, reply, session, START_AGAIN, undefined, limitsFor({ kind: 'none' }));
    return reply;
  };
  const record = (
    request: FastifyRequest,
    { accountId, deviceId }: StepUpSession,
    outcome: 'passed' | 'failed',
    method: string | null,
  ): Promise<void> =>
    ctx.repo.appendAuditEvent(accountId, {
      id: newUlid(),
      deviceId,
      eventType: `messenger.identity_check_${outcome}`,
      ipHash: hashClientIp(ctx.config, request.ip),
      metadata: { method },
    });

  app.get('/v1/messenger/identity-check', options(READS), async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) return reply;
    const { accountId, deviceId } = caller.session;
    const [facts, waits] = await Promise.all([
      factsOf(caller.session),
      reset.readWaits(accountId, deviceId),
    ]);
    return {
      choice: viewOf(choiceFor(facts)),
      maskedEmail: maskEmail(caller.account.email),
      afterLoss: waysAfterLoss(facts),
      // How many of the 3 starts in 30 days are free. Asking sends no code.
      starts: startsAnswer(waits),
      wait: waitAnswer(waits.wait),
      firstSetupRefused: waits.firstSetupRefused,
    };
  });

  app.post('/v1/messenger/identity-check', options(WRITES), async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) return reply;
    if (!checkBody.safeParse(request.body).success) return badRequest(reply);
    const { session } = caller;

    const limits = limitsFor(choiceFor(await factsOf(session)));
    if (limits.methods.length === 0) {
      // Nothing is opened and no email goes out. The app reads the choice again.
      return refuse(reply, 409, 'WAY_NOT_OPEN', 'This way is not open now.');
    }
    if (!(await withinLimit(ctx, reply, session, STEP_UP_LIMITS.open))) return reply;
    const opened = await openStepUp(ctx, session, START_AGAIN, limits);
    // Empty if the factor went away in this very moment.
    if (!opened || opened.methods.length === 0) {
      return refuse(reply, 409, 'WAY_NOT_OPEN', 'This way is not open now.');
    }
    const { checkId, methods, expiresInSeconds } = opened;
    return { checkId, methods, expiresInSeconds };
  });

  app.post('/v1/messenger/reset-permissions', options(WRITES), async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) return reply;
    const body = permissionBody.safeParse(request.body);
    if (!body.success) return badRequest(reply);
    const { session } = caller;

    // The method is chosen again now. If the way has closed, the limits are empty: the proof is
    // used up all the same, and refused.
    const choice = choiceFor(await factsOf(session));
    const limits = limitsFor(choice);
    const named = choice.kind === 'now' ? choice.method : null;
    const result = await requireStepUp(
      ctx,
      reply,
      session,
      START_AGAIN,
      body.data.stepUpProof,
      limits,
    );
    if (!result) {
      await record(request, session, 'failed', named);
      return reply;
    }
    // Once more after the proof was used: a factor may have changed while it was checked.
    if (!isWithin(result, limitsFor(choiceFor(await factsOf(session))))) {
      await record(request, session, 'failed', named);
      return refuseProof(reply, session);
    }
    const permission = await reset.grantPermission(session.accountId, {
      id: newUlid(),
      deviceId: session.deviceId,
      method: result.method === 'passkey' ? 'passkey' : 'totp',
    });
    if (!permission) {
      await record(request, session, 'failed', named);
      return refuseProof(reply, session);
    }
    await record(request, session, 'passed', named);
    return permission;
  });

  app.put(
    '/v1/messenger/reset-permissions/:id/key',
    options(WRITES * 2),
    async (request, reply) => {
      const caller = await callerOf(request, reply);
      if (!caller) return reply;
      const body = keyBody.safeParse(request.body);
      const { id } = request.params as { readonly id: string };
      if (!body.success || !isPlainId(id)) return badRequest(reply);
      const { session } = caller;

      const permission = await reset.tiePermission(session.accountId, {
        permissionId: id,
        deviceId: session.deviceId,
        masterKey: body.data.masterKey,
      });
      // The same for every cause: unknown, of somebody else, ended, or tied to another key.
      return permission ?? refuseProof(reply, session);
    },
  );
}
