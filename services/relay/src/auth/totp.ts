import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { decryptSecret, encryptSecret, unwrapDek } from '../crypto/envelope.js';
import { buildOtpAuthUri, generateRecoveryCodes, generateTotpSecret } from '../crypto/totp.js';
import { newUlid } from '../crypto/ulid.js';
import type { AccountRecord } from '../db/repository.js';
import { notifyOwner } from './owner-notice.js';
import { type AuthContext, hashClientIp } from './sessions.js';
import {
  authenticateSession,
  describeStepUp,
  requireStepUp,
  type StepUpResult,
  type StepUpSession,
  stepUpProofField,
  stillHolds,
} from './step-up.js';
import { STEP_UP_LIMITS, takeBackAttempt, withinLimit } from './step-up-limits.js';
import { hashRecoveryCode, useTotpCode, verifyAccountTotpOrRecovery } from './totp-check.js';

const SETUP_TTL_SECONDS = 15 * 60;

const totpCodeBodySchema = z.object({
  code: z.string().trim().min(6).max(24),
});
const enrollBodySchema = z.object({ stepUpProof: stepUpProofField }).nullish();
const cancelBodySchema = z.object({ setupId: z.string().trim().min(1).max(64) });

const CHANGED = {
  error: {
    code: 'TOTP_CHANGED',
    message: 'Your sign-in methods were changed in the meantime. Start again.',
  },
};

/** An authenticator that is not confirmed yet. It never touches the one that is in use. */
interface PendingSetup {
  readonly setupId: string;
  readonly kind: 'first' | 'replacement';
  /** The check that allowed this setup. It has to hold until the end. */
  readonly stepUp: StepUpResult;
  /** SetupSecrets, encrypted with the key of the account and tied to this session and setup. */
  readonly sealed: string;
}

interface SetupSecrets {
  readonly secret: string;
  readonly recoveryHashes: readonly string[];
  /** The stored secret this one replaces, still encrypted. Null for a first authenticator. */
  readonly replaces: string | null;
}

/** Names the open setup of a session. The setup has its own key, so a late cancel hits only its own. */
const currentKey = (session: StepUpSession): string =>
  `totp_setup:${session.accountId}:${session.familyId}`;
const setupKey = (session: StepUpSession, setupId: string): string =>
  `${currentKey(session)}:${setupId}`;
const sealPurpose = (session: StepUpSession, setupId: string): string =>
  `totp_setup:${session.familyId}:${setupId}`;

