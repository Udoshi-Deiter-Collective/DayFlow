import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { decryptSecret, encryptSecret, hmacDigest, unwrapDek } from '../crypto/envelope.js';
import {
  buildOtpAuthUri,
  generateRecoveryCodes,
  generateTotpSecret,
  normalizeRecoveryCode,
  verifyTotpCode,
} from '../crypto/totp.js';
import { newUlid } from '../crypto/ulid.js';
import { type AuthContext, authenticateRequest, hashClientIp } from './sessions.js';

const TOTP_REPLAY_GUARD_SECONDS = 90;

const totpCodeBodySchema = z.object({
  code: z.string().trim().min(6).max(24),
});

export interface TotpVerificationResult {
  readonly ok: boolean;
  readonly method?: 'totp' | 'recovery_code';
  readonly reason?: 'NOT_ENROLLED' | 'NOT_VERIFIED' | 'REPLAYED' | 'INVALID';
}

export function hashRecoveryCode(hmacKey: Buffer, accountId: string, rawCode: string): string {
  return hmacDigest(hmacKey, `totp_rec:${accountId}:${normalizeRecoveryCode(rawCode)}`);
}

export async function verifyAccountTotpOrRecovery(
  ctx: AuthContext,
  accountId: string,
  rawCode: string,
  options: { readonly allowUnverified: boolean; readonly allowRecovery: boolean },
): Promise<TotpVerificationResult> {
  const [account, factor] = await Promise.all([
    ctx.repo.getAccount(accountId),
    ctx.repo.getTotpFactor(accountId),
  ]);
  if (!account || !factor) {
    return { ok: false, reason: 'NOT_ENROLLED' };
  }
  if (!options.allowUnverified && !factor.verifiedAt) {
    return { ok: false, reason: 'NOT_VERIFIED' };
  }

  const digitsOnly = rawCode.replace(/[\s-]/g, '');
  if (/^\d{6}$/.test(digitsOnly)) {
    const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, account.id);
    const secretBase32 = decryptSecret(dek, factor.encryptedSecret, account.id, 'totp').toString(
      'utf8',
    );
    const matchedStep = verifyTotpCode(secretBase32, digitsOnly);
    if (matchedStep !== null) {
      const fresh = await ctx.challenges.setIfNotExists(
        `totp_used:${account.id}:${matchedStep}`,
        '1',
        TOTP_REPLAY_GUARD_SECONDS,
      );
      if (!fresh) {
        return { ok: false, reason: 'REPLAYED' };
      }
      return { ok: true, method: 'totp' };
    }
  }

  if (options.allowRecovery) {
    const hash = hashRecoveryCode(ctx.config.tokenHmacKey, account.id, rawCode);
    const consumed = await ctx.repo.consumeRecoveryHash(account.id, hash);
    if (consumed) {
      return { ok: true, method: 'recovery_code' };
    }
  }

  return { ok: false, reason: 'INVALID' };
}

export function registerTotpRoutes(app: FastifyInstance, ctx: AuthContext): void {
  app.post(
    '/v1/auth/totp/enroll',
    { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const account = await ctx.repo.getAccount(principal.accountId);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, account.id);
      const secret = generateTotpSecret();
      const encryptedSecret = encryptSecret(dek, Buffer.from(secret, 'utf8'), account.id, 'totp');
      const recoveryCodes = generateRecoveryCodes(8);
      const recoveryHashes = recoveryCodes.map((c) =>
        hashRecoveryCode(ctx.config.tokenHmacKey, account.id, c),
      );

      await ctx.repo.upsertTotpFactor(account.id, { encryptedSecret, recoveryHashes });
      await ctx.repo.appendAuditEvent(account.id, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'totp.enrollment_started',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: {},
      });

      return reply.code(200).send({
        otpauthUri: buildOtpAuthUri(account.email, secret),
        secret,
        recoveryCodes,
      });
    },
  );

  app.post(
    '/v1/auth/totp/verify',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = totpCodeBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Enter a 6-digit authenticator code.' },
        });
      }

      const check = await verifyAccountTotpOrRecovery(ctx, principal.accountId, parsed.data.code, {
        allowUnverified: true,
        allowRecovery: false,
      });

      if (!check.ok) {
        const message =
          check.reason === 'REPLAYED'
            ? 'That code was already used. Wait for the next 30-second code.'
            : check.reason === 'NOT_ENROLLED'
              ? 'Start authenticator setup before verifying a code.'
              : 'That authenticator code did not match.';
        return reply.code(400).send({
          error: { code: `TOTP_${check.reason ?? 'INVALID'}`, message },
        });
      }

      await ctx.repo.verifyTotpFactor(principal.accountId);
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'totp.enabled',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: {},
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

      const check = await verifyAccountTotpOrRecovery(ctx, principal.accountId, parsed.data.code, {
        allowUnverified: false,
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

      return reply.code(200).send({ enabled: false });
    },
  );
}
