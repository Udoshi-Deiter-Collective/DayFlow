import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { constantTimeEqualHex, hmacDigest } from '../crypto/envelope.js';
import {
  formatCode6,
  generateOpaqueToken,
  generateOtp6,
  normalizeCode6,
} from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';
import { registerDesktop } from './desktop.js';
import {
  type AuthContext,
  deriveDeviceLabel,
  detectDevicePlatform,
  enrollDeviceForLogin,
  hashClientIp,
  issueSessionForDevice,
  logoutCurrentSession,
  MAX_VERIFY_ATTEMPTS,
  normalizeEmail,
  rotateRefreshSession,
  toPublicAccount,
  toPublicDevice,
  upsertAccountForVerifiedEmail,
} from './sessions.js';

const EMAIL_CHALLENGE_TTL_SECONDS = 10 * 60; // 10 minutes
const EMAIL_RATE_LIMIT_MAX_PER_HOUR = 5;
const EMAIL_RATE_LIMIT_WINDOW_SECONDS = 60 * 60;

const devicePlatformSchema = z.enum(['web', 'desktop', 'ios', 'android']).optional();

const emailStartBodySchema = z.object({
  email: z.string().trim().email().max(254),
  intent: z.enum(['sign-in', 'request-account']).optional(),
  firstName: z.string().trim().min(1).max(40).optional(),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
  platform: devicePlatformSchema,
});

const emailVerifyByCodeSchema = z.object({
  challengeId: z.string().trim().min(10).max(64),
  code: z.string().trim().min(6).max(12),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
  platform: devicePlatformSchema,
});

const emailVerifyByTokenSchema = z.object({
  token: z.string().trim().min(20).max(128),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
  platform: devicePlatformSchema,
});

const emailVerifyBodySchema = z.union([emailVerifyByCodeSchema, emailVerifyByTokenSchema]);

interface StoredEmailChallenge {
  readonly email: string;
  readonly codeHash: string;
  readonly linkHash: string;
  readonly deviceLabel: string;
  readonly platform: 'web' | 'desktop' | 'ios' | 'android';
  readonly attempts: number;
  readonly intent?: 'sign-in' | 'request-account';
  readonly firstName?: string;
}

function challengeKey(id: string): string {
  return `email_ch:${id}`;
}

function linkIndexKey(linkHash: string): string {
  return `email_link:${linkHash}`;
}