export function registerTotpRoutes(app: FastifyInstance, ctx: AuthContext): void {
  const accountKey = (account: AccountRecord): Buffer =>
    unwrapDek(ctx.config.masterKey, account.wrappedDek, account.id);

  const recordAbandoned = async (
    session: StepUpSession,
    ipHash: string | null,
    pending: PendingSetup,
    reason: 'cancelled' | 'restarted' | 'changed',
  ): Promise<void> => {
    await ctx.repo.appendAuditEvent(session.accountId, {
      id: newUlid(),
      deviceId: session.deviceId,
      eventType: 'totp.enrollment_abandoned',
      ipHash,
      metadata: { setupId: pending.setupId, kind: pending.kind, reason },
    });
  };

  /** Drop an open setup of this session. The log then says that it was never completed. */
  const abandonSetup = async (
    session: StepUpSession,
    ipHash: string | null,
    setupId: string,
    reason: 'cancelled' | 'restarted',
  ): Promise<void> => {
    const pending = await ctx.challenges.consumeJson<PendingSetup>(setupKey(session, setupId));
    if (pending) await recordAbandoned(session, ipHash, pending, reason);
  };

  app.post(
    '/v1/auth/totp/enroll',
    // Each setup can take two requests: one that is told to check first, and one with the proof.
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const session = await authenticateSession(ctx, request, reply);
      if (!session) return;
      const parsed = enrollBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Invalid authenticator setup request.' },
        });
      }
      const account = await ctx.repo.getAccount(session.accountId);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }
      const stepUp = await requireStepUp(
        ctx,
        reply,
        session,
        'totp.enroll',
        parsed.data?.stepUpProof,
      );
      if (!stepUp) return;

      const ipHash = hashClientIp(ctx.config, request.ip);
      const previous = await ctx.challenges.consumeJson<string>(currentKey(session));
      if (previous) await abandonSetup(session, ipHash, previous, 'restarted');

      const current = await ctx.repo.getTotpFactor(account.id);
      const replaces = current?.verifiedAt ? current.encryptedSecret.toString('base64') : null;
      const secret = generateTotpSecret();
      const recoveryCodes = generateRecoveryCodes(8);
      const secrets: SetupSecrets = {
        secret,
        recoveryHashes: recoveryCodes.map((c) =>
          hashRecoveryCode(ctx.config.tokenHmacKey, account.id, c),
        ),
        replaces,
      };
      const setupId = newUlid();
      const pending: PendingSetup = {
        setupId,
        kind: replaces ? 'replacement' : 'first',
        stepUp,
        sealed: encryptSecret(
          accountKey(account),
          Buffer.from(JSON.stringify(secrets), 'utf8'),
          account.id,
          sealPurpose(session, setupId),
        ).toString('base64'),
      };
      await ctx.challenges.setJson(setupKey(session, setupId), pending, SETUP_TTL_SECONDS);
      await ctx.challenges.setJson(currentKey(session), setupId, SETUP_TTL_SECONDS);

      // A setup that simply runs out leaves only this event, so it carries its own end.
      await ctx.repo.appendAuditEvent(account.id, {
        id: newUlid(),
        deviceId: session.deviceId,
        eventType: 'totp.enrollment_started',
        ipHash,
        metadata: {
          setupId,
          kind: pending.kind,
          verifiedVia: describeStepUp(stepUp),
          expiresAt: new Date(Date.now() + SETUP_TTL_SECONDS * 1000).toISOString(),
        },
      });

      return reply.code(200).send({
        setupId,
        otpauthUri: buildOtpAuthUri(account.email, secret),
        secret,
        recoveryCodes,
        replacesCurrent: replaces !== null,
        expiresInSeconds: SETUP_TTL_SECONDS,
      });
    },
  );

  app.delete(
    '/v1/auth/totp/enroll',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const session = await authenticateSession(ctx, request, reply);
      if (!session) return;
      const parsed = cancelBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Say which authenticator setup to cancel.' },
        });
      }
      const ipHash = hashClientIp(ctx.config, request.ip);
      await abandonSetup(session, ipHash, parsed.data.setupId, 'cancelled');
      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    '/v1/auth/totp/verify',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const session = await authenticateSession(ctx, request, reply);
      if (!session) return;

      const parsed = totpCodeBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Enter a 6-digit authenticator code.' },
        });
      }
      const notStarted = {
        error: {
          code: 'TOTP_NOT_ENROLLED',
          message: 'Start authenticator setup before verifying a code.',
        },
      };
      const [account, setupId] = await Promise.all([
        ctx.repo.getAccount(session.accountId),
        ctx.challenges.getJson<string>(currentKey(session)),
      ]);
      const pending = setupId
        ? await ctx.challenges.getJson<PendingSetup>(setupKey(session, setupId))
        : null;
      if (!account || !pending) return reply.code(400).send(notStarted);
      if (!(await withinLimit(ctx, reply, session, STEP_UP_LIMITS.confirm))) return;

      const dek = accountKey(account);
      const secrets = JSON.parse(
        decryptSecret(
          dek,
          Buffer.from(pending.sealed, 'base64'),
          account.id,
          sealPurpose(session, pending.setupId),
        ).toString('utf8'),
      ) as SetupSecrets;
      const used = await useTotpCode(ctx, account.id, secrets.secret, parsed.data.code);
      if (used !== 'ok') {
        return reply.code(400).send({
          error:
            used === 'replayed'
              ? {
                  code: 'TOTP_REPLAYED',
                  message: 'That code was already used. Wait for the next 30-second code.',
                }
              : { code: 'TOTP_INVALID', message: 'That authenticator code did not match.' },
        });
      }

      // The setup may have been confirmed, cancelled or restarted while the code was checked.
      const taken = await ctx.challenges.consumeJson<PendingSetup>(
        setupKey(session, pending.setupId),
      );
      if (!taken) return reply.code(400).send(notStarted);

      const holds = await stillHolds(ctx, pending.stepUp);
      const activated =
        holds &&
        (await ctx.repo.activateTotpFactor(account.id, {
          encryptedSecret: encryptSecret(
            dek,
            Buffer.from(secrets.secret, 'utf8'),
            account.id,
            'totp',
          ),
          recoveryHashes: secrets.recoveryHashes,
          replaces: secrets.replaces === null ? null : Buffer.from(secrets.replaces, 'base64'),
        }));
      if (!activated) {
        const ipHash = hashClientIp(ctx.config, request.ip);
        await recordAbandoned(session, ipHash, pending, 'changed');
        return reply.code(409).send(CHANGED);
      }

      const replaced = pending.kind === 'replacement';
      const eventType = replaced ? 'totp.replaced' : 'totp.enabled';
      await ctx.repo.appendAuditEvent(account.id, {
        id: newUlid(),
        deviceId: session.deviceId,
        eventType,
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { setupId: pending.setupId, verifiedVia: describeStepUp(pending.stepUp) },
      });
      notifyOwner(ctx, request.log, account, {
        event: eventType,
        subject: replaced ? 'Your authenticator app was replaced' : 'Authenticator app turned on',
        summary: replaced
          ? 'Your DayFlow account now uses a new authenticator app. The old one and its recovery codes no longer work. If you did not do this, open Account & Devices and revoke any device you do not recognize.'
          : 'An authenticator app now protects your DayFlow account. If you did not do this, open Account & Devices and revoke any device you do not recognize.',
      });

      return reply.code(200).send({ enabled: true });
    },
  );

  app.delete(
    '/v1/auth/totp',
    { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateSession(ctx, request, reply);
      if (!principal) return;

      const parsed = totpCodeBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: 'Provide a current authenticator code or recovery code to disable TOTP.',
          },
        });
      }
      if (!(await withinLimit(ctx, reply, principal, STEP_UP_LIMITS.code))) return;

      const check = await verifyAccountTotpOrRecovery(ctx, principal.accountId, parsed.data.code, {
        allowTotp: true,
        allowRecovery: true,
      });
      if (!check.ok) {
        // Not 401: the web clients would refresh the session and send the same code a second time.
        return reply.code(400).send({
          error: {
            code: `TOTP_${check.reason}`,
            message:
              check.reason === 'REPLAYED'
                ? 'That code was already used. Wait for the next one in your authenticator app.'
                : 'That code did not match.',
          },
        });
      }

      await takeBackAttempt(ctx, principal, STEP_UP_LIMITS.code);
      // Only the authenticator that was checked, not one that has replaced it in the meantime.
      const { encryptedSecret } = check.factor;
      if (!(await ctx.repo.deleteTotpFactor(principal.accountId, encryptedSecret))) {
        return reply.code(409).send(CHANGED);
      }
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'totp.disabled',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { verifiedVia: check.method },
      });
      const account = await ctx.repo.getAccount(principal.accountId);
      if (account) {
        notifyOwner(ctx, request.log, account, {
          event: 'totp.disabled',
          subject: 'Authenticator app turned off',
          summary:
            'Your DayFlow account no longer uses an authenticator app. If you did not do this, open Account & Devices and revoke any device you do not recognize.',
        });
      }

      return reply.code(200).send({ enabled: false });
    },
  );
}
