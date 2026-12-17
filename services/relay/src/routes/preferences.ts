import { decodeTuningCode, WH_TUNE_V1_MAX_LEN, WH_TUNE_V1_PREFIX } from '@widgethub/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest, hashClientIp } from '../auth/sessions.js';
import { newUlid } from '../crypto/ulid.js';

const COMPACT_ALPHA_TUNE_RE = /^WH-TUNE-v1(?:::[A-Z0-9-]{2,24}){1,16}$/;
const CLOCK_HH_MM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function isValidTuningCode(code: string): boolean {
  if (!code.startsWith(WH_TUNE_V1_PREFIX) || code.length > WH_TUNE_V1_MAX_LEN) {
    return false;
  }
  // Compact Alpha token format (WH-TUNE-v1::PRE-ORIENT::...)
  if (code.startsWith('WH-TUNE-v1::')) {
    return code.length <= 256 && COMPACT_ALPHA_TUNE_RE.test(code);
  }
  // Canonical Phase 4/5 JSON codec format validated strictly by @widgethub/core
  return decodeTuningCode(code).ok;
}

const putPreferencesBodySchema = z.object({
  uiMode: z.enum(['simple', 'advanced']),
  tuningCode: z
    .string()
    .trim()
    .min(12)
    .max(WH_TUNE_V1_MAX_LEN)
    .refine(isValidTuningCode, 'Invalid WH-TUNE-v1 tuning code'),
  alertPreset: z.enum(['emergencies', 'important', 'keep_me_posted']),
  alertLimit: z.number().int().min(1).max(10),
  quietEnabled: z.boolean(),
  quietStart: z.string().regex(CLOCK_HH_MM_RE, 'quietStart must be HH:MM'),
  quietEnd: z.string().regex(CLOCK_HH_MM_RE, 'quietEnd must be HH:MM'),
  city: z.string().trim().min(1).max(48),
  selectedInterests: z.array(z.string().trim().min(1).max(40)).max(24),
  onboardingDone: z.boolean().optional(),
});

export function registerPreferencesRoutes(app: FastifyInstance, ctx: AuthContext): void {
  app.get(
    '/v1/preferences',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const preferences = await ctx.repo.getPreferences(principal.accountId);
      return reply.code(200).send({ preferences });
    },
  );

  app.put(
    '/v1/preferences',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = putPreferencesBodySchema.safeParse(request.body);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        return reply.code(400).send({
          error: {
            code: 'INVALID_PREFERENCES',
            message: first?.message ?? 'Invalid preferences payload.',
          },
        });
      }

      const d = parsed.data;
      const saved = await ctx.repo.upsertPreferences(principal.accountId, {
        uiMode: d.uiMode,
        tuningCode: d.tuningCode,
        alertPreset: d.alertPreset,
        alertLimit: d.alertLimit,
        quietEnabled: d.quietEnabled,
        quietStart: d.quietStart,
        quietEnd: d.quietEnd,
        city: d.city,
        selectedInterests: [...new Set(d.selectedInterests)],
        onboardingDoneAt: d.onboardingDone ? new Date().toISOString() : null,
      });

      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'preferences.updated',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: { uiMode: saved.uiMode, alertPreset: saved.alertPreset, city: saved.city },
      });

      return reply.code(200).send({ preferences: saved });
    },
  );
}
