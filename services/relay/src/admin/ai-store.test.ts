import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryAdminRepository } from '../db/admin-repository.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import { ADMIN_SESSION_COOKIE } from './auth.js';

async function adminLogin(app: Awaited<ReturnType<typeof buildServer>>): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/admin/auth/login',
    payload: { username: 'admin', password: 'sysadmin' },
  });
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies.find((c) => c.name === ADMIN_SESSION_COOKIE);
  return cookie ? `${cookie.name}=${cookie.value}` : '';
}

describe('Encrypted Admin AI Credentials Vault (Phase 3)', () => {
  it('verifies before activation, encrypts API key at rest, never leaks it in GET, distinguishes Disable vs Revert to .env, and hot-reloads status', async () => {
    const adminRepo = createMemoryAdminRepository();
    const config = loadConfig(
      makeValidTestEnv({
        DAYFLOW_AI_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'AIza-env-default-key-99999999', // gitleaks:allow (placeholder)
      }),
    );

    const app = await buildServer({
      config,
      adminRepo,
      checkDb: async () => true,
      checkRedis: async () => true,
      assistantFetch: async (_url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (headers['x-goog-api-key'] === 'AIza-bad-replacement-key-1234') {
          return new Response('invalid', { status: 401 });
        }
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const cookie = await adminLogin(app);
    const headers = { cookie };

    // 1. Initial GET reflects .env default and NEVER returns plaintext API key
    const initial = await app.inject({ method: 'GET', url: '/v1/admin/ai/credentials', headers });
    expect(initial.statusCode).toBe(200);
    expect(initial.body).not.toContain('AIza-env-default-key');
    expect(initial.json().ai).toMatchObject({
      configured: true,
      provider: 'gemini',
      source: 'env',
      hasApiKey: true,
    });

    // 2. Replacement key with verify:true that fails upstream is REJECTED before activating
    const badSave = await app.inject({
      method: 'PUT',
      url: '/v1/admin/ai/credentials',
      headers,
      payload: {
        mode: 'gemini',
        geminiApiKey: 'AIza-bad-replacement-key-1234', // gitleaks:allow (placeholder)
        verify: true,
      },
    });
    expect(badSave.statusCode).toBe(400);
    expect(config.ai.apiKey).toBe('AIza-env-default-key-99999999');

    // 3. Valid replacement key encrypts in system_settings and hot-reloads live
    const goodSave = await app.inject({
      method: 'PUT',
      url: '/v1/admin/ai/credentials',
      headers,
      payload: {
        mode: 'gemini',
        geminiApiKey: 'AIza-admin-vault-secret-888888',
        model: 'gemini-2.5-flash',
        proModel: 'gemini-2.5-pro',
        ttsVoice: 'Aoede',
        verify: true,
      },
    });
    expect(goodSave.statusCode).toBe(200);
    expect(goodSave.body).not.toContain('AIza-admin-vault-secret');
    expect(goodSave.json().ai).toMatchObject({
      configured: true,
      source: 'admin',
      ttsVoice: 'Aoede',
    });

    // Ciphertext at rest must not contain plaintext key
    const storedSetting = await adminRepo.getRawSystemSetting('ai_credentials');
    expect(JSON.stringify(storedSetting?.value)).not.toContain('AIza-admin-vault-secret');

    // Public status reflects live hot-reloaded voice immediately
    const liveStatus = await app.inject({ method: 'GET', url: '/v1/assistant/status' });
    expect(liveStatus.json().enabled).toBe(true);
    expect(liveStatus.json().tts.voice).toBe('Aoede');

    // 4. Explicit disable (`mode: 'disabled'`) turns AI OFF even though .env has a key!
    const disabled = await app.inject({
      method: 'PUT',
      url: '/v1/admin/ai/credentials',
      headers,
      payload: { mode: 'disabled' },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json().ai).toMatchObject({
      configured: false,
      provider: 'none',
      source: 'admin_disabled',
    });
    const statusOff = await app.inject({ method: 'GET', url: '/v1/assistant/status' });
    expect(statusOff.json().enabled).toBe(false);

    // 5. DELETE explicitly reverts to .env defaults (distinct from Disable!)
    const reverted = await app.inject({
      method: 'DELETE',
      url: '/v1/admin/ai/credentials',
      headers,
    });
    expect(reverted.statusCode).toBe(200);
    expect(reverted.json().cleared).toBe(true);
    expect(reverted.json().ai).toMatchObject({
      configured: true,
      provider: 'gemini',
      source: 'env',
    });
    const statusRestored = await app.inject({ method: 'GET', url: '/v1/assistant/status' });
    expect(statusRestored.json().enabled).toBe(true);

    await app.close();
  });
});
