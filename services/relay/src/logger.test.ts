import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { buildServer } from './server.js';
import { makeValidTestEnv } from './test-helpers.js';

describe('logger canary-secret redaction (PRD §13.6 / SECURITY.md)', () => {
  it('never leaks a known canary secret through fields, messages, errors, or headers', async () => {
    const canaryMaster = 'wh-canary-master-secret-9f8e7d6c5b4a3210-never-log';
    const canaryCookie = 'wh-canary-refresh-cookie-token-1234567890';
    const canaryAuth = 'Bearer wh-canary-access-jwt-abcdef123456';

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
        WIDGETHUB_MASTER_KEY: Buffer.from(canaryMaster, 'utf8').toString('base64'),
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
        cookie: `wh_refresh=${canaryCookie}`,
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
});
