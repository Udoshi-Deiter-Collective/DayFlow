import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { buildServer } from './server.js';
import { makeValidTestEnv } from './test-helpers.js';

describe('Slice 1 Fastify server routes and security headers', () => {
  it('returns 200 on /v1/health when Postgres and Redis are healthy, and 503 when degraded', async () => {
    const config = loadConfig(makeValidTestEnv());
    const healthyApp = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
    });
    const okRes = await healthyApp.inject({ method: 'GET', url: '/v1/health' });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toMatchObject({
      status: 'ok',
      service: 'dayflow-relay',
      postgres: 'ok',
      redis: 'ok',
    });
    await healthyApp.close();

    const degradedApp = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => false,
    });
    const degRes = await degradedApp.inject({ method: 'GET', url: '/v1/health' });
    expect(degRes.statusCode).toBe(503);
    expect(degRes.json()).toMatchObject({
      status: 'degraded',
      postgres: 'ok',
      redis: 'error',
    });
    await degradedApp.close();
  });

  it('serves unauthenticated DF-142 plain-language privacy manifest with strict security headers', async () => {
    const config = loadConfig(makeValidTestEnv());
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const res = await app.inject({ method: 'GET', url: '/v1/privacy/manifest' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(String(res.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    expect(res.headers['strict-transport-security']).toBeTruthy();

    const body = res.json();
    expect(body.localFirstGuarantee).toContain('without an account');
    expect(body.neverStored.some((line: string) => line.includes('signal history'))).toBe(true);
    expect(body.relayMode).toBe('localhost-only');
    await app.close();
  });

  it('reports enabled auth providers strictly from env configuration and enforces CORS allowlist', async () => {
    const config = loadConfig(
      makeValidTestEnv({
        GOOGLE_CLIENT_ID: 'g-id',
        GOOGLE_CLIENT_SECRET: 'g-secret-value',
      }),
    );
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const allowedRes = await app.inject({
      method: 'GET',
      url: '/v1/auth/providers',
      headers: { origin: 'http://127.0.0.1:5173' },
    });
    expect(allowedRes.statusCode).toBe(200);
    expect(allowedRes.headers['access-control-allow-origin']).toBe('http://127.0.0.1:5173');
    expect(allowedRes.headers['access-control-allow-credentials']).toBe('true');
    expect(allowedRes.json()).toEqual({
      localGuestSupported: true,
      email: true,
      passkey: true,
      totpFallback: true,
      sms2faSupported: false,
      oauth: { google: true, apple: false, github: false, microsoft: false },
    });

    const blockedRes = await app.inject({
      method: 'GET',
      url: '/v1/auth/providers',
      headers: { origin: 'https://evil.example.org' },
    });
    expect(blockedRes.headers['access-control-allow-origin']).toBeUndefined();
    await app.close();
  });
});
