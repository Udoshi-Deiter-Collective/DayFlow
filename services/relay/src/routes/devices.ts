import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  type AuthContext,
  authenticateRequest,
  DEVICE_ENROLL_TTL_SECONDS,
  type DeviceEnrollChallenge,
  deviceEnrollKey,
  hashClientIp,
  MAX_VERIFY_ATTEMPTS,
  toPublicDevice,
} from '../auth/sessions.js';
import { clearAttempts } from '../auth/step-up-limits.js';
import { verifyAccountTotpOrRecovery } from '../auth/totp-check.js';
import { constantTimeEqualHex, hmacDigest } from '../crypto/envelope.js';
import { normalizeCode6 } from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';

const approveBodySchema = z.object({
  deviceId: z.string().trim().min(10).max(64),
  verificationCode: z.string().trim().min(6).max(12),
});

const recoverBodySchema = z.object({
  code: z.string().trim().min(6).max(24),
});

const revokeParamsSchema = z.object({
  id: z.string().trim().min(10).max(64),
});

export function registerDeviceRoutes(app: FastifyInstance, ctx: AuthContext): void {
  app.get(
    '/v1/devices',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const devices = await ctx.repo.listDevices(principal.accountId);
      return reply.code(200).send({
        devices: devices.map((d) => ({
          ...toPublicDevice(d),
          isCurrent: d.id === principal.deviceId,
        })),
      });
    },
  );

  app.get(
    '/v1/devices/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: true });
      if (!principal) return;

      const device = await ctx.repo.getDevice(principal.accountId, principal.deviceId);
      if (!device) {
        return reply.code(404).send({
          error: { code: 'DEVICE_NOT_FOUND', message: 'Device not found.' },
        });
      }

      let verificationCode: string | null = null;
      if (device.approvalStatus === 'pending') {
        const challenge = await ctx.challenges.getJson<DeviceEnrollChallenge>(
          deviceEnrollKey(principal.accountId, device.id),
        );
        verificationCode = challenge?.displayCode ?? null;
      }

      return reply.code(200).send({
        device: toPublicDevice(device),
        deviceStatus: device.approvalStatus === 'approved' ? 'approved' : 'pending_approval',
        ...(verificationCode ? { verificationCode } : {}),
      });
    },
  );

  // DF-141: Approve a pending second device from an already-approved device using its 6-digit code.
  app.post(
    '/v1/devices/approve',
    { config: { rateLimit: { max: 15, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = approveBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: 'Provide both deviceId and the 6-digit verificationCode.',
          },
        });
      }

      const key = deviceEnrollKey(principal.accountId, parsed.data.deviceId);
      const challenge = await ctx.challenges.getJson<DeviceEnrollChallenge>(key);
      if (!challenge) {
        return reply.code(400).send({
          error: {
            code: 'APPROVAL_CODE_EXPIRED',
            message: 'The device approval code has expired. Sign in again on the new device.',
          },
        });
      }

      const cleanCode = normalizeCode6(parsed.data.verificationCode);
      const candidateHash = hmacDigest(ctx.config.tokenHmacKey, cleanCode);
      if (!constantTimeEqualHex(challenge.codeHash, candidateHash)) {
        const nextAttempts = challenge.attempts + 1;
        if (nextAttempts >= MAX_VERIFY_ATTEMPTS) {
          await ctx.challenges.delete(key);
          return reply.code(401).send({
            error: {
              code: 'APPROVAL_CODE_LOCKED',
              message: 'Too many wrong attempts. Sign in again on the new device for a fresh code.',
            },
          });
        }
        await ctx.challenges.setJson(
          key,
          { ...challenge, attempts: nextAttempts },
          DEVICE_ENROLL_TTL_SECONDS,
        );
        return reply.code(401).send({
          error: {
            code: 'INVALID_APPROVAL_CODE',
            message: `Verification code did not match (${MAX_VERIFY_ATTEMPTS - nextAttempts} attempts left).`,
          },
        });
      }

      await ctx.challenges.delete(key);
      const approved = await ctx.repo.approveDevice(
        principal.accountId,
        parsed.data.deviceId,
        principal.deviceId,
      );
      if (!approved) {
        return reply.code(404).send({
          error: {
            code: 'PENDING_DEVICE_NOT_FOUND',
            message: 'No pending device matched that device id.',
          },
        });
      }

      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'device.approved',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { approvedDeviceId: approved.id, approvedLabel: approved.label },
      });

      return reply.code(200).send({ device: toPublicDevice(approved) });
    },
  );

  // Last-device-lost recovery path: pending device proves a second factor (TOTP or recovery code).
  app.post(
    '/v1/devices/recover',
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: true });
      if (!principal) return;

      if (principal.approvalStatus === 'approved') {
        const existing = await ctx.repo.getDevice(principal.accountId, principal.deviceId);
        return reply.code(200).send({
          device: existing ? toPublicDevice(existing) : null,
          deviceStatus: 'approved',
        });
      }

      const parsed = recoverBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: 'Enter a valid authenticator code or recovery code.',
          },
        });
      }

      const check = await verifyAccountTotpOrRecovery(ctx, principal.accountId, parsed.data.code, {
        allowTotp: true,
        allowRecovery: true,
      });
      if (!check.ok) {
        return reply.code(401).send({
          error: {
            code: `RECOVERY_${check.reason}`,
            message: 'Second-factor recovery verification failed.',
          },
        });
      }

      await ctx.challenges.delete(deviceEnrollKey(principal.accountId, principal.deviceId));
      const approved = await ctx.repo.approveDevice(principal.accountId, principal.deviceId, null);
      if (!approved) {
        return reply.code(404).send({
          error: { code: 'PENDING_DEVICE_NOT_FOUND', message: 'Pending device not found.' },
        });
      }

      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: approved.id,
        eventType: 'device.recovery_approved',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { label: approved.label, via: check.method },
      });

      const account = await ctx.repo.getAccount(principal.accountId);
      if (account) {
        await ctx.mailer.sendSecurityAlert({
          to: account.email,
          subject: `Device self-approved via recovery (${approved.label})`,
          summary: `Device "${approved.label}" was approved using your second-factor recovery credential. If this was not you, open Account & Devices immediately to revoke it.`,
        });
      }

      return reply.code(200).send({
        device: toPublicDevice(approved),
        deviceStatus: 'approved',
      });
    },
  );

  // T-6 remote revocation: revoke a device and terminate all its refresh families immediately.
  app.delete(
    '/v1/devices/:id',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsedParams = revokeParamsSchema.safeParse(request.params);
      if (!parsedParams.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_REQUEST', message: 'Invalid device id.' },
        });
      }

      const targetId = parsedParams.data.id;
      const revoked = await ctx.repo.revokeDevice(principal.accountId, targetId);
      if (!revoked) {
        return reply.code(404).send({
          error: { code: 'DEVICE_NOT_FOUND', message: 'Active device not found.' },
        });
      }

      await ctx.messenger?.endSessions(principal.accountId, targetId);
      await ctx.challenges.delete(deviceEnrollKey(principal.accountId, targetId));
      await clearAttempts(ctx.challenges, principal.accountId, targetId);
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'device.revoked',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { revokedDeviceId: targetId },
      });

      return reply.code(200).send({ ok: true });
    },
  );
}
