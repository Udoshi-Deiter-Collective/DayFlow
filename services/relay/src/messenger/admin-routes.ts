/** Messenger pages of the admin interface. Apart from admin/routes.ts, which is long enough. */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type AdminContext, type AuthenticatedAdmin, authenticateAdmin } from '../admin/auth.js';
import { hashClientIp } from '../auth/sessions.js';
import { newUlid } from '../crypto/ulid.js';
import type { MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, isPlainId, noStore, refuse } from './http.js';
import type { LifecycleStore } from './lifecycle-store.js';
import { AGE_BANDS } from './pair-rules.js';
import type { ReportChange, ReportStore } from './report-store.js';
import { openReport } from './reports.js';
import type { SafetyStore } from './safety-store.js';
import type { MessengerService } from './service.js';

/** Every route of this file. Hidden while the messenger is off. */
export const MESSENGER_ADMIN_ROUTES = [
  ['GET', '/v1/admin/messenger/age-band-reviews'],
  ['PUT', '/v1/admin/messenger/accounts/:accountId/age-band'],
  ['GET', '/v1/admin/messenger/reports'],
  ['POST', '/v1/admin/messenger/reports/:id/read'],
  ['POST', '/v1/admin/messenger/reports/:id/close'],
  ['PUT', '/v1/admin/messenger/reports/:id/hold'],
  ['POST', '/v1/admin/messenger/accounts/:accountId/messaging-off'],
  ['GET', '/v1/admin/messenger/health'],
] as const;

const REVIEWS_PER_PAGE = 100;
const bandBody = z.strictObject({ ageBand: z.enum(AGE_BANDS) });

