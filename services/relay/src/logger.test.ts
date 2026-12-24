import { Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from './config.js';
import { createMessengerHarness } from './messenger/test-harness.js';
import { buildServer } from './server.js';
import { makeValidTestEnv } from './test-helpers.js';

describe('logger canary-secret redaction (PRD §13.6 / SECURITY.md)', () => {
  it('never leaks a known canary secret through fields, messages, errors, or headers', async () => {
    const canaryMaster = 'df-canary-master-secret-9f8e7d6c5b4a3210-never-log';
    const canaryCookie = 'df-canary-refresh-cookie-token-1234567890';
    const canaryAuth = 'Bearer df-canary-access-jwt-abcdef123456';

    const chunks: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
        cb();
      },
    });

    const config = loadConfig(
      makeValidTestEnv({
        LOG_LEVEL: 'info',
        DAYFLOW_MASTER_KEY: Buffer.from(canaryMaster, 'utf8').toString('base64'),
      }),
    );

    const app = await buildServer({
      config: {
        ...config,
        secretValuesForRedaction: [...config.secretValuesForRedaction, canaryMaster, canaryCookie],
      },
      checkDb: async () => true,
      checkRedis: async () => true,
      logDestination: sink,
    });

    // Attempt to log secrets via every common failure mode: object fields, string interpolation, Error, headers.
    app.log.info(
      {
        password: canaryMaster,
        refreshToken: canaryCookie,
        nested: { clientSecret: canaryMaster, otp: '482910' },
      },
      `Accidental string interpolation: ${canaryMaster}`,
    );
    app.log.error(new Error(`Upstream error carrying ${canaryMaster} and ${canaryCookie}`));

    await app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: {
        authorization: canaryAuth,
        cookie: `df_refresh=${canaryCookie}`,
      },
    });

    await app.close();

    const fullLog = chunks.join('');
    expect(fullLog.length).toBeGreaterThan(0);
    expect(fullLog).not.toContain(canaryMaster);
    expect(fullLog).not.toContain(canaryCookie);
    expect(fullLog).not.toContain(canaryAuth);
    expect(fullLog).not.toContain('482910');
    expect(fullLog).toContain('[REDACTED]');
  });

  it('never logs a key, token or Matrix identifier of the messenger, at any level', async () => {
    const chunks: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk));
        cb();
      },
    });
    /** Everything Synapse was sent or answered that must stay out of the log. */
    const canaries = new Set<string>();
    const keep = (...values: readonly unknown[]): void => {
      for (const v of values) if (typeof v === 'string' && v !== '') canaries.add(v);
    };
    const synapseText = 'canary-text-from-synapse';
    let isEchoing = false;
    const h = await createMessengerHarness({
      env: { LOG_LEVEL: 'trace' },
      options: { logDestination: sink },
      wrapFetch: (fetch) => async (input, init) => {
        const sent = JSON.parse(String(init?.body));
        keep(sent.token, sent.device_id, new Headers(init?.headers).get('authorization'));
        if (isEchoing) {
          const error = `${synapseText} ${sent.token}`;
          return Response.json({ errcode: error, error }, { status: 400 });
        }
        const res = await fetch(input, init);
        const { access_token, refresh_token, user_id, device_id } = (await res
          .clone()
          .json()) as Partial<
          Record<'access_token' | 'refresh_token' | 'user_id' | 'device_id', string>
        >;
        keep(access_token, refresh_token, user_id, device_id);
        keep(user_id?.slice(1).split(':')[0]);
        return res;
      },
    });
    const policySecret = h.config.messenger?.policySecret ?? '';
    const pem = String(h.config.messenger?.jwtPrivateKey.export({ type: 'pkcs8', format: 'pem' }));
    const pemBody = pem.split('\n')[1] ?? '';
    const [invitee, inviter, wrongSecret] = [
      '@canary-b:localhost',
      '@canary-a:localhost',
      'canary-wrong-secret',
    ];

    const phone = await h.signIn('person@example.test');
    const laptop = await h.signIn('person@example.test', { approve: true });
    keep(phone.accessToken, phone.refreshCookie, laptop.accessToken, laptop.refreshCookie);
    const endSession = () =>
      h.app.inject({
        method: 'DELETE',
        url: '/v1/messenger/session',
        headers: { authorization: `Bearer ${phone.accessToken}` },
      });
    const askPolicy = (secret: string) =>
      h.app.inject({
        method: 'POST',
        url: '/v1/internal/messenger/policy',
        headers: { authorization: `Bearer ${secret}` },
        payload: { action: 'invite', userId: inviter, targetUserId: invitee, roomId: '!canary:r' },
      });

    const { deviceId } = await h.openSession(phone);
    const wrongDevice = 'c'.repeat(32);
    expect((await h.requestSession(phone, { resumeDeviceId: deviceId })).statusCode).toBe(200);
    expect((await h.requestSession(phone, { resumeDeviceId: wrongDevice })).statusCode).toBe(409);
    expect((await endSession()).statusCode).toBe(200);
    h.fake.setMode('down');
    expect((await h.requestSession(phone)).statusCode).toBe(503);
    h.fake.setMode('up');
    isEchoing = true;
    expect((await h.requestSession(phone)).statusCode).toBe(503);
    isEchoing = false;
    expect((await askPolicy(policySecret)).json()).toEqual({ allow: false });
    expect((await askPolicy(wrongSecret)).statusCode).toBe(401);

    const last = await h.openSession(phone);
    h.fake.setMode('down');
    const revoked = await h.app.inject({
      method: 'DELETE',
      url: `/v1/devices/${phone.deviceId}`,
      headers: { authorization: `Bearer ${laptop.accessToken}` },
    });
    expect(revoked.statusCode).toBe(200);
    await vi.waitFor(() =>
      expect(chunks.join('')).toContain('Matrix sessions could not be ended yet'),
    );
    h.fake.setMode('up');
    await h.drainLater();
    expect(h.fake.isLive(last.accessToken)).toBe(false);
    await h.app.close();

    const fullLog = chunks.join('');
    expect(fullLog).toContain('Matrix session could not be started');
    expect(fullLog).toContain('/v1/internal/messenger/policy');
    // Two devices, a localpart, a user ID, and several tokens: the collecting worked.
    expect(canaries.size).toBeGreaterThan(10);
    keep(policySecret, pemBody, Buffer.from(pem, 'utf8').toString('base64'));
    keep(invitee, inviter, '!canary:r', wrongSecret, wrongDevice, synapseText);
    expect(pemBody).not.toBe('');
    // Counted, so that a failure does not print the value.
    expect([...canaries].filter((value) => fullLog.includes(value))).toHaveLength(0);
  });
});
