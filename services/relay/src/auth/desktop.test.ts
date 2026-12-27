import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { generateOpaqueToken } from '../crypto/tokens.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';

it('requires an approved browser, explicit same-origin consent and a one-use proof tied to the desktop', async () => {
  const config = loadConfig(makeValidTestEnv());
  const repo = createMemoryRepository();
  const mailer = createMemoryMailer();
  const app = await buildServer({
    config,
    repo,
    mailer,
    challenges: createMemoryChallengeStore(),
    checkDb: async () => true,
    checkRedis: async () => true,
  });
  try {
    const login = async () => {
      const start = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email: 'taylor@example.test', intent: 'request-account', firstName: 'Taylor' },
      });
      const code = [...mailer.sent].reverse().find((e) => e.kind === 'challenge')?.code;
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { challengeId: start.json().challengeId, code },
      });
      expect(res.statusCode).toBe(200);
      const token = res.cookies.find((c) => c.name === 'df_refresh')?.value;
      if (!token) throw new Error('Missing session cookie');
      return token;
    };
    const first = await login();
    const pending = await login();
    const verifier = generateOpaqueToken();
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = generateOpaqueToken();
    const url = '/v1/auth/desktop?port=41234&state=' + state + '&challenge=' + challenge;
    const page = async (cookie: string) => app.inject({ url, cookies: { df_refresh: cookie } });
    expect((await page(pending)).body).not.toContain('Continue to Messenger');
    expect((await app.inject({ url: url + '&redirect=https://example.test' })).statusCode).toBe(
      400,
    );
    const approve = async () => {
      const pageRes = await page(first);
      const grant = /name="grant" value="([\w-]+)"/.exec(pageRes.body)?.[1];
      expect(grant).toBeTruthy();
      const consent = async (origin: string) =>
        app.inject({
          method: 'POST',
          url: '/v1/auth/desktop/approve',
          headers: { origin, 'content-type': 'text/plain' },
          cookies: { df_refresh: first },
          payload: 'grant=' + grant + '\r\n',
        });
      expect((await consent('https://example.test')).statusCode).toBe(403);
      const ok = await consent(new URL(config.publicUrl).origin);
      expect(ok.statusCode).toBe(303);
      expect((await consent(new URL(config.publicUrl).origin)).statusCode).toBe(403);
      const target = new URL(ok.headers.location as string);
      expect(target.origin).toBe('http://127.0.0.1:41234');
      expect(target.searchParams.get('state')).toBe(state);
      return target.searchParams.get('code');
    };
    const exchange = (code: string | null, proof: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/auth/desktop/exchange',
        payload: { code, verifier: proof },
      });
    expect((await exchange(await approve(), generateOpaqueToken())).statusCode).toBe(403);
    const code = await approve();
    const ok = await exchange(code, verifier);
    expect(ok.json().deviceStatus).toBe('approved');
    expect(ok.cookies.find((c) => c.name === 'df_refresh')?.value).not.toBe(first);
    expect((await exchange(code, verifier)).statusCode).toBe(403);
    const cancelled = await approve();
    await app.inject({ method: 'POST', url: '/v1/auth/logout', cookies: { df_refresh: first } });
    expect((await exchange(cancelled, verifier)).statusCode).toBe(403);
  } finally {
    await app.close();
  }
});