const REPORTS_PER_PAGE = 100;
const MAX_HOLD_MS = 365 * 86_400_000;
const reportsQuery = z.strictObject({
  status: z.enum(['open', 'closed']).default('open'),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
const holdBody = z.strictObject({ until: z.iso.datetime().nullable() });
const UNVERIFIED =
  'The reporter chose these messages. Names, times and texts are the statement of the reporter. ' +
  'DayFlow has not checked them and cannot.';

/**
 * Who may see, open, close and hold reports. Every admin today, because there is only one kind
 * (D-32). The role for the owner of the report queue belongs here (H-6).
 */
export const canReadReports = (_admin: AuthenticatedAdmin): boolean => true;

export function registerMessengerAdminRoutes(
  app: FastifyInstance,
  ctx: AdminContext,
  messenger: {
    readonly service: Pick<MessengerService, 'kick'>;
    readonly config: Pick<MessengerConfig, 'internalUrl' | 'safety'>;
    readonly lifecycle: Pick<LifecycleStore, 'health'>;
    readonly safety: SafetyStore;
    readonly reports: ReportStore;
  } | null,
): void {
  if (messenger === null) {
    for (const [method, url] of MESSENGER_ADMIN_ROUTES) {
      app.route({ method, url, onRequest: [noStore, hideRoute], handler: hideRoute });
    }
    return;
  }
  const { service, safety, reports, config, lifecycle } = messenger;
  const options = (max: number) => ({
    onRequest: noStore,
    errorHandler: handleMessengerError,
    config: { rateLimit: { max, timeWindow: '1 minute' } },
  });

  const audit = (
    request: FastifyRequest,
    admin: AuthenticatedAdmin,
    entry: Pick<
      Parameters<AdminContext['adminRepo']['appendAdminAudit']>[0],
      'action' | 'targetType' | 'targetId' | 'details'
    >,
  ): Promise<void> =>
    ctx.adminRepo.appendAdminAudit({
      id: newUlid(),
      adminUsername: admin.username,
      sessionId: admin.sessionId,
      ipHash: hashClientIp(ctx.config, request.ip),
      ...entry,
    });

  app.get('/v1/admin/messenger/age-band-reviews', options(60), async (request, reply) => {
    const admin = await authenticateAdmin(ctx, request, reply);
    if (!admin) return reply;
    return { reviews: await safety.listBandReviews(REVIEWS_PER_PAGE) };
  });

  app.put<{ Params: { accountId: string } }>(
    '/v1/admin/messenger/accounts/:accountId/age-band',
    options(30),
    async (request, reply) => {
      const admin = await authenticateAdmin(ctx, request, reply);
      if (!admin) return reply;
      const body = bandBody.safeParse(request.body);
      if (!body.success) {
        return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
      }
      const { accountId } = request.params;
      const { ageBand } = body.data;
      const isSet =
        isPlainId(accountId) && (await safety.adminSetAgeBand(accountId, ageBand, admin.username));
      if (!isSet) return refuse(reply, 404, 'NOT_FOUND', 'Not found.');
      // Before the audit, which can fail: the band history has already recorded the admin.
      service.kick();
      await audit(request, admin, {
        action: 'messenger.age_band.set',
        targetType: 'account',
        targetId: accountId,
        details: { ageBand },
      });
      return { ok: true };
    },
  );

  // An account limit: messaging off and its sessions ended, until an admin sets the age band again.
  app.post<{ Params: { accountId: string } }>(
    '/v1/admin/messenger/accounts/:accountId/messaging-off',
    options(30),
    async (request, reply) => {
      const admin = await authenticateAdmin(ctx, request, reply);
      if (!admin) return reply;
      const { accountId } = request.params;
      const isOff = isPlainId(accountId) && (await safety.requireReview(accountId));
      if (!isOff) return refuse(reply, 404, 'NOT_FOUND', 'Not found.');
      service.kick();
      await audit(request, admin, {
        action: 'messenger.account.messaging_off',
        targetType: 'account',
        targetId: accountId,
        details: {},
      });
      return { ok: true };
    },
  );

  /** Whether Synapse answers. Nothing of the answer is used. */
  const isHomeserverUp = async (): Promise<boolean> => {
    try {
      const res = await fetch(`${config.internalUrl}/health`, {
        signal: AbortSignal.timeout(3000),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  // Counts, ages and limits only: no names, IDs or content.
  app.get('/v1/admin/messenger/health', options(60), async (request, reply) => {
    const admin = await authenticateAdmin(ctx, request, reply);
    if (!admin) return reply;
    const [counts, homeserverUp] = await Promise.all([lifecycle.health(), isHomeserverUp()]);
    return { homeserverUp, counts, limits: config.safety };
  });

  const reportReader = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<AuthenticatedAdmin | null> => {
    const admin = await authenticateAdmin(ctx, request, reply);
    if (!admin || canReadReports(admin)) return admin;
    refuse(reply, 403, 'FORBIDDEN', 'Your role does not include reports.');
    return null;
  };
  /** Beside the access record of the store, which is the one that counts. The ID only. */
  const auditReport = (
    request: FastifyRequest,
    admin: AuthenticatedAdmin,
    id: string,
    action: 'read' | ReportChange['action'],
  ): Promise<void> =>
    audit(request, admin, {
      action: `messenger.report.${action}`,
      targetType: 'messenger_report',
      targetId: id,
      details: {},
    });
  const changeReport = async (
    request: FastifyRequest,
    reply: FastifyReply,
    admin: AuthenticatedAdmin,
    change: ReportChange,
  ): Promise<unknown> => {
    const { id } = request.params as { readonly id: string };
    const isDone = isPlainId(id) && (await reports.update(id, change, admin));
    if (!isDone) return refuse(reply, 404, 'NOT_FOUND', 'Not found.');
    await auditReport(request, admin, id, change.action);
    return { ok: true };
  };

  app.get('/v1/admin/messenger/reports', options(60), async (request, reply) => {
    const admin = await reportReader(request, reply);
    if (!admin) return reply;
    const query = reportsQuery.safeParse(request.query);
    if (!query.success) {
      return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
    }
    const { status, offset } = query.data;
    // Who looked at the queue. Opening a report is recorded by the store as well.
    await audit(request, admin, {
      action: 'messenger.report.list',
      targetType: 'messenger_report',
      targetId: null,
      details: { status },
    });
    return {
      reports: await reports.list({
        isClosed: status === 'closed',
        limit: REPORTS_PER_PAGE,
        offset,
      }),
    };
  });

  // Not a GET: it leaves a record, so no cache or prefetch may repeat or skip it.
  app.post<{ Params: { id: string } }>(
    '/v1/admin/messenger/reports/:id/read',
    options(30),
    async (request, reply) => {
      const admin = await reportReader(request, reply);
      if (!admin) return reply;
      const { id } = request.params;
      const sealed = isPlainId(id) ? await reports.read(id, admin) : null;
      if (sealed === null) return refuse(reply, 404, 'NOT_FOUND', 'Not found.');
      // Before the content is even decrypted. If this fails, the request does too.
      await auditReport(request, admin, id, 'read');
      const report: unknown = JSON.parse(
        openReport(ctx.config.masterKey, id, sealed).toString('utf8'),
      );
      return { report, isVerified: false, notice: UNVERIFIED };
    },
  );

  app.post('/v1/admin/messenger/reports/:id/close', options(30), async (request, reply) => {
    const admin = await reportReader(request, reply);
    return admin ? changeReport(request, reply, admin, { action: 'close' }) : reply;
  });

  app.put('/v1/admin/messenger/reports/:id/hold', options(30), async (request, reply) => {
    const admin = await reportReader(request, reply);
    if (!admin) return reply;
    const body = holdBody.safeParse(request.body);
    const until = body.data?.until ?? null;
    const lengthMs = until === null ? null : Date.parse(until) - Date.now();
    if (!body.success || (lengthMs !== null && !(lengthMs > 0 && lengthMs <= MAX_HOLD_MS))) {
      return refuse(
        reply,
        400,
        'INVALID_REQUEST',
        'Give the end of the hold as a time within the next 365 days, or null to release it.',
      );
    }
    return changeReport(
      request,
      reply,
      admin,
      until === null ? { action: 'release' } : { action: 'hold', until },
    );
  });
}
