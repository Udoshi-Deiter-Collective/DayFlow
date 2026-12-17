import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';
import { makeValidTestEnv } from './test-helpers.js';

describe('loadConfig', () => {
  it('loads a valid keyless self-host config with localhost-only bind', () => {
    const env = makeValidTestEnv();
    const cfg = loadConfig(env);
    expect(cfg.bind).toBe('127.0.0.1');
    expect(cfg.port).toBe(8787);
    expect(cfg.isLocalOnlyBind).toBe(true);
    expect(cfg.oauth).toEqual({ google: null, github: null, apple: null });
    expect(cfg.secretValuesForRedaction).toContain(env['WIDGETHUB_MASTER_KEY']);
    expect(cfg.secretValuesForRedaction).toContain('app-secret-pass');
  });

  it('refuses to boot and names missing required variables', () => {
    const env = makeValidTestEnv({
      WIDGETHUB_MASTER_KEY: '',
      DATABASE_URL: undefined,
    });
    expect(() => loadConfig(env)).toThrow(ConfigError);
    try {
      loadConfig(env);
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const msg = (err as ConfigError).message;
      expect(msg).toContain('WIDGETHUB_MASTER_KEY');
      expect(msg).toContain('DATABASE_URL');
    }
  });

  it('rejects short master or HMAC keys (< 32 bytes)', () => {
    const env = makeValidTestEnv({
      WIDGETHUB_MASTER_KEY: randomBytes(16).toString('base64'),
      WIDGETHUB_TOKEN_HMAC_KEY: randomBytes(12).toString('base64'),
    });
    expect(() => loadConfig(env)).toThrow(/at least 32 bytes/);
  });

  it('rejects wildcard CORS origin when credentials are used', () => {
    const env = makeValidTestEnv({ WIDGETHUB_ALLOW_ORIGINS: '*' });
    expect(() => loadConfig(env)).toThrow(/wildcard/);
  });

  it('rejects non-Ed25519 JWT private keys', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsaPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const env = makeValidTestEnv({
      WIDGETHUB_JWT_PRIVATE_KEY: Buffer.from(rsaPem, 'utf8').toString('base64'),
    });
    expect(() => loadConfig(env)).toThrow(/Ed25519/);
  });

  it('fails loudly on partial OAuth provider configuration', () => {
    const env = makeValidTestEnv({ GOOGLE_CLIENT_ID: 'google-only-id' });
    expect(() => loadConfig(env)).toThrow(/GOOGLE_CLIENT_SECRET/);
  });

  it('marks non-loopback bind as not localhost-only', () => {
    const env = makeValidTestEnv({ WIDGETHUB_RELAY_BIND: '0.0.0.0' });
    const cfg = loadConfig(env);
    expect(cfg.isLocalOnlyBind).toBe(false);
  });
});
