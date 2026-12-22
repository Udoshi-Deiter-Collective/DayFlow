import { DF_TUNE_V1_MAX_LEN, DF_TUNE_V1_PREFIX, decodeTuningCode } from '@dayflow/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest, hashClientIp } from '../auth/sessions.js';
import { decryptSecret, encryptSecret, unwrapDek } from '../crypto/envelope.js';
import { newUlid } from '../crypto/ulid.js';

const COMPACT_ALPHA_TUNE_RE = /^DF-TUNE-v1(?:::[A-Z0-9-]{2,24}){1,16}$/;
const CLOCK_HH_MM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const LOCALE_PROVIDER_KEY = 'user_locale';
const LOCALE_PURPOSE = 'user-locale-v1';

const workspaceLocaleSchema = z.object({
  id: z.string().trim().min(1).max(80),
  presetKey: z.enum(['nyc', 'chicago', 'sf']).nullable(),
  name: z.string().trim().min(1).max(80),
  admin1: z.string().trim().max(80).optional(),
  country: z.string().trim().max(80).optional(),
  countryCode: z.string().trim().max(8).optional(),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  timezone: z.string().trim().max(64).optional(),
});

const putLocaleBodySchema = z.object({
  locale: workspaceLocaleSchema,
  units: z.enum(['auto', 'imperial', 'metric']).default('auto'),
  updatedAt: z.number().int().positive().optional(),
});

interface StoredLocaleEnvelope {
  readonly locale: z.infer<typeof workspaceLocaleSchema>;
  readonly units: 'auto' | 'imperial' | 'metric';
  readonly updatedAt: number;
}

export function isValidTuningCode(code: string): boolean {
  if (!code.startsWith(DF_TUNE_V1_PREFIX) || code.length > DF_TUNE_V1_MAX_LEN) {
    return false;
  }
  // Compact Alpha token format (DF-TUNE-v1::PRE-ORIENT::...)
  if (code.startsWith('DF-TUNE-v1::')) {
    return code.length <= 256 && COMPACT_ALPHA_TUNE_RE.test(code);
  }
  // Canonical Phase 4/5 JSON codec format validated strictly by @dayflow/core
  return decodeTuningCode(code).ok;
}

const putPreferencesBodySchema = z.object({
  uiMode: z.enum(['simple', 'advanced']),
  tuningCode: z
    .string()
    .trim()
    .min(12)
    .max(DF_TUNE_V1_MAX_LEN)
    .refine(isValidTuningCode, 'Invalid DF-TUNE-v1 tuning code'),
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

  // Full structured locale + weather units (envelope-encrypted per account, zero DB migration).
  app.get(
    '/v1/preferences/locale',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const account = await ctx.repo.getAccount(principal.accountId);
      if (!account) {
        return reply.code(200).send({ locale: null, units: null, updatedAt: null });
      }
      const record = await ctx.repo.getOAuthToken(principal.accountId, LOCALE_PROVIDER_KEY);
      if (!record) {
        return reply.code(200).send({ locale: null, units: null, updatedAt: null });
      }
      try {
        const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, principal.accountId);
        const plain = decryptSecret(dek, record.ciphertext, principal.accountId, LOCALE_PURPOSE);
        const stored = JSON.parse(plain.toString('utf8')) as Partial<StoredLocaleEnvelope>;
        const validated = putLocaleBodySchema.safeParse(stored);
        if (!validated.success) {
          return reply.code(200).send({ locale: null, units: null, updatedAt: null });
        }
        return reply.code(200).send({
          locale: validated.data.locale,
          units: validated.data.units,
          updatedAt: validated.data.updatedAt ?? Date.parse(record.updatedAt) ?? Date.now(),
        });
      } catch {
        return reply.code(200).send({ locale: null, units: null, updatedAt: null });
      }
    },
  );

  app.put(
    '/v1/preferences/locale',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = putLocaleBodySchema.safeParse(request.body);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        return reply.code(400).send({
          error: {
            code: 'INVALID_LOCALE',
            message: first?.message ?? 'Invalid location payload.',
          },
        });
      }

      const account = await ctx.repo.getAccount(principal.accountId);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      const envelope: StoredLocaleEnvelope = {
        locale: parsed.data.locale,
        units: parsed.data.units,
        updatedAt: parsed.data.updatedAt ?? Date.now(),
      };
      const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, principal.accountId);
      const ciphertext = encryptSecret(
        dek,
        Buffer.from(JSON.stringify(envelope), 'utf8'),
        principal.accountId,
        LOCALE_PURPOSE,
      );
      await ctx.repo.upsertOAuthToken(principal.accountId, {
        provider: LOCALE_PROVIDER_KEY,
        ciphertext,
        scopes: ['locale'],
      });

      // Mirror a clean display city label onto account_preferences so Admin & /v1/preferences match.
      const existingPrefs = await ctx.repo.getPreferences(principal.accountId);
      const cityLabel = (parsed.data.locale.presetKey ?? parsed.data.locale.name).slice(0, 48);
      if (existingPrefs.city !== cityLabel) {
        await ctx.repo.upsertPreferences(principal.accountId, {
          uiMode: existingPrefs.uiMode,
          tuningCode: existingPrefs.tuningCode,
          alertPreset: existingPrefs.alertPreset,
          alertLimit: existingPrefs.alertLimit,
          quietEnabled: existingPrefs.quietEnabled,
          quietStart: existingPrefs.quietStart,
          quietEnd: existingPrefs.quietEnd,
          city: cityLabel,
          selectedInterests: existingPrefs.selectedInterests,
          onboardingDoneAt: existingPrefs.onboardingDoneAt,
        });
      }

      return reply.code(200).send(envelope);
    },
  );
}
