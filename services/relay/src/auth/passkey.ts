import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { newUlid } from '../crypto/ulid.js';
import { notifyOwner } from './owner-notice.js';
import {
  type AuthContext,
  deriveDeviceLabel,
  detectDevicePlatform,
  enrollDeviceForLogin,
  hashClientIp,
  issueSessionForDevice,
  normalizeEmail,
  toPublicAccount,
  toPublicDevice,
} from './sessions.js';
import {
  authenticateSession,
  describeStepUp,
  requireStepUp,
  type StepUpResult,
  type StepUpSession,
  stepUpProofField,
  stillHolds,
} from './step-up.js';
import {
  checkPasskeyAnswer,
  describePasskeys,
  getRpConfig,
  type StoredWebAuthnChallenge,
  WEBAUTHN_CHALLENGE_TTL_SECONDS,
} from './webauthn.js';

const registerVerifyBodySchema = z.object({
  response: z.record(z.string(), z.unknown()),
  label: z.string().trim().min(1).max(60).optional(),
});

const loginOptionsBodySchema = z
  .object({
    email: z.string().trim().email().max(254).optional(),
  })
  .optional();

const loginVerifyBodySchema = z.object({
  challengeId: z.string().trim().min(10).max(64),
  response: z.record(z.string(), z.unknown()),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
  platform: z.enum(['web', 'desktop', 'ios', 'android']).optional(),
});

const deletePasskeyParamsSchema = z.object({
  id: z.string().trim().min(10).max(64),
});

const registerOptionsBodySchema = z.object({ stepUpProof: stepUpProofField }).nullish();
const deletePasskeyBodySchema = registerOptionsBodySchema;

/** A registration belongs to the session that passed the check, and remembers which check. */
interface StoredRegistration extends StoredWebAuthnChallenge {
  readonly stepUp: StepUpResult;
}

function registrationKey(session: StepUpSession): string {
  return `webauthn_reg:${session.accountId}:${session.familyId}`;
}

