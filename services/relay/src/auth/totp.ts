import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { decryptSecret, encryptSecret, unwrapDek } from '../crypto/envelope.js';
import { buildOtpAuthUri, generateRecoveryCodes, generateTotpSecret } from '../crypto/totp.js';
import { newUlid } from '../crypto/ulid.js';
import type { AccountRecord } from '../db/repository.js';
import { notifyOwner } from './owner-notice.js';
import { type AuthContext, authenticateRequest, hashClientIp } from './sessions.js';
import {
  authenticateSession,
  describeStepUp,
  requireStepUp,
  type StepUpSession,
  stepUpProofField,
  withinAccountLimit,
  withinCodeGuessLimit,
} from './step-up.js';
import { hashRecoveryCode, useTotpCode, verifyAccountTotpOrRecovery } from './totp-check.js';

const SETUP_TTL_SECONDS = 15 * 60;

const totpCodeBodySchema = z.object({
  code: z.string().trim().min(6).max(24),
});
const enrollBodySchema = z.object({ stepUpProof: stepUpProofField }).nullish();

/** An authenticator that is not confirmed yet. It never touches the one that is in use. */
interface PendingSetup {
  readonly setupId: string;
  readonly kind: 'first' | 'replacement';
  readonly verifiedVia: string;
  /** SetupSecrets, encrypted with the key of the account and tied to this session and setup. */
  readonly sealed: string;
}

interface SetupSecrets {
  readonly secret: string;
  readonly recoveryHashes: readonly string[];
  /** The stored secret this one replaces, still encrypted. Null for a first authenticator. */
  readonly replaces: string | null;
}

const setupKey = (session: StepUpSession): string =>
  `totp_setup:${session.accountId}:${session.familyId}`;
const sealPurpose = (session: StepUpSession, setupId: string): string =>
  `totp_setup:${session.familyId}:${setupId}`;

export function registerTotpRoutes(app: FastifyInstance, ctx: AuthContext): void {
  const accountKey = (account: AccountRecord): Buffer =>
    unwrapDek(ctx.config.masterKey, account.wrappedDek, account.id);

  /** Drop an open setup of this session. The log then says that it was never completed. */
  const abandonSetup = async (
    session: StepUpSession,
    ipHash: string | null,
    reason: 'cancelled' | 'restarted',
  ): Promise<void> => {
    const pending = await ctx.challenges.consumeJson<PendingSetup>(setupKey(session));
    if (!pending) return;
    await ctx.repo.appendAuditEvent(session.accountId, {
      id: newUlid(),
      deviceId: session.deviceId,
      eventType: 'totp.enrollment_abandoned',
      ipHash,
      metadata: { setupId: pending.setupId, kind: pending.kind, reason },
    });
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
      await abandonSetup(session, ipHash, 'restarted');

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
        verifiedVia: describeStepUp(stepUp),
        sealed: encryptSecret(
          accountKey(account),
          Buffer.from(JSON.stringify(secrets), 'utf8'),
          account.id,
          sealPurpose(session, setupId),
        ).toString('base64'),
      };
      await ctx.challenges.setJson(setupKey(session), pending, SETUP_TTL_SECONDS);

      // A setup that simply runs out leaves only this event, so it carries its own end.
      await ctx.repo.appendAuditEvent(account.id, {
        id: newUlid(),
        deviceId: session.deviceId,
        eventType: 'totp.enrollment_started',
        ipHash,
        metadata: {
          setupId,
          kind: pending.kind,
          verifiedVia: pending.verifiedVia,
          expiresAt: new Date(Date.now() + SETUP_TTL_SECONDS * 1000).toISOString(),
        },
      });

      return reply.code(200).send({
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
      await abandonSetup(session, hashClientIp(ctx.config, request.ip), 'cancelled');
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
      const [account, pending] = await Promise.all([
        ctx.repo.getAccount(session.accountId),
        ctx.challenges.getJson<PendingSetup>(setupKey(session)),
      ]);
      if (!account || !pending) return reply.code(400).send(notStarted);
      const allowed = await withinAccountLimit(ctx, reply, account.id, {
        name: 'totp_confirm',
        max: 10,
        windowSeconds: 15 * 60,
      });
      if (!allowed) return;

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
      const taken = await ctx.challenges.consumeJson<PendingSetup>(setupKey(session));
      if (taken?.setupId !== pending.setupId) return reply.code(400).send(notStarted);

      const activated = await ctx.repo.activateTotpFactor(account.id, {
        encryptedSecret: encryptSecret(
          dek,
          Buffer.from(secrets.secret, 'utf8'),
          account.id,
          'totp',
        ),
        recoveryHashes: secrets.recoveryHashes,
        replaces: secrets.replaces === null ? null : Buffer.from(secrets.replaces, 'base64'),
      });
      if (!activated) {
        return reply.code(409).send({
          error: {
            code: 'TOTP_CHANGED',
            message: 'Your authenticator was changed in another window. Start the setup again.',
          },
        });
      }

      const replaced = pending.kind === 'replacement';
      const eventType = replaced ? 'totp.replaced' : 'totp.enabled';
      await ctx.repo.appendAuditEvent(account.id, {
        id: newUlid(),
        deviceId: session.deviceId,
        eventType,
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { setupId: pending.setupId, verifiedVia: pending.verifiedVia },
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
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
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
      if (!(await withinCodeGuessLimit(ctx, reply, principal.accountId))) return;

      const check = await verifyAccountTotpOrRecovery(ctx, principal.accountId, parsed.data.code, {
        allowTotp: true,
        allowRecovery: true,
      });
      if (!check.ok) {
        return reply.code(401).send({
          error: {
            code: `TOTP_${check.reason ?? 'INVALID'}`,
            message: 'Fresh authenticator or recovery code verification failed.',
          },
        });
      }

      await ctx.repo.deleteTotpFactor(principal.accountId);
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'totp.disabled',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { verifiedVia: check.method ?? 'totp' },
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
