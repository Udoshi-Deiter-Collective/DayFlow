import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryAdminRepository } from '../db/admin-repository.js';
import { createMemoryRelayStore, createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import { ADMIN_SESSION_COOKIE, hashAdminPassword, verifyAdminPassword } from './auth.js';

const MIGRATION_004 = readFileSync(
  fileURLToPath(new URL('../db/migrations/004_admin_and_telemetry.sql', import.meta.url)),
  'utf8',
);

function extractCookie(
  setCookieHeader: string | string[] | undefined,
  name: string,
): string | null {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const raw of list) {
    const first = raw.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0 && first.slice(0, eq).trim() === name) {
      return first.slice(eq + 1).trim();
    }
  }
  return null;
}

describe('004_admin_and_telemetry.sql invariants', () => {
  it('pins search_path and revokes PUBLIC on every SECURITY DEFINER admin helper', () => {
    const definerCount = MIGRATION_004.match(/^\s*SECURITY DEFINER\s*$/gm)?.length ?? 0;
    const pinnedCount =
      MIGRATION_004.match(/^\s*SET search_path = public, pg_temp\s*$/gm)?.length ?? 0;
    const revokeCount = MIGRATION_004.match(/^REVOKE ALL ON FUNCTION admin_/gm)?.length ?? 0;
    expect(definerCount).toBeGreaterThanOrEqual(11);
    expect(pinnedCount).toBe(definerCount);
    expect(revokeCount).toBe(definerCount);
  });
});

