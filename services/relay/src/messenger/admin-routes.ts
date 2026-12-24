/** Messenger pages of the admin interface. Apart from admin/routes.ts, which is long enough. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AdminContext, authenticateAdmin } from '../admin/auth.js';
import { hashClientIp } from '../auth/sessions.js';
import { newUlid } from '../crypto/ulid.js';
import { handleMessengerError, hideRoute, isPlainId, noStore, refuse } from './http.js';
import { AGE_BANDS } from './pair-rules.js';
import type { SafetyStore } from './safety-store.js';
import type { MessengerService } from './service.js';

/** Every route of this file. Hidden while the messenger is off. */
export const MESSENGER_ADMIN_ROUTES = [
  ['GET', '/v1/admin/messenger/age-band-reviews'],
  ['PUT', '/v1/admin/messenger/accounts/:accountId/age-band'],
] as const;

const REVIEWS_PER_PAGE = 100;
const bandBody = z.strictObject({ ageBand: z.enum(AGE_BANDS) });

export function registerMessengerAdminRoutes(
  app: FastifyInstance,
  ctx: AdminContext,
  messenger: {
    readonly service: Pick<MessengerService, 'kick'>;
    readonly safety: SafetyStore;
  } | null,
): void {
  if (messenger === null) {
    for (const [method, url] of MESSENGER_ADMIN_ROUTES) {
      app.route({ method, url, onRequest: [noStore, hideRoute], handler: hideRoute });
    }
    return;
  }
  const { service, safety } = messenger;
  const options = (max: number) => ({
    onRequest: noStore,
    errorHandler: handleMessengerError,
    config: { rateLimit: { max, timeWindow: '1 minute' } },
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
      await ctx.adminRepo.appendAdminAudit({
        id: newUlid(),
        adminUsername: admin.username,
        sessionId: admin.sessionId,
        action: 'messenger.age_band.set',
        targetType: 'account',
        targetId: accountId,
        details: { ageBand },
        ipHash: hashClientIp(ctx.config, request.ip),
      });
      return { ok: true };
    },
  );
}
