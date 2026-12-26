import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  type AuthContext,
  authenticateRequest,
  hashClientIp,
  toPublicAccount,
  toPublicDevice,
} from '../auth/sessions.js';
import { newUlid } from '../crypto/ulid.js';

const DELETION_GRACE_DAYS = 30;
const DELETION_GRACE_MS = DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000;

const updateAccountBodySchema = z.object({
  displayName: z.string().trim().min(1).max(40),
});

export function registerAccountRoutes(app: FastifyInstance, ctx: AuthContext): void {
  app.get(
    '/v1/account',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const [account, identities, passkeys, totp] = await Promise.all([
        ctx.repo.getAccount(principal.accountId),
        ctx.repo.listOAuthIdentities(principal.accountId),
        ctx.repo.listPasskeys(principal.accountId),
        ctx.repo.getTotpFactor(principal.accountId),
      ]);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      return reply.code(200).send({
        account: toPublicAccount(account, ctx.config),
        identities: identities.map((i) => ({
          id: i.id,
          provider: i.provider,
          providerEmail: i.providerEmail,
          emailVerified: i.emailVerified,
          createdAt: i.createdAt,
        })),
        passkeys: passkeys.map((pk) => ({
          id: pk.id,
          label: pk.label,
          deviceType: pk.deviceType,
          backedUp: pk.backedUp,
          lastUsedAt: pk.lastUsedAt,
          createdAt: pk.createdAt,
        })),
        totpEnabled: totp?.verifiedAt !== null && totp !== null,
        totpRecoveryCodesRemaining: totp?.verifiedAt ? totp.recoveryHashes.length : 0,
      });
    },
  );

  app.patch(
    '/v1/account',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = updateAccountBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_DISPLAY_NAME',
            message: 'Display name must be between 1 and 40 characters.',
          },
        });
      }

      const updated = await ctx.repo.updateDisplayName(
        principal.accountId,
        parsed.data.displayName,
      );
      if (!updated) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'account.updated',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { field: 'displayName' },
      });

      return reply.code(200).send({ account: toPublicAccount(updated, ctx.config) });
    },
  );

  app.get(
    '/v1/account/audit',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const events = await ctx.repo.listAuditEvents(principal.accountId, 50);
      return reply.code(200).send({
        events: events.map((e) => ({
          id: e.id,
          deviceId: e.deviceId,
          eventType: e.eventType,
          metadata: e.metadata,
          createdAt: e.createdAt,
        })),
      });
    },
  );

  app.post(
    '/v1/account/export',
    { config: { rateLimit: { max: 10, timeWindow: '1 day' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const [account, identities, passkeys, totp, devices, preferences, auditEvents] =
        await Promise.all([
          ctx.repo.getAccount(principal.accountId),
          ctx.repo.listOAuthIdentities(principal.accountId),
          ctx.repo.listPasskeys(principal.accountId),
          ctx.repo.getTotpFactor(principal.accountId),
          ctx.repo.listDevices(principal.accountId),
          ctx.repo.getPreferences(principal.accountId),
          ctx.repo.listAuditEvents(principal.accountId, 500),
        ]);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'account.exported',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: {},
      });

      const messenger = await ctx.messengerExport?.(principal.accountId);

      reply.header('content-disposition', 'attachment; filename="dayflow-account-export.json"');
      return reply.code(200).send({
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        account: toPublicAccount(account, ctx.config),
        identities: identities.map((i) => ({
          id: i.id,
          provider: i.provider,
          providerEmail: i.providerEmail,
          emailVerified: i.emailVerified,
          createdAt: i.createdAt,
        })),
        passkeys: passkeys.map((pk) => ({
          id: pk.id,
          label: pk.label,
          deviceType: pk.deviceType,
          backedUp: pk.backedUp,
          lastUsedAt: pk.lastUsedAt,
          createdAt: pk.createdAt,
        })),
        totpEnabled: totp?.verifiedAt !== null && totp !== null,
        devices: devices.map(toPublicDevice),
        preferences,
        ...(messenger ? { messenger } : {}),
        auditEvents: auditEvents.map((e) => ({
          id: e.id,
          deviceId: e.deviceId,
          eventType: e.eventType,
          metadata: e.metadata,
          createdAt: e.createdAt,
        })),
      });
    },
  );

  app.delete(
    '/v1/account',
    { config: { rateLimit: { max: 5, timeWindow: '1 day' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const scheduledFor = new Date(Date.now() + DELETION_GRACE_MS);
      const updated = await ctx.repo.requestAccountDeletion(principal.accountId, scheduledFor);
      if (!updated) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      await ctx.messenger?.endSessions(principal.accountId);
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'account.deletion_requested',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { scheduledFor: scheduledFor.toISOString() },
      });

      await ctx.mailer.sendSecurityAlert({
        to: updated.email,
        subject: 'Account deletion scheduled (30-day grace period)',
        summary: `Your DayFlow account is scheduled for permanent deletion on ${scheduledFor.toISOString().slice(0, 10)}. You can sign in and cancel deletion anytime during the next 30 days.`,
      });

      return reply.code(200).send({
        account: toPublicAccount(updated, ctx.config),
        graceWindowDays: DELETION_GRACE_DAYS,
      });
    },
  );

  app.post(
    '/v1/account/delete/cancel',
    { config: { rateLimit: { max: 10, timeWindow: '1 day' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const updated = await ctx.repo.cancelAccountDeletion(principal.accountId);
      if (!updated) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'account.deletion_cancelled',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: {},
      });

      return reply.code(200).send({ account: toPublicAccount(updated, ctx.config) });
    },
  );
}
