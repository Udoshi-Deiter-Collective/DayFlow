import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';

const b64 = (s: string | Buffer): string => Buffer.from(s).toString('base64');
const TAG = 'a'.repeat(64);
const vault = (replaces: string | null = null) => ({
  id: randomUUID(),
  kdf: 'argon2id-m65536-t3-p4',
  salt: b64('0123456789abcdef'),
  byPassphrase: b64('locked-by-passphrase'),
  byRecovery: b64('locked-by-recovery'),
  replaces,
});

const harness = async () => {
  const mailer = createMemoryMailer();
  const app = await buildServer({
    config: loadConfig(makeValidTestEnv()),
    checkDb: async () => true,
    checkRedis: async () => true,
    repo: createMemoryRepository(),
    challenges: createMemoryChallengeStore(),
    mailer,
  });
  const signIn = async (email: string, deviceLabel: string) => {
    const start = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/start',
      payload: { email, deviceLabel },
    });
    const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/verify',
      payload: { challengeId: start.json().challengeId, code, deviceLabel },
    });
    const { accessToken, device, verificationCode } = res.json();
    const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, body?: object) =>
      app.inject({
        method,
        url: `/v1${path}`,
        headers: {
          authorization: `Bearer ${accessToken}`,
          ...(Buffer.isBuffer(body) ? { 'content-type': 'application/octet-stream' } : {}),
        },
        ...(body === undefined ? {} : { payload: body }),
      });
    return { call, device, verificationCode };
  };
  return { app, mailer, signIn };
};

describe('/v1/sync', () => {
  it('limits refused requests too', async () => {
    const { app } = await harness();
    const url = `/v1/sync/${randomUUID()}/items`;
    const codes = new Set<number>();
    for (let n = 0; n < 200; n += 1) {
      codes.add((await app.inject({ method: 'POST', url, payload: {} })).statusCode);
    }
    expect([...codes]).toEqual([401, 429]);
    expect((await app.inject({ method: 'POST', url, payload: {} })).json()).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please wait before trying again.',
        retryAfterSeconds: expect.any(Number),
      },
    });
  });

  it('stores changes and files for a second device, and reports a replaced vault', async () => {
    const { app, mailer, signIn } = await harness();
    const one = await signIn('sync@example.com', 'One');
    expect((await one.call('GET', '/sync/vault')).json()).toEqual({ vault: null });
    const first = vault();
    expect((await one.call('PUT', '/sync/vault', first)).statusCode).toBe(200);
    expect((await one.call('PUT', '/sync/vault', vault())).json().error.code).toBe('VAULT_CHANGED');
    const { replaces: _, ...locked } = first;
    expect((await one.call('GET', '/sync/vault')).json()).toEqual({ vault: locked });

    const base = `/sync/${first.id}`;
    const items = [{ doc: TAG, data: b64('cipher') }];
    expect((await one.call('POST', `${base}/items`, { items })).json()).toEqual({
      first: 1,
      last: 1,
      counts: { [TAG]: 1 },
    });
    const bytes = Buffer.alloc(10 * 1024 * 1024, 5);
    expect((await one.call('PUT', `${base}/files/${TAG}`, bytes)).statusCode).toBe(200);

    // A device that is not approved gets nothing.
    const two = await signIn('sync@example.com', 'Two');
    expect((await two.call('GET', '/sync/vault')).statusCode).toBe(403);
    await one.call('POST', '/devices/approve', {
      deviceId: two.device.id,
      verificationCode: two.verificationCode,
    });
    expect((await two.call('GET', `${base}/items?after=0`)).json()).toEqual({
      items: [{ seq: 1, ...items[0] }],
      lastSeq: 1,
    });
    expect((await two.call('GET', `${base}/files`)).json()).toEqual({ files: [TAG] });
    expect((await two.call('GET', `${base}/files/${TAG}`)).rawPayload.equals(bytes)).toBe(true);
    expect((await two.call('GET', `${base}/files/${'b'.repeat(64)}`)).statusCode).toBe(404);

    const second = vault(first.id);
    expect((await one.call('PUT', '/sync/vault', second)).statusCode).toBe(200);
    const stale = await two.call('GET', `${base}/items`);
    expect([stale.statusCode, stale.json().error.code]).toEqual([409, 'VAULT_CHANGED']);
    expect(mailer.sent.at(-1)?.kind).toBe('security_alert');

    // A removed device is refused at once.
    await one.call('DELETE', `/devices/${two.device.id}`);
    expect((await two.call('GET', '/sync/vault')).statusCode).toBe(401);

    expect((await one.call('DELETE', `/sync/vault/${second.id}`)).statusCode).toBe(200);
    expect((await one.call('GET', '/sync/vault')).json()).toEqual({ vault: null });
    const events = (await one.call('GET', '/account/audit')).json().events;
    expect(events.map((e: { eventType: string }) => e.eventType)).toEqual(
      expect.arrayContaining(['sync.started', 'sync.replaced', 'sync.deleted']),
    );
    await app.close();
  });

  it('refuses requests without a session, malformed ones and oversized ones', async () => {
    const { app, signIn } = await harness();
    expect((await app.inject({ method: 'GET', url: '/v1/sync/vault' })).statusCode).toBe(401);
    // Refused before its body is read, so nobody can make the relay parse megabytes for free.
    const unread = await app.inject({
      method: 'POST',
      url: `/v1/sync/${randomUUID()}/items`,
      headers: { 'content-type': 'application/json' },
      payload: '{ not json',
    });
    expect(unread.statusCode).toBe(401);
    const { call } = await signIn('bad@example.com', 'One');
    const v = vault();
    await call('PUT', '/sync/vault', v);
    const base = `/sync/${v.id}`;
    const status = async (...args: Parameters<typeof call>) => (await call(...args)).statusCode;
    expect(await status('GET', '/sync/not-a-vault/items')).toBe(400);
    expect(await status('GET', `${base}/items?after=-1`)).toBe(400);
    expect(await status('POST', `${base}/items`, { items: [] })).toBe(400);
    expect(await status('POST', `${base}/items`, { items: [{ doc: 'title', data: 'AAAA' }] })).toBe(
      400,
    );
    expect(await status('PUT', `${base}/files/${TAG}`, { not: 'bytes' })).toBe(400);
    expect(await status('PUT', `${base}/files/${TAG}`, Buffer.alloc(11 * 1024 * 1024))).toBe(413);
    await app.close();
  });
});
