import { encodeTuningCode, type TuningProfile } from '@dayflow/core';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { computeTotpAtStep } from '../crypto/totp.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';

function extractCookie(setCookie: string | string[] | undefined, name: string): string | null {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const item of list) {
    if (item.startsWith(`${name}=`)) return item.slice(name.length + 1).split(';')[0] ?? null;
  }
  return null;
}

describe('Slice 4 — DF-141 devices, T-6 revocation, account lifecycle, and preferences', () => {
  async function createHarness() {
    const config = loadConfig(makeValidTestEnv());
    const repo = createMemoryRepository();
    const challenges = createMemoryChallengeStore();
    const mailer = createMemoryMailer();
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges,
      mailer,
    });
    return { app, repo, challenges, mailer };
  }

  async function loginEmailDevice(
    app: Awaited<ReturnType<typeof buildServer>>,
    mailer: ReturnType<typeof createMemoryMailer>,
    email: string,
    deviceLabel: string,
  ) {
    const start = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/start',
      payload: { email, deviceLabel },
    });
    const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
    const verify = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/verify',
      payload: { challengeId: start.json().challengeId, code, deviceLabel },
    });
    return {
      statusCode: verify.statusCode,
      body: verify.json() as {
        accessToken: string;
        account: { id: string; email: string; displayName: string };
        device: { id: string; label: string; approvalStatus: string };
        deviceStatus: string;
        verificationCode?: string;
      },
      refreshCookie: extractCookie(verify.headers['set-cookie'], 'df_refresh') ?? '',
    };
  }

  it('enforces DF-141 second-device approval and T-6 immediate remote revocation', async () => {
    const { app, mailer } = await createHarness();
    try {
      // Device 1 auto-approved
      const dev1 = await loginEmailDevice(app, mailer, 'wh141@example.com', 'Desktop Chrome');
      expect(dev1.body.deviceStatus).toBe('approved');
      expect(dev1.body.verificationCode).toBeUndefined();

      // Device 2 starts pending with 6-digit approval code
      const dev2 = await loginEmailDevice(app, mailer, 'wh141@example.com', 'Phone Safari');
      expect(dev2.body.deviceStatus).toBe('pending_approval');
      expect(dev2.body.verificationCode).toMatch(/^\d{3}-\d{3}$/);

      // Device 2 is blocked from account & preference endpoints while pending
      const blockedPrefs = await app.inject({
        method: 'GET',
        url: '/v1/preferences',
        headers: { authorization: `Bearer ${dev2.body.accessToken}` },
      });
      expect(blockedPrefs.statusCode).toBe(403);
      expect(blockedPrefs.json().error.code).toBe('DEVICE_PENDING_APPROVAL');

      const blockedAccount = await app.inject({
        method: 'GET',
        url: '/v1/account',
        headers: { authorization: `Bearer ${dev2.body.accessToken}` },
      });
      expect(blockedAccount.statusCode).toBe(403);

      // Device 2 CAN poll /v1/devices/status and see its pending code
      const statusPending = await app.inject({
        method: 'GET',
        url: '/v1/devices/status',
        headers: { authorization: `Bearer ${dev2.body.accessToken}` },
      });
      expect(statusPending.statusCode).toBe(200);
      expect(statusPending.json().deviceStatus).toBe('pending_approval');
      expect(statusPending.json().verificationCode).toBe(dev2.body.verificationCode);

      // Wrong approval code from Device 1 fails
      const wrongApprove = await app.inject({
        method: 'POST',
        url: '/v1/devices/approve',
        headers: { authorization: `Bearer ${dev1.body.accessToken}` },
        payload: {
          deviceId: dev2.body.device.id,
          verificationCode: dev2.body.verificationCode === '000-000' ? '999-999' : '000-000',
        },
      });
      expect(wrongApprove.statusCode).toBe(401);

      // Correct approval code from Device 1 approves Device 2
      const okApprove = await app.inject({
        method: 'POST',
        url: '/v1/devices/approve',
        headers: { authorization: `Bearer ${dev1.body.accessToken}` },
        payload: {
          deviceId: dev2.body.device.id,
          verificationCode: dev2.body.verificationCode,
        },
      });
      expect(okApprove.statusCode).toBe(200);
      expect(okApprove.json().device.approvalStatus).toBe('approved');

      // Device 2 refreshes and now accesses /v1/preferences cleanly
      const dev2Refreshed = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${dev2.refreshCookie}` },
      });
      expect(dev2Refreshed.statusCode).toBe(200);
      expect(dev2Refreshed.json().deviceStatus).toBe('approved');
      const dev2NewToken = dev2Refreshed.json().accessToken as string;
      const dev2NewCookie = extractCookie(dev2Refreshed.headers['set-cookie'], 'df_refresh') ?? '';

      const allowedPrefs = await app.inject({
        method: 'GET',
        url: '/v1/preferences',
        headers: { authorization: `Bearer ${dev2NewToken}` },
      });
      expect(allowedPrefs.statusCode).toBe(200);

      // T-6 remote revocation: Device 1 revokes Device 2 -> immediate 401 on JWT and refresh
      const revokeRes = await app.inject({
        method: 'DELETE',
        url: `/v1/devices/${dev2.body.device.id}`,
        headers: { authorization: `Bearer ${dev1.body.accessToken}` },
      });
      expect(revokeRes.statusCode).toBe(200);

      const dev2AfterJwt = await app.inject({
        method: 'GET',
        url: '/v1/preferences',
        headers: { authorization: `Bearer ${dev2NewToken}` },
      });
      expect(dev2AfterJwt.statusCode).toBe(401);
      expect(dev2AfterJwt.json().error.code).toBe('DEVICE_REVOKED');

      const dev2AfterRefresh = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${dev2NewCookie}` },
      });
      expect(dev2AfterRefresh.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('supports last-device-lost recovery via TOTP recovery code', async () => {
    const { app, mailer } = await createHarness();
    try {
      const dev1 = await loginEmailDevice(app, mailer, 'recover@example.com', 'Lost Laptop');

      // Enroll & verify TOTP on Device 1
      const enroll = await app.inject({
        method: 'POST',
        url: '/v1/auth/totp/enroll',
        headers: { authorization: `Bearer ${dev1.body.accessToken}` },
      });
      const { secret, recoveryCodes } = enroll.json() as {
        secret: string;
        recoveryCodes: string[];
      };
      const code = computeTotpAtStep(secret, Math.floor(Date.now() / 30_000));
      await app.inject({
        method: 'POST',
        url: '/v1/auth/totp/verify',
        headers: { authorization: `Bearer ${dev1.body.accessToken}` },
        payload: { code },
      });

      // Replacement device signs in as pending, then self-recovers with a recovery code
      const dev2 = await loginEmailDevice(app, mailer, 'recover@example.com', 'Replacement Laptop');
      expect(dev2.body.deviceStatus).toBe('pending_approval');

      const recoverRes = await app.inject({
        method: 'POST',
        url: '/v1/devices/recover',
        headers: { authorization: `Bearer ${dev2.body.accessToken}` },
        payload: { code: recoveryCodes[0] },
      });
      expect(recoverRes.statusCode).toBe(200);
      expect(recoverRes.json().deviceStatus).toBe('approved');
      expect(
        mailer.sent.some((m) => m.kind === 'security_alert' && /recovery/i.test(m.subject ?? '')),
      ).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('supports account profile, audit log, data export, 30-day soft delete + cancel, and strict preferences validation', async () => {
    const { app, mailer } = await createHarness();
    try {
      const dev1 = await loginEmailDevice(app, mailer, 'owner@example.com', 'Studio Desktop');
      const authHeader = { authorization: `Bearer ${dev1.body.accessToken}` };

      // Update display name
      const patchRes = await app.inject({
        method: 'PATCH',
        url: '/v1/account',
        headers: authHeader,
        payload: { displayName: 'Samira' },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json().account.displayName).toBe('Samira');

      // Save Alpha compact tuning code
      const putAlpha = await app.inject({
        method: 'PUT',
        url: '/v1/preferences',
        headers: authHeader,
        payload: {
          uiMode: 'advanced',
          tuningCode: 'DF-TUNE-v1::PRE-FOCUSED::DEP-BRIEF::HL-48H::DIV-40::CAP-3',
          alertPreset: 'emergencies',
          alertLimit: 2,
          quietEnabled: true,
          quietStart: '22:30',
          quietEnd: '06:30',
          city: 'sf',
          selectedInterests: ['Space', 'Fintech', 'Music'],
          onboardingDone: true,
        },
      });
      expect(putAlpha.statusCode).toBe(200);
      expect(putAlpha.json().preferences.city).toBe('sf');
      expect(putAlpha.json().preferences.onboardingDoneAt).toBeTruthy();

      // Save canonical @dayflow/core DF-TUNE-v1 JSON codec string
      const sampleProfile: TuningProfile = {
        schemaVersion: 1,
        profileId: 'p-local-1',
        disclosureLevel: 'L1',
        activePreset: 'orient',
        salienceOffsets: { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 },
        intake: {
          halfLifeHours: 72,
          diversityFloorPct: 50,
          indieBias: 50,
          dropCap: 5,
          calmHeadlines: true,
          scrollFriction: 'mindful_gate',
          intentionalGate: {
            enabled: false,
            gatedSourceIds: [],
            releaseCondition: 'manual_release',
          },
        },
        attention: {
          density: 'comfortable',
          bandwidth: 'brief_2m',
          horizonLens: 'intraday',
          sensory: 'still',
          interruptPreset: 'emergencies_only',
          refreshMultiplier: 1,
          attentionBudgetMin: 15,
          privacyCurtainActive: false,
          essentialOnlyActive: false,
          rapidKeyboardTriage: false,
        },
        chronotype: 'late',
        schedule: [],
        aiAutonomy: 'suggest',
        lockedKnobs: [],
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const coreCode = encodeTuningCode(sampleProfile);
      const putCore = await app.inject({
        method: 'PUT',
        url: '/v1/preferences',
        headers: authHeader,
        payload: {
          uiMode: 'simple',
          tuningCode: coreCode,
          alertPreset: 'important',
          alertLimit: 5,
          quietEnabled: true,
          quietStart: '22:00',
          quietEnd: '07:00',
          city: 'nyc',
          selectedInterests: ['Music'],
        },
      });
      expect(putCore.statusCode).toBe(200);
      expect(putCore.json().preferences.tuningCode).toBe(coreCode);

      // Reject tampered/invalid tuning code
      const badTune = await app.inject({
        method: 'PUT',
        url: '/v1/preferences',
        headers: authHeader,
        payload: {
          uiMode: 'simple',
          tuningCode: 'NOT-A-VALID-CODE-WITH-PII-user@example.com',
          alertPreset: 'important',
          alertLimit: 5,
          quietEnabled: true,
          quietStart: '22:00',
          quietEnd: '07:00',
          city: 'nyc',
          selectedInterests: [],
        },
      });
      expect(badTune.statusCode).toBe(400);
      expect(badTune.json().error.code).toBe('INVALID_PREFERENCES');

      // Export data (never leaks wrappedDek)
      const exportRes = await app.inject({
        method: 'POST',
        url: '/v1/account/export',
        headers: authHeader,
      });
      expect(exportRes.statusCode).toBe(200);
      expect(exportRes.headers['content-disposition']).toContain('dayflow-account-export.json');
      const exported = exportRes.json();
      expect(exported.account.displayName).toBe('Samira');
      expect(exported.devices).toHaveLength(1);
      expect(exported.preferences.tuningCode).toBe(coreCode);
      expect(JSON.stringify(exported)).not.toContain('wrappedDek');

      // Soft delete + cancel
      const delRes = await app.inject({
        method: 'DELETE',
        url: '/v1/account',
        headers: authHeader,
      });
      expect(delRes.statusCode).toBe(200);
      expect(delRes.json().graceWindowDays).toBe(30);
      expect(delRes.json().account.deletionScheduledFor).toBeTruthy();

      const cancelRes = await app.inject({
        method: 'POST',
        url: '/v1/account/delete/cancel',
        headers: authHeader,
      });
      expect(cancelRes.statusCode).toBe(200);
      expect(cancelRes.json().account.deletionScheduledFor).toBeNull();

      // Audit log captures the lifecycle
      const auditRes = await app.inject({
        method: 'GET',
        url: '/v1/account/audit',
        headers: authHeader,
      });
      expect(auditRes.statusCode).toBe(200);
      const types = (auditRes.json().events as { eventType: string }[]).map((e) => e.eventType);
      expect(types).toContain('account.updated');
      expect(types).toContain('preferences.updated');
      expect(types).toContain('account.exported');
      expect(types).toContain('account.deletion_requested');
      expect(types).toContain('account.deletion_cancelled');

      // Structured locale persistence (envelope-encrypted + mirrored to account_preferences.city)
      const initialLocale = await app.inject({
        method: 'GET',
        url: '/v1/preferences/locale',
        headers: authHeader,
      });
      expect(initialLocale.statusCode).toBe(200);
      expect(initialLocale.json()).toEqual({ locale: null, units: null, updatedAt: null });

      const putLocale = await app.inject({
        method: 'PUT',
        url: '/v1/preferences/locale',
        headers: authHeader,
        payload: {
          locale: {
            id: 'geo:30.27,-97.74',
            presetKey: null,
            name: 'Austin',
            admin1: 'Texas',
            country: 'United States',
            countryCode: 'US',
            latitude: 30.27,
            longitude: -97.74,
            timezone: 'America/Chicago',
          },
          units: 'imperial',
          updatedAt: 1_780_000_000_000,
        },
      });
      expect(putLocale.statusCode).toBe(200);
      expect(putLocale.json().locale.name).toBe('Austin');

      const fetchedLocale = await app.inject({
        method: 'GET',
        url: '/v1/preferences/locale',
        headers: authHeader,
      });
      expect(fetchedLocale.statusCode).toBe(200);
      expect(fetchedLocale.json()).toMatchObject({
        locale: { id: 'geo:30.27,-97.74', name: 'Austin', latitude: 30.27, longitude: -97.74 },
        units: 'imperial',
        updatedAt: 1_780_000_000_000,
      });

      const prefsAfterLocale = await app.inject({
        method: 'GET',
        url: '/v1/preferences',
        headers: authHeader,
      });
      expect(prefsAfterLocale.statusCode).toBe(200);
      expect(prefsAfterLocale.json().preferences.city).toBe('Austin');
    } finally {
      await app.close();
    }
  });
});