export function registerPasskeyRoutes(app: FastifyInstance, ctx: AuthContext): void {
  const { rpID, expectedOrigin, rpName } = getRpConfig(ctx.config.webOrigin);

  app.post(
    '/v1/auth/passkey/register/options',
    { config: { rateLimit: { max: 15, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateSession(ctx, request, reply);
      if (!principal) return;

      const parsed = registerOptionsBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Invalid passkey registration request.' },
        });
      }
      const account = await ctx.repo.getAccount(principal.accountId);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      const stepUp = await requireStepUp(
        ctx,
        reply,
        principal,
        'passkey.add',
        parsed.data?.stepUpProof,
      );
      if (!stepUp) return;

      const existing = await ctx.repo.listPasskeys(account.id);
      const options = await generateRegistrationOptions({
        rpName,
        rpID,
        userID: new Uint8Array(Buffer.from(account.id, 'utf8')),
        userName: account.email,
        userDisplayName: account.displayName || account.email,
        attestationType: 'none',
        excludeCredentials: existing.map((pk) => {
          const transports = pk.transports.filter(Boolean) as AuthenticatorTransportFuture[];
          return {
            id: pk.credentialId,
            ...(transports.length > 0 ? { transports } : {}),
          };
        }),
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'preferred',
        },
      });

      const stored: StoredRegistration = { challenge: options.challenge, stepUp };
      await ctx.challenges.setJson(
        registrationKey(principal),
        stored,
        WEBAUTHN_CHALLENGE_TTL_SECONDS,
      );

      return reply.code(200).send({ options });
    },
  );

  app.post(
    '/v1/auth/passkey/register/verify',
    { config: { rateLimit: { max: 15, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateSession(ctx, request, reply);
      if (!principal) return;

      const parsed = registerVerifyBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Missing passkey registration response.' },
        });
      }

      const stored = await ctx.challenges.consumeJson<StoredRegistration>(
        registrationKey(principal),
      );
      if (!stored || !(await stillHolds(ctx, stored.stepUp))) {
        return reply.code(400).send({
          error: {
            code: 'CHALLENGE_EXPIRED',
            message: 'Passkey registration challenge expired. Please try again.',
          },
        });
      }

      let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
      try {
        verification = await verifyRegistrationResponse({
          response: parsed.data.response as unknown as RegistrationResponseJSON,
          expectedChallenge: stored.challenge,
          expectedOrigin,
          expectedRPID: rpID,
          requireUserVerification: false,
        });
      } catch {
        return reply.code(400).send({
          error: {
            code: 'PASSKEY_VERIFICATION_FAILED',
            message: 'Could not verify passkey registration.',
          },
        });
      }

      if (!verification.verified) {
        return reply.code(400).send({
          error: {
            code: 'PASSKEY_VERIFICATION_FAILED',
            message: 'Passkey registration was not verified.',
          },
        });
      }

      const { credential, credentialDeviceType, credentialBackedUp } =
        verification.registrationInfo;
      const existingById = await ctx.repo.lookupPasskeyByCredentialId(credential.id);
      if (existingById) {
        return reply.code(409).send({
          error: {
            code: 'PASSKEY_ALREADY_REGISTERED',
            message: 'That passkey is already registered.',
          },
        });
      }

      const label =
        parsed.data.label ?? deriveDeviceLabel(undefined, request.headers['user-agent']);
      const created = await ctx.repo.insertPasskey(principal.accountId, {
        id: newUlid(),
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey),
        counter: credential.counter,
        deviceType: credentialDeviceType,
        backedUp: credentialBackedUp,
        transports: credential.transports ?? [],
        label: label.slice(0, 60),
      });

      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'passkey.added',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: {
          passkeyId: created.id,
          label: created.label,
          deviceType: created.deviceType,
          backedUp: created.backedUp,
          verifiedVia: describeStepUp(stored.stepUp),
        },
      });
      const account = await ctx.repo.getAccount(principal.accountId);
      if (account) {
        notifyOwner(ctx, request.log, account, {
          event: 'passkey.added',
          subject: 'A passkey was added',
          summary:
            'A new passkey can now sign in to your DayFlow account. If you added it, there is nothing to do. If you did not, remove it in Account & Devices and revoke the device that added it.',
        });
      }

      return reply.code(201).send({
        passkey: {
          id: created.id,
          label: created.label,
          deviceType: created.deviceType,
          backedUp: created.backedUp,
          createdAt: created.createdAt,
        },
      });
    },
  );

  app.post(
    '/v1/auth/passkey/login/options',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const parsed = loginOptionsBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Invalid passkey login request.' },
        });
      }

      const found = parsed.data?.email
        ? await ctx.repo.lookupAccountByEmail(normalizeEmail(parsed.data.email))
        : null;
      const allowCredentials = found
        ? describePasskeys(await ctx.repo.listPasskeys(found.accountId))
        : [];

      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'preferred',
        ...(allowCredentials.length > 0 ? { allowCredentials } : {}),
      });

      const challengeId = newUlid();
      const stored: StoredWebAuthnChallenge = { challenge: options.challenge };
      await ctx.challenges.setJson(
        `webauthn_auth:${challengeId}`,
        stored,
        WEBAUTHN_CHALLENGE_TTL_SECONDS,
      );

      return reply.code(200).send({ challengeId, options });
    },
  );

  app.post(
    '/v1/auth/passkey/login/verify',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const parsed = loginVerifyBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Missing passkey login response.' },
        });
      }

      const stored = await ctx.challenges.consumeJson<StoredWebAuthnChallenge>(
        `webauthn_auth:${parsed.data.challengeId}`,
      );
      if (!stored) {
        return reply.code(401).send({
          error: {
            code: 'CHALLENGE_EXPIRED',
            message: 'Passkey sign-in challenge expired. Please try again.',
          },
        });
      }

      const responseObj = parsed.data.response as unknown as AuthenticationResponseJSON;
      if (!responseObj || typeof responseObj.id !== 'string' || !responseObj.id) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Missing passkey credential id.' },
        });
      }

      const pk = await ctx.repo.lookupPasskeyByCredentialId(responseObj.id);
      if (!pk) {
        return reply.code(401).send({
          error: {
            code: 'PASSKEY_NOT_RECOGNIZED',
            message: 'That passkey is not linked to a DayFlow account.',
          },
        });
      }

      const ipHash = hashClientIp(ctx.config, request.ip);
      const check = await checkPasskeyAnswer(ctx, request, {
        answer: responseObj,
        challenge: stored.challenge,
        passkey: pk,
        requireUserVerification: false,
      });
      if (!check.ok) {
        return reply.code(401).send({
          error:
            check.reason === 'counter'
              ? {
                  code: 'PASSKEY_COUNTER_ANOMALY',
                  message: 'Passkey sign-in was blocked due to an authenticator counter anomaly.',
                }
              : {
                  code: 'PASSKEY_VERIFICATION_FAILED',
                  message: 'Passkey sign-in could not be verified.',
                },
        });
      }

      const account = await ctx.repo.getAccount(pk.accountId);
      if (!account) {
        return reply.code(401).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      const deviceLabel = deriveDeviceLabel(parsed.data.deviceLabel, request.headers['user-agent']);
      const platform = detectDevicePlatform(parsed.data.platform, request.headers['user-agent']);

      const { device, verificationCode } = await enrollDeviceForLogin(ctx, request, {
        account,
        deviceLabel,
        platform,
        ipHash,
      });

      const session = await issueSessionForDevice(ctx, reply, {
        accountId: account.id,
        device,
        // Without user verification anyone holding the key could sign in, so it is no fresh check.
        signIn: check.userVerified ? { method: 'passkey', credentialId: pk.credentialId } : null,
      });

      await ctx.repo.appendAuditEvent(account.id, {
        id: newUlid(),
        deviceId: device.id,
        eventType: 'login.passkey',
        ipHash,
        metadata: { deviceStatus: device.approvalStatus },
      });

      return reply.code(200).send({
        accessToken: session.accessToken,
        expiresInSeconds: session.expiresInSeconds,
        account: toPublicAccount(account, ctx.config),
        device: toPublicDevice(device),
        deviceStatus: device.approvalStatus === 'approved' ? 'approved' : 'pending_approval',
        ...(verificationCode ? { verificationCode } : {}),
        suggestPasskeyUpgrade: false,
      });
    },
  );

  app.delete(
    '/v1/auth/passkeys/:id',
    { config: { rateLimit: { max: 15, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateSession(ctx, request, reply);
      if (!principal) return;

      const params = deletePasskeyParamsSchema.safeParse(request.params);
      const body = deletePasskeyBodySchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Invalid passkey id.' },
        });
      }

      const [account, passkeys, identities] = await Promise.all([
        ctx.repo.getAccount(principal.accountId),
        ctx.repo.listPasskeys(principal.accountId),
        ctx.repo.listOAuthIdentities(principal.accountId),
      ]);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      const targetExists = passkeys.some((p) => p.id === params.data.id);
      if (!targetExists) {
        return reply.code(404).send({
          error: { code: 'PASSKEY_NOT_FOUND', message: 'Passkey not found.' },
        });
      }

      const remainingPasskeys = passkeys.length - 1;
      const hasOtherVerifiedFactor =
        remainingPasskeys > 0 || account.emailVerifiedAt !== null || identities.length > 0;
      if (!hasOtherVerifiedFactor) {
        return reply.code(409).send({
          error: {
            code: 'CANNOT_REMOVE_LAST_FACTOR',
            message: 'Verify your email or add another passkey before removing your last passkey.',
          },
        });
      }

      const stepUp = await requireStepUp(
        ctx,
        reply,
        principal,
        'passkey.remove',
        body.data?.stepUpProof,
      );
      if (!stepUp) return;

      const removed = await ctx.repo.deletePasskey(principal.accountId, params.data.id);
      if (!removed) {
        return reply.code(404).send({
          error: { code: 'PASSKEY_NOT_FOUND', message: 'Passkey not found.' },
        });
      }
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'passkey.removed',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { passkeyId: params.data.id, verifiedVia: describeStepUp(stepUp) },
      });
      notifyOwner(ctx, request.log, account, {
        event: 'passkey.removed',
        subject: 'A passkey was removed',
        summary:
          'A passkey can no longer sign in to your DayFlow account. If you removed it, there is nothing to do. If you did not, open Account & Devices and revoke any device you do not recognize.',
      });

      return reply.code(200).send({ ok: true });
    },
  );
}