export function registerEmailAndSessionRoutes(app: FastifyInstance, ctx: AuthContext): void {
  registerDesktop(app, ctx);
  app.post(
    '/v1/auth/email/start',
    { config: { rateLimit: { max: 15, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const runtimeSettings = ctx.telemetry ? await ctx.telemetry.getSettings() : null;
      if (
        !ctx.config.emailAuthEnabled ||
        runtimeSettings?.authControls.emailAuthEnabled === false
      ) {
        return reply.code(503).send({
          error: {
            code: 'EMAIL_AUTH_UNAVAILABLE',
            message: 'Email sign-up and sign-in are unavailable.',
          },
        });
      }
      const parsed = emailStartBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_EMAIL', message: 'Please enter a valid email address.' },
        });
      }

      const email = normalizeEmail(parsed.data.email);
      const emailHash = hmacDigest(ctx.config.tokenHmacKey, `rate:${email}`);
      const sentCount = await ctx.challenges.incrementWithTtl(
        `rl:email:${emailHash}`,
        EMAIL_RATE_LIMIT_WINDOW_SECONDS,
      );
      if (sentCount > EMAIL_RATE_LIMIT_MAX_PER_HOUR) {
        return reply.code(429).send({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many sign-in codes sent to this email. Try again in an hour.',
            retryAfterSeconds: EMAIL_RATE_LIMIT_WINDOW_SECONDS,
          },
        });
      }

      const challengeId = newUlid();
      const rawOtp = generateOtp6();
      const rawLinkToken = generateOpaqueToken(32);
      const codeHash = hmacDigest(ctx.config.tokenHmacKey, rawOtp);
      const linkHash = hmacDigest(ctx.config.tokenHmacKey, rawLinkToken);
      const deviceLabel = deriveDeviceLabel(parsed.data.deviceLabel, request.headers['user-agent']);
      const platform = detectDevicePlatform(parsed.data.platform, request.headers['user-agent']);

      const record: StoredEmailChallenge = {
        email,
        codeHash,
        linkHash,
        deviceLabel,
        platform,
        attempts: 0,
        ...(parsed.data.intent ? { intent: parsed.data.intent } : {}),
        ...(parsed.data.intent === 'request-account' && parsed.data.firstName
          ? { firstName: parsed.data.firstName }
          : {}),
      };

      await ctx.challenges.setJson(challengeKey(challengeId), record, EMAIL_CHALLENGE_TTL_SECONDS);
      await ctx.challenges.setJson(
        linkIndexKey(linkHash),
        { challengeId },
        EMAIL_CHALLENGE_TTL_SECONDS,
      );

      const page = parsed.data.intent === 'sign-in' ? 'login' : (parsed.data.intent ?? 'welcome');
      const magicLink = `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#${page}?token=${encodeURIComponent(rawLinkToken)}`;
      await ctx.mailer.sendEmailChallenge({
        to: email,
        code: formatCode6(rawOtp),
        magicLink,
        expiresMinutes: Math.round(EMAIL_CHALLENGE_TTL_SECONDS / 60),
        registration: parsed.data.intent === 'request-account',
      });

      // Anti-enumeration: always return 202 with identical shape whether email exists or not.
      return reply.code(202).send({
        challengeId,
        expiresInSeconds: EMAIL_CHALLENGE_TTL_SECONDS,
      });
    },
  );

  app.post(
    '/v1/auth/email/verify',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const runtimeSettings = ctx.telemetry ? await ctx.telemetry.getSettings() : null;
      if (
        !ctx.config.emailAuthEnabled ||
        runtimeSettings?.authControls.emailAuthEnabled === false
      ) {
        return reply.code(503).send({
          error: {
            code: 'EMAIL_AUTH_UNAVAILABLE',
            message: 'Email sign-up and sign-in are unavailable.',
          },
        });
      }
      const parsed = emailVerifyBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: 'Provide either { challengeId, code } or { token }.',
          },
        });
      }

      let challengeId: string;
      let stored: StoredEmailChallenge | null = null;

      if ('token' in parsed.data) {
        const linkHash = hmacDigest(ctx.config.tokenHmacKey, parsed.data.token);
        const linkRef = await ctx.challenges.consumeJson<{ readonly challengeId: string }>(
          linkIndexKey(linkHash),
        );
        if (!linkRef) {
          return reply.code(401).send({
            error: {
              code: 'INVALID_OR_EXPIRED_LINK',
              message: 'That sign-in link has expired or was already used.',
            },
          });
        }
        challengeId = linkRef.challengeId;
        stored = await ctx.challenges.consumeJson<StoredEmailChallenge>(challengeKey(challengeId));
        if (!stored || !constantTimeEqualHex(stored.linkHash, linkHash)) {
          return reply.code(401).send({
            error: {
              code: 'INVALID_OR_EXPIRED_LINK',
              message: 'That sign-in link has expired or was already used.',
            },
          });
        }
      } else {
        challengeId = parsed.data.challengeId;
        const current = await ctx.challenges.getJson<StoredEmailChallenge>(
          challengeKey(challengeId),
        );
        if (!current) {
          return reply.code(401).send({
            error: {
              code: 'CHALLENGE_EXPIRED',
              message: 'That sign-in code has expired. Request a new code.',
            },
          });
        }

        const cleanCode = normalizeCode6(parsed.data.code);
        const candidateHash = hmacDigest(ctx.config.tokenHmacKey, cleanCode);
        if (!constantTimeEqualHex(current.codeHash, candidateHash)) {
          const nextAttempts = current.attempts + 1;
          if (nextAttempts >= MAX_VERIFY_ATTEMPTS) {
            await ctx.challenges.delete(challengeKey(challengeId));
            await ctx.challenges.delete(linkIndexKey(current.linkHash));
            return reply.code(401).send({
              error: {
                code: 'CHALLENGE_LOCKED',
                message: 'Too many wrong attempts. Please request a fresh sign-in code.',
              },
            });
          }
          await ctx.challenges.setJson(
            challengeKey(challengeId),
            { ...current, attempts: nextAttempts },
            EMAIL_CHALLENGE_TTL_SECONDS,
          );
          return reply.code(401).send({
            error: {
              code: 'INVALID_CODE',
              message: `Incorrect sign-in code (${MAX_VERIFY_ATTEMPTS - nextAttempts} attempts remaining).`,
            },
          });
        }

        // Consume single-use challenge and magic-link index atomically.
        stored = await ctx.challenges.consumeJson<StoredEmailChallenge>(challengeKey(challengeId));
        await ctx.challenges.delete(linkIndexKey(current.linkHash));
        if (!stored) {
          return reply.code(401).send({
            error: {
              code: 'CHALLENGE_EXPIRED',
              message: 'That sign-in code was already used.',
            },
          });
        }
      }

      const existingCheck = await ctx.repo.lookupAccountByEmail(stored.email);
      if (stored.intent === 'sign-in' && !existingCheck) {
        return reply.code(404).send({
          error: {
            code: 'ACCOUNT_NOT_FOUND',
            message: 'Request a DayFlow account to get started.',
          },
        });
      }
      const runtimeSettingsVerify = ctx.telemetry ? await ctx.telemetry.getSettings() : null;
      if (!existingCheck && runtimeSettingsVerify?.authControls.registrationOpen === false) {
        return reply.code(403).send({
          error: {
            code: 'REGISTRATION_CLOSED',
            message: 'New account registrations are currently paused by the administrator.',
          },
        });
      }
      if (existingCheck) {
        const existingAcct = await ctx.repo.getAccount(existingCheck.accountId);
        if (existingAcct?.suspendedAt) {
          return reply.code(403).send({
            error: {
              code: 'ACCOUNT_SUSPENDED',
              message:
                existingAcct.suspendedReason ||
                'This account has been suspended by an administrator.',
            },
          });
        }
      }
      const ipHash = hashClientIp(ctx.config, request.ip);
      const { account, isNew } = await upsertAccountForVerifiedEmail(
        ctx,
        stored.email,
        stored.firstName,
      );

      const deviceLabel = parsed.data.deviceLabel
        ? deriveDeviceLabel(parsed.data.deviceLabel)
        : stored.deviceLabel;
      const platform = parsed.data.platform ?? stored.platform;

      const { device, verificationCode } = await enrollDeviceForLogin(ctx, request, {
        account,
        deviceLabel,
        platform,
        ipHash,
      });

      const session = await issueSessionForDevice(ctx, reply, {
        accountId: account.id,
        device,
        signIn: { method: 'email', credentialId: null },
      });

      await ctx.repo.appendAuditEvent(account.id, {
        id: newUlid(),
        deviceId: device.id,
        eventType: 'login.email',
        ipHash,
        metadata: {
          via: 'token' in parsed.data ? 'magic_link' : 'otp',
          deviceStatus: device.approvalStatus,
        },
      });

      const passkeys = await ctx.repo.listPasskeys(account.id);
      if (isNew) {
        void ctx.mailer
          .sendWelcome({
            to: account.email,
            name: account.displayName,
            webOrigin: ctx.config.webOrigin,
          })
          .catch(() => request.log.warn('Welcome email could not be sent'));
      }

      return reply.code(200).send({
        accessToken: session.accessToken,
        expiresInSeconds: session.expiresInSeconds,
        account: toPublicAccount(account, ctx.config),
        device: toPublicDevice(device),
        deviceStatus: device.approvalStatus === 'approved' ? 'approved' : 'pending_approval',
        ...(verificationCode ? { verificationCode } : {}),
        suggestPasskeyUpgrade: passkeys.length === 0 && device.approvalStatus === 'approved',
      });
    },
  );

  app.post(
    '/v1/auth/refresh',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      await rotateRefreshSession(ctx, request, reply);
    },
  );

  app.post(
    '/v1/auth/logout',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      await logoutCurrentSession(ctx, request, reply);
    },
  );
}
