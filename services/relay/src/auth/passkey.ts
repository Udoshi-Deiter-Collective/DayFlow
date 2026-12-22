import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { newUlid } from '../crypto/ulid.js';
import {
  type AuthContext,
  authenticateRequest,
  deriveDeviceLabel,
  detectDevicePlatform,
  enrollDeviceForLogin,
  hashClientIp,
  issueSessionForDevice,
  normalizeEmail,
  toPublicAccount,
  toPublicDevice,
} from './sessions.js';

const WEBAUTHN_CHALLENGE_TTL_SECONDS = 5 * 60; // 5 minutes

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

interface StoredWebAuthnChallenge {
  readonly challenge: string;
}

function getRpConfig(webOrigin: string): {
  readonly rpID: string;
  readonly expectedOrigin: string;
  readonly rpName: string;
} {
  const url = new URL(webOrigin);
  return {
    rpID: url.hostname,
    expectedOrigin: url.origin,
    rpName: 'DayFlow',
  };
}

export function registerPasskeyRoutes(app: FastifyInstance, ctx: AuthContext): void {
  const { rpID, expectedOrigin, rpName } = getRpConfig(ctx.config.webOrigin);

  app.post(
    '/v1/auth/passkey/register/options',
    { config: { rateLimit: { max: 15, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const account = await ctx.repo.getAccount(principal.accountId);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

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

      const stored: StoredWebAuthnChallenge = { challenge: options.challenge };
      await ctx.challenges.setJson(
        `webauthn_reg:${account.id}`,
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
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = registerVerifyBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Missing passkey registration response.' },
        });
      }

      const stored = await ctx.challenges.consumeJson<StoredWebAuthnChallenge>(
        `webauthn_reg:${principal.accountId}`,
      );
      if (!stored) {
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
        },
      });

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

      let allowCredentials:
        | { id: string; transports?: AuthenticatorTransportFuture[] }[]
        | undefined;
      if (parsed.data?.email) {
        const found = await ctx.repo.lookupAccountByEmail(normalizeEmail(parsed.data.email));
        if (found) {
          const pks = await ctx.repo.listPasskeys(found.accountId);
          if (pks.length > 0) {
            allowCredentials = pks.map((pk) => {
              const transports = pk.transports.filter(Boolean) as AuthenticatorTransportFuture[];
              // Omit empty transport lists and 'internal'-only hints so remote machines can
              // still present synced passkeys or hybrid/QR cross-device sign-in.
              const includeTransports =
                transports.length > 0 && !(transports.length === 1 && transports[0] === 'internal');
              return {
                id: pk.credentialId,
                ...(includeTransports ? { transports } : {}),
              };
            });
          }
        }
      }

      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'preferred',
        ...(allowCredentials ? { allowCredentials } : {}),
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
      let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
      try {
        verification = await verifyAuthenticationResponse({
          response: responseObj,
          expectedChallenge: stored.challenge,
          expectedOrigin,
          expectedRPID: rpID,
          requireUserVerification: false,
          credential: {
            id: pk.credentialId,
            publicKey: new Uint8Array(pk.publicKey),
            counter: pk.counter,
            transports: pk.transports as AuthenticatorTransportFuture[],
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/counter/i.test(msg)) {
          await ctx.repo.appendAuditEvent(pk.accountId, {
            id: newUlid(),
            deviceId: null,
            eventType: 'passkey.counter_anomaly',
            ipHash,
            metadata: { storedCounter: pk.counter },
          });
          const acct = await ctx.repo.getAccount(pk.accountId);
          if (acct) {
            await ctx.mailer.sendSecurityAlert({
              to: acct.email,
              subject: 'Blocked suspicious passkey sign-in (counter anomaly)',
              summary:
                'A passkey sign-in was blocked because the authenticator sign counter did not advance as expected, which can indicate a cloned credential.',
            });
          }
          return reply.code(401).send({
            error: {
              code: 'PASSKEY_COUNTER_ANOMALY',
              message: 'Passkey sign-in was blocked due to an authenticator counter anomaly.',
            },
          });
        }
        return reply.code(401).send({
          error: {
            code: 'PASSKEY_VERIFICATION_FAILED',
            message: 'Passkey sign-in could not be verified.',
          },
        });
      }

      if (!verification.verified) {
        return reply.code(401).send({
          error: {
            code: 'PASSKEY_VERIFICATION_FAILED',
            message: 'Passkey sign-in was not verified.',
          },
        });
      }

      const newCounter = verification.authenticationInfo.newCounter;
      if (pk.counter > 0 && newCounter <= pk.counter) {
        await ctx.repo.appendAuditEvent(pk.accountId, {
          id: newUlid(),
          deviceId: null,
          eventType: 'passkey.counter_anomaly',
          ipHash,
          metadata: { storedCounter: pk.counter, reportedCounter: newCounter },
        });
        return reply.code(401).send({
          error: {
            code: 'PASSKEY_COUNTER_ANOMALY',
            message: 'Passkey sign-in was blocked due to an authenticator counter anomaly.',
          },
        });
      }

      await ctx.repo.updatePasskeyCounter(pk.accountId, pk.credentialId, newCounter);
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
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const params = deletePasskeyParamsSchema.safeParse(request.params);
      if (!params.success) {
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

      await ctx.repo.deletePasskey(principal.accountId, params.data.id);
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'passkey.removed',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { passkeyId: params.data.id },
      });

      return reply.code(200).send({ ok: true });
    },
  );
}