describe('Admin superuser authentication, telemetry, governance & user management', () => {
  it('hashes and verifies superuser passwords with scrypt in constant time', () => {
    const hash = hashAdminPassword('Str0ng!AdminPass');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(verifyAdminPassword('Str0ng!AdminPass', hash)).toBe(true);
    expect(verifyAdminPassword('wrong-password', hash)).toBe(false);
    expect(verifyAdminPassword('sysadmin', 'corrupt-hash')).toBe(false);
  });

  it('authenticates only admin/sysadmin, enforces lockout, rotates password, and manages sessions', async () => {
    const config = loadConfig(makeValidTestEnv());
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    // Unauthenticated access blocked
    const unauth = await app.inject({ method: 'GET', url: '/v1/admin/overview' });
    expect(unauth.statusCode).toBe(401);

    // Wrong credentials fail and lock out after 5 attempts
    for (let i = 0; i < 5; i += 1) {
      const bad = await app.inject({
        method: 'POST',
        url: '/v1/admin/auth/login',
        remoteAddress: '10.0.0.42',
        payload: { username: 'admin', password: 'wrong' },
      });
      expect(bad.statusCode).toBe(401);
    }
    const locked = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      remoteAddress: '10.0.0.42',
      payload: { username: 'admin', password: 'sysadmin' },
    });
    expect(locked.statusCode).toBe(429);
    expect(locked.json().error.code).toBe('ADMIN_LOCKED_OUT');

    // Valid superuser login from clean IP succeeds
    const login = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      remoteAddress: '10.0.0.99',
      payload: { username: 'admin', password: 'sysadmin' },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().admin.username).toBe('admin');
    const cookieVal = extractCookie(login.headers['set-cookie'], ADMIN_SESSION_COOKIE);
    expect(cookieVal).toBeTruthy();
    const cookieHeader = `${ADMIN_SESSION_COOKIE}=${cookieVal}`;

    // Verify /me and session listing
    const me = await app.inject({
      method: 'GET',
      url: '/v1/admin/auth/me',
      headers: { cookie: cookieHeader },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().admin.role).toBe('superuser');

    const sessions = await app.inject({
      method: 'GET',
      url: '/v1/admin/auth/sessions',
      headers: { cookie: cookieHeader },
    });
    expect(sessions.statusCode).toBe(200);
    expect(sessions.json().sessions).toHaveLength(1);

    // Rotate password
    const pwRes = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/password',
      headers: { cookie: cookieHeader },
      payload: { currentPassword: 'sysadmin', newPassword: 'NewSuperPassword99!' },
    });
    expect(pwRes.statusCode).toBe(200);

    // Old password rejected, new password accepted
    const oldFail = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      remoteAddress: '10.0.0.100',
      payload: { username: 'admin', password: 'sysadmin' },
    });
    expect(oldFail.statusCode).toBe(401);

    const newOk = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      remoteAddress: '10.0.0.101',
      payload: { username: 'admin', password: 'NewSuperPassword99!' },
    });
    expect(newOk.statusCode).toBe(200);

    // Logout revokes cookie session
    await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/logout',
      headers: { cookie: cookieHeader },
    });
    const afterLogout = await app.inject({
      method: 'GET',
      url: '/v1/admin/auth/me',
      headers: { cookie: cookieHeader },
    });
    expect(afterLogout.statusCode).toBe(200);
    expect(afterLogout.json().authenticated).toBe(false);

    const afterLogoutProtected = await app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { cookie: cookieHeader },
    });
    expect(afterLogoutProtected.statusCode).toBe(401);

    await app.close();
  });

  it('captures end-to-end user HTTP, client beacon, and AI telemetry, enforces user suspension & maintenance mode, and exports logs', async () => {
    const mailer = createMemoryMailer();
    const config = loadConfig(
      makeValidTestEnv({
        DAYFLOW_AI_PROVIDER: 'openai',
        OPENAI_API_KEY: 'test-openai-key-value',
      }),
    );
    const app = await buildServer({
      config,
      mailer,
      checkDb: async () => true,
      checkRedis: async () => true,
      assistantFetch: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    reply: 'Here is your weather brief.',
                    spoken: 'Here is your weather brief.',
                    actions: [{ type: 'open_brief' }],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    // 1. Register & sign in an end-user via email OTP
    const start = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/start',
      payload: { email: 'alice@example.com', intent: 'request-account', firstName: 'Alice' },
    });
    expect(start.statusCode).toBe(202);
    const { challengeId } = start.json();
    const code = mailer.sent.find((m) => m.kind === 'challenge')?.code ?? '';

    const verify = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/verify',
      payload: { challengeId, code },
    });
    expect(verify.statusCode).toBe(200);
    const { accessToken, account } = verify.json();

    // 2. User makes authenticated API requests & sends client usage beacons (with forbidden keys stripped)
    const acctRes = await app.inject({
      method: 'GET',
      url: '/v1/account',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(acctRes.statusCode).toBe(200);

    const beaconRes = await app.inject({
      method: 'POST',
      url: '/v1/telemetry/events',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        sessionKey: 'sess-alice-001',
        surface: 'alpha',
        events: [
          {
            eventType: 'view.open',
            metadata: { route: '#orbit', password: 'should-be-stripped', token: 'secret' },
          },
          { eventType: 'scenario.switch', metadata: { scenario: 'work' } },
          { eventType: 'not.allowed.event', metadata: {} },
        ],
      },
    });
    expect(beaconRes.statusCode).toBe(202);
    expect(beaconRes.json().accepted).toBe(2);

    // 3. Call Glance AI chat (metered in ai_usage_logs)
    const aiRes = await app.inject({
      method: 'POST',
      url: '/v1/assistant/chat',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { message: 'Give me my brief' },
    });
    expect(aiRes.statusCode).toBe(200);

    // 4. Sign in as superuser admin
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { username: 'admin', password: 'sysadmin' },
    });
    const adminCookie = `${ADMIN_SESSION_COOKIE}=${extractCookie(adminLogin.headers['set-cookie'], ADMIN_SESSION_COOKIE)}`;

    // 5. Inspect Executive Overview KPIs
    const ov = await app.inject({
      method: 'GET',
      url: '/v1/admin/overview?range=24h',
      headers: { cookie: adminCookie },
    });
    expect(ov.statusCode).toBe(200);
    const ovJson = ov.json();
    expect(ovJson.counts.totalAccounts).toBe(1);
    expect(ovJson.http.totalRequests).toBeGreaterThanOrEqual(4);
    expect(ovJson.usage.totalEvents).toBe(2);
    expect(ovJson.ai.totalCalls).toBe(1);
    expect(ovJson.ai.totalActionsTriggered).toBe(1);

    // 6. Inspect User 360° Detail — verify secret metadata keys were scrubbed
    const detailRes = await app.inject({
      method: 'GET',
      url: `/v1/admin/users/${account.id}?range=24h`,
      headers: { cookie: adminCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json();
    expect(detail.account.email).toBe('alice@example.com');
    expect(detail.telemetry.usage.totalEvents).toBe(2);
    const viewEv = detail.telemetry.recentUsage.find(
      (u: { eventType: string }) => u.eventType === 'view.open',
    );
    expect(viewEv.metadata).toEqual({ route: '#orbit' });

    // 7. Suspend user -> immediately blocks user API access with 403 ACCOUNT_SUSPENDED
    const suspRes = await app.inject({
      method: 'PATCH',
      url: `/v1/admin/users/${account.id}`,
      headers: { cookie: adminCookie },
      payload: { suspend: true, suspendReason: 'Policy test' },
    });
    expect(suspRes.statusCode).toBe(200);

    const blockedUser = await app.inject({
      method: 'GET',
      url: '/v1/account',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(blockedUser.statusCode).toBe(403);
    expect(blockedUser.json().error.code).toBe('ACCOUNT_SUSPENDED');

    // Unsuspend -> restores user access
    await app.inject({
      method: 'PATCH',
      url: `/v1/admin/users/${account.id}`,
      headers: { cookie: adminCookie },
      payload: { suspend: false },
    });
    const restoredUser = await app.inject({
      method: 'GET',
      url: '/v1/account',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(restoredUser.statusCode).toBe(200);

    // 8. Maintenance mode blocks normal user routes while keeping /v1/health & /v1/admin/* up
    await app.inject({
      method: 'PATCH',
      url: '/v1/admin/system/settings',
      headers: { cookie: adminCookie },
      payload: {
        maintenanceMode: { enabled: true, message: 'Upgrading database' },
      },
    });
    const maintBlocked = await app.inject({
      method: 'GET',
      url: '/v1/account',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(maintBlocked.statusCode).toBe(503);
    expect(maintBlocked.json().error.code).toBe('MAINTENANCE_MODE');

    const healthOk = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(healthOk.statusCode).toBe(200);

    // Disable maintenance mode
    await app.inject({
      method: 'PATCH',
      url: '/v1/admin/system/settings',
      headers: { cookie: adminCookie },
      payload: {
        maintenanceMode: { enabled: false, message: 'Back online' },
      },
    });

    // 9. CSV Export works cleanly
    const csvRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/logs/export?type=admin&format=csv',
      headers: { cookie: adminCookie },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain('user.suspended');
    expect(csvRes.body).toContain('system.settings_updated');

    // 10. System health + snapshot + log prune + user purge
    const snapRes = await app.inject({
      method: 'POST',
      url: '/v1/admin/system/actions/snapshot',
      headers: { cookie: adminCookie },
    });
    expect(snapRes.statusCode).toBe(200);

    const sysHealth = await app.inject({
      method: 'GET',
      url: '/v1/admin/system/health?range=24h',
      headers: { cookie: adminCookie },
    });
    expect(sysHealth.statusCode).toBe(200);
    expect(sysHealth.json().snapshots.length).toBeGreaterThanOrEqual(1);
    // Secrets never leak into sanitized config
    expect(JSON.stringify(sysHealth.json().config)).not.toContain('test-openai-key-value');

    const purgeRes = await app.inject({
      method: 'POST',
      url: `/v1/admin/users/${account.id}/deletion`,
      headers: { cookie: adminCookie },
      payload: { action: 'purge' },
    });
    expect(purgeRes.statusCode).toBe(200);

    await app.close();
  });

  it('encrypts, hot-activates, persists across restarts, and clears Admin OAuth credentials without leaking secrets', async () => {
    const store = createMemoryRelayStore();
    const repo = createMemoryRepository(store);
    const adminRepo = createMemoryAdminRepository(store);
    const config = loadConfig(
      makeValidTestEnv({
        MICROSOFT_CLIENT_ID: 'env-ms-client-id',
        MICROSOFT_CLIENT_SECRET: 'env-ms-secret-value',
      }),
    );

    const app = await buildServer({
      config,
      repo,
      adminRepo,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const loginRes = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { username: 'admin', password: 'sysadmin' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieVal = extractCookie(loginRes.headers['set-cookie'], ADMIN_SESSION_COOKIE);
    const adminCookie = `${ADMIN_SESSION_COOKIE}=${cookieVal}`;

    // Initially Google is unconfigured and Microsoft comes from .env
    const initList = await app.inject({
      method: 'GET',
      url: '/v1/admin/integrations/oauth',
      headers: { cookie: adminCookie },
    });
    expect(initList.statusCode).toBe(200);
    const initProviders = initList.json().providers as Array<{
      id: string;
      configured: boolean;
      source: string;
      clientId: string | null;
    }>;
    expect(initProviders.find((p) => p.id === 'google')).toMatchObject({
      configured: false,
      source: 'none',
      clientId: null,
    });
    expect(initProviders.find((p) => p.id === 'microsoft')).toMatchObject({
      configured: true,
      source: 'env',
      clientId: 'env-ms-client-id',
    });

    // Save Google credentials via Admin API
    const secretVal = 'GOCSPX-super-secret-value-999';
    const saveGoogle = await app.inject({
      method: 'PUT',
      url: '/v1/admin/integrations/oauth/google',
      headers: { cookie: adminCookie },
      payload: {
        clientId: '123456.apps.googleusercontent.com',
        clientSecret: secretVal,
      },
    });
    expect(saveGoogle.statusCode).toBe(200);
    expect(saveGoogle.json().provider).toMatchObject({
      id: 'google',
      configured: true,
      source: 'admin',
      adminConfigured: true,
      clientId: '123456.apps.googleusercontent.com',
      hasSecret: true,
    });
    // Secret must NEVER appear in API response or raw DB JSON
    expect(saveGoogle.body).not.toContain(secretVal);
    const rawSetting = await adminRepo.getRawSystemSetting('oauth_credentials');
    expect(rawSetting).not.toBeNull();
    expect(JSON.stringify(rawSetting?.value)).not.toContain(secretVal);

    // Hub integration status & auth providers flip to configured LIVE immediately
    const gStatus = await app.inject({ method: 'GET', url: '/v1/integrations/google/status' });
    expect(gStatus.json().configured).toBe(true);
    const authProvs = await app.inject({ method: 'GET', url: '/v1/auth/providers' });
    expect(authProvs.json().oauth.google).toBe(true);

    // Update Google Client ID without re-sending secret preserves existing encrypted secret
    const updateGoogle = await app.inject({
      method: 'PUT',
      url: '/v1/admin/integrations/oauth/google',
      headers: { cookie: adminCookie },
      payload: { clientId: '987654.apps.googleusercontent.com' },
    });
    expect(updateGoogle.statusCode).toBe(200);
    expect(updateGoogle.json().provider.clientId).toBe('987654.apps.googleusercontent.com');

    // Override Microsoft tenant & credentials, then clear to confirm .env fallback
    const saveMs = await app.inject({
      method: 'PUT',
      url: '/v1/admin/integrations/oauth/microsoft',
      headers: { cookie: adminCookie },
      payload: {
        clientId: 'admin-ms-client-id',
        clientSecret: 'admin-ms-secret-1234',
        tenant: 'organizations',
      },
    });
    expect(saveMs.statusCode).toBe(200);
    expect(saveMs.json().provider).toMatchObject({
      source: 'admin',
      clientId: 'admin-ms-client-id',
      tenant: 'organizations',
    });

    await app.close();

    // Simulated server restart against the same adminRepo hydrates encrypted credentials automatically
    const appRestarted = await buildServer({
      config,
      repo,
      adminRepo,
      checkDb: async () => true,
      checkRedis: async () => true,
    });
    const gAfterRestart = await appRestarted.inject({
      method: 'GET',
      url: '/v1/integrations/google/status',
    });
    expect(gAfterRestart.json().configured).toBe(true);

    // Clear Microsoft override -> falls back to .env; clear Google -> unconfigured
    const clearMs = await appRestarted.inject({
      method: 'DELETE',
      url: '/v1/admin/integrations/oauth/microsoft',
      headers: { cookie: adminCookie },
    });
    expect(clearMs.statusCode).toBe(200);
    expect(clearMs.json().provider).toMatchObject({
      source: 'env',
      configured: true,
      clientId: 'env-ms-client-id',
    });

    const clearGoogle = await appRestarted.inject({
      method: 'DELETE',
      url: '/v1/admin/integrations/oauth/google',
      headers: { cookie: adminCookie },
    });
    expect(clearGoogle.statusCode).toBe(200);
    expect(clearGoogle.json().provider).toMatchObject({
      source: 'none',
      configured: false,
      clientId: null,
    });
    const gStatusCleared = await appRestarted.inject({
      method: 'GET',
      url: '/v1/integrations/google/status',
    });
    expect(gStatusCleared.json().configured).toBe(false);

    await appRestarted.close();
  });
});
