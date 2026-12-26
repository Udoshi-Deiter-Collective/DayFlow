import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script without type declarations
import { generateMessengerEnv } from '../../../../scripts/messenger-keys.mjs';
import { ConfigError, loadConfig } from '../config.js';
import { makeMessengerTestEnv, makeValidTestEnv } from '../test-helpers.js';
import { newMatrixIdentifiers } from './identifiers.js';

type Env = Record<string, string | undefined>;

const issuesOf = (env: Env): readonly string[] => {
  try {
    loadConfig(env);
  } catch (err) {
    if (err instanceof ConfigError) return err.issues;
    throw err;
  }
  return [];
};

const pemToBase64 = (pem: string): string => Buffer.from(pem, 'utf8').toString('base64');

const MALFORMED = {
  DAYFLOW_MATRIX_SERVER_NAME: 'Not A Server',
  DAYFLOW_MATRIX_PUBLIC_URL: 'not-a-url',
  DAYFLOW_MATRIX_INTERNAL_URL: 'ftp://synapse.internal',
  DAYFLOW_MATRIX_JWT_PRIVATE_KEY: 'bm90IGEga2V5', // gitleaks:allow, says "not a key"
  DAYFLOW_MATRIX_POLICY_SECRET: 'far-too-short',
} as const;
const NAMES = Object.keys(MALFORMED);

describe('messenger settings', () => {
  it.each([undefined, '0'])('are ignored while the flag is %s, even when malformed', (flag) => {
    const base = makeValidTestEnv();
    const cfg = loadConfig({ ...base, ...MALFORMED, DAYFLOW_MESSENGER_ENABLED: flag });
    expect(cfg.messenger).toBeNull();
    expect(cfg.secretValuesForRedaction).toEqual(loadConfig(base).secretValuesForRedaction);
  });

  it('refuse a flag that is neither 0 nor 1', () => {
    expect(issuesOf(makeMessengerTestEnv({ DAYFLOW_MESSENGER_ENABLED: 'yes' })).join()).toContain(
      'DAYFLOW_MESSENGER_ENABLED',
    );
  });

  it('load when complete, with URLs stored as origins', () => {
    const cfg = loadConfig(
      makeMessengerTestEnv({
        DAYFLOW_MATRIX_SERVER_NAME: 'chat.example.org',
        DAYFLOW_MATRIX_PUBLIC_URL: 'https://Matrix.Example.org/',
        DAYFLOW_MATRIX_INTERNAL_URL: 'http://synapse:8008/',
      }),
    );
    expect(cfg.messenger).toMatchObject({
      serverName: 'chat.example.org',
      publicUrl: 'https://matrix.example.org',
      internalUrl: 'http://synapse:8008',
    });
    expect(cfg.messenger?.jwtPrivateKey.asymmetricKeyType).toBe('ed25519');
  });

  it.each(NAMES)('name %s when it is missing or empty', (name) => {
    for (const value of [undefined, '', '  ']) {
      const issues = issuesOf(makeMessengerTestEnv({ [name]: value }));
      expect(issues).toHaveLength(1);
      expect(issues[0]).toContain(name);
    }
  });

  it.each(Object.entries(MALFORMED))('name %s when it is malformed', (name, value) => {
    const issues = issuesOf(makeMessengerTestEnv({ [name]: value }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain(name);
    expect(issues[0]).not.toContain(value);
  });

  it('report every problem together, beside those of other settings, without any value', () => {
    const issues = issuesOf(makeMessengerTestEnv({ ...MALFORMED, GOOGLE_CLIENT_ID: 'only-id' }));
    const text = issues.join('\n');
    for (const name of [...NAMES, 'GOOGLE_CLIENT_SECRET']) expect(text).toContain(name);
    for (const value of Object.values(MALFORMED)) expect(text).not.toContain(value);
  });

  it('refuse the DayFlow signing key, however either one is encoded', () => {
    const pem = generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    for (const [relay, messenger] of [
      [pemToBase64(pem), pemToBase64(pem)],
      [pem, pemToBase64(pem)],
      [pemToBase64(pem), pem.replaceAll('\n', '\\n')],
    ]) {
      const issues = issuesOf(
        makeMessengerTestEnv({
          DAYFLOW_JWT_PRIVATE_KEY: relay,
          DAYFLOW_MATRIX_JWT_PRIVATE_KEY: messenger,
        }),
      );
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatch(/DAYFLOW_MATRIX_JWT_PRIVATE_KEY must differ/);
    }
  });

  it('refuse an RSA key and name the variable that holds it', () => {
    const rsa = pemToBase64(
      generateKeyPairSync('rsa', { modulusLength: 2048 })
        .privateKey.export({ type: 'pkcs8', format: 'pem' })
        .toString(),
    );
    expect(issuesOf(makeMessengerTestEnv({ DAYFLOW_MATRIX_JWT_PRIVATE_KEY: rsa }))).toEqual([
      'DAYFLOW_MATRIX_JWT_PRIVATE_KEY must be Ed25519 (got rsa)',
    ]);
    expect(issuesOf(makeValidTestEnv({ DAYFLOW_JWT_PRIVATE_KEY: rsa }))).toEqual([
      'DAYFLOW_JWT_PRIVATE_KEY must be Ed25519 (got rsa)',
    ]);
  });

  it.each([
    'http://matrix.example.org',
    'https://matrix.example.org/path',
    'https://matrix.example.org?q=1',
    'https://matrix.example.org#part',
    'https://user:pass@matrix.example.org',
    'http://localhost.example.org',
    'ws://127.0.0.1:8008',
  ])('refuse the public URL %s', (url) => {
    const issues = issuesOf(
      makeMessengerTestEnv({
        DAYFLOW_MATRIX_SERVER_NAME: 'chat.example.org',
        DAYFLOW_MATRIX_PUBLIC_URL: url,
      }),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain('DAYFLOW_MATRIX_PUBLIC_URL');
  });

  it.each(['http://localhost:8008', 'http://127.0.0.1:8008', 'http://[::1]:8008'])(
    'accept the loopback public URL %s',
    (url) => {
      const cfg = loadConfig(makeMessengerTestEnv({ DAYFLOW_MATRIX_PUBLIC_URL: url }));
      expect(cfg.messenger?.publicUrl).toBe(url);
    },
  );

  it.each(['http://synapse:8008/_synapse', 'https://u:p@synapse', 'http://synapse?x=1'])(
    'refuse the internal URL %s',
    (url) => {
      const issues = issuesOf(makeMessengerTestEnv({ DAYFLOW_MATRIX_INTERNAL_URL: url }));
      expect(issues).toHaveLength(1);
      expect(issues[0]).toContain('DAYFLOW_MATRIX_INTERNAL_URL');
    },
  );

  it.each(['localhost', 'localhost:8448'])(
    'refuse the server name %s beside an https public URL',
    (name) => {
      const issues = issuesOf(
        makeMessengerTestEnv({
          DAYFLOW_MATRIX_SERVER_NAME: name,
          DAYFLOW_MATRIX_PUBLIC_URL: 'https://matrix.example.org',
        }),
      );
      expect(issues).toHaveLength(1);
      expect(issues[0]).toContain('DAYFLOW_MATRIX_SERVER_NAME');
    },
  );

  it('put the key, its PEM body and the policy secret in the redaction list', () => {
    const pem = generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    const env = makeMessengerTestEnv({ DAYFLOW_MATRIX_JWT_PRIVATE_KEY: pemToBase64(pem) });
    const { secretValuesForRedaction } = loadConfig(env);
    expect(secretValuesForRedaction).toContain(env['DAYFLOW_MATRIX_JWT_PRIVATE_KEY']);
    expect(secretValuesForRedaction).toContain(pem.split('\n')[1]);
    expect(secretValuesForRedaction).toContain(env['DAYFLOW_MATRIX_POLICY_SECRET']);
  });
});

describe('messenger safety settings', () => {
  const DEFAULTS = {
    minorsEnabled: false,
    invitesPerDay: 10,
    newAccountInvitesPerDay: 3,
    newAccountDays: 7,
    pendingRequestsMax: 20,
    wrongCodesPerHour: 5,
    reportsPerDay: 10,
  };
  const NUMBERS = [
    ['DAYFLOW_MESSENGER_INVITES_PER_DAY', 'invitesPerDay'],
    ['DAYFLOW_MESSENGER_NEW_ACCOUNT_INVITES_PER_DAY', 'newAccountInvitesPerDay'],
    ['DAYFLOW_MESSENGER_NEW_ACCOUNT_DAYS', 'newAccountDays'],
    ['DAYFLOW_MESSENGER_PENDING_REQUESTS_MAX', 'pendingRequestsMax'],
    ['DAYFLOW_MESSENGER_WRONG_CODES_PER_HOUR', 'wrongCodesPerHour'],
    ['DAYFLOW_MESSENGER_REPORTS_PER_DAY', 'reportsPerDay'],
  ] as const;
  const MINORS = 'DAYFLOW_MESSENGER_MINORS_ENABLED';

  it('have safe defaults', () => {
    expect(loadConfig(makeMessengerTestEnv()).messenger?.safety).toEqual(DEFAULTS);
  });

  it('keep the defaults when every variable is blank', () => {
    const blank = Object.fromEntries(
      [MINORS, ...NUMBERS.map(([name]) => name)].map((n) => [n, '']),
    );
    expect(loadConfig(makeMessengerTestEnv(blank)).messenger?.safety).toEqual(DEFAULTS);
  });

  it.each(NUMBERS)('read %s from 1 to 1000 and change nothing else', (name, field) => {
    for (const value of [1, 42, 1000]) {
      const cfg = loadConfig(makeMessengerTestEnv({ [name]: String(value) }));
      expect(cfg.messenger?.safety).toEqual({ ...DEFAULTS, [field]: value });
    }
  });

  it.each(NUMBERS)('refuse a malformed %s', (name) => {
    for (const value of ['0', '1001', '-1', '1.5', 'ten', '1e2', '0x10']) {
      expect(issuesOf(makeMessengerTestEnv({ [name]: value }))).toEqual([
        `${name} must be a whole number from 1 to 1000`,
      ]);
    }
  });

  it.each([
    ['0', false],
    ['1', true],
  ])('read the minors setting %s as %s', (value, minorsEnabled) => {
    const cfg = loadConfig(makeMessengerTestEnv({ [MINORS]: value }));
    expect(cfg.messenger?.safety).toEqual({ ...DEFAULTS, minorsEnabled });
  });

  it.each(['yes', 'true', '2', '01', 'on'])('refuse the minors setting %s', (value) => {
    expect(issuesOf(makeMessengerTestEnv({ [MINORS]: value }))).toEqual([
      `${MINORS} must be 0 or 1`,
    ]);
  });

  it.each([undefined, '0'])('are ignored while the flag is %s, even when malformed', (flag) => {
    const malformed = Object.fromEntries(
      [MINORS, ...NUMBERS.map(([name]) => name)].map((name) => [name, 'ten']),
    );
    const cfg = loadConfig({
      ...makeValidTestEnv(),
      ...malformed,
      DAYFLOW_MESSENGER_ENABLED: flag,
    });
    expect(cfg.messenger).toBeNull();
  });
});

describe('the list of test accounts', () => {
  const NAME = 'DAYFLOW_MESSENGER_ACCOUNTS';
  const [ONE, TWO] = ['01ARZ3NDEKTSV4RRFFQ69G5FAV', '01BX5ZZKBKACTAV9WEVGEMMVRZ'];

  it.each([undefined, '', '  '])('stops the start when it is %j', (value) => {
    expect(issuesOf(makeMessengerTestEnv({ [NAME]: value }))).toEqual([
      `${NAME} is required when DAYFLOW_MESSENGER_ENABLED=1: account IDs, or "everyone"`,
    ]);
  });

  it('is everyone only when it says so', () => {
    const cfg = loadConfig(makeMessengerTestEnv({ [NAME]: 'everyone' }));
    expect(cfg.messenger).not.toBeNull();
    expect(cfg.messenger?.accounts).toBeNull();
  });

  it('holds the named accounts', () => {
    const cfg = loadConfig(makeMessengerTestEnv({ [NAME]: ` ${ONE}, ${TWO} ` }));
    expect(cfg.messenger?.accounts).toEqual(new Set([ONE, TWO]));
  });

  it.each([
    ',',
    'Everyone',
    `everyone,${ONE}`,
    `${ONE},`,
    `${ONE} ${TWO}`,
    'person@example.test',
    ONE.toLowerCase(),
    `${ONE}X`,
  ])('stops the start for %s, without repeating it', (value) => {
    expect(issuesOf(makeMessengerTestEnv({ [NAME]: value }))).toEqual([
      `${NAME} must be account IDs, separated by commas, or "everyone"`,
    ]);
  });
});

describe('scripts/messenger-keys.mjs', () => {
  it('produces settings the relay accepts, with a matching public key', () => {
    const made = generateMessengerEnv();
    const env = { ...makeValidTestEnv(), ...made, DAYFLOW_MESSENGER_ENABLED: '1' };
    // Who may use messages is the operator's decision, so the script leaves it out.
    expect(issuesOf(env)).toEqual([expect.stringContaining('DAYFLOW_MESSENGER_ACCOUNTS')]);
    const cfg = loadConfig({ ...env, DAYFLOW_MESSENGER_ACCOUNTS: 'everyone' });
    expect(cfg.messenger?.serverName).toBe('localhost');

    const decode = (value: string): string => Buffer.from(value, 'base64').toString('utf8');
    const spki = (key: Parameters<typeof createPublicKey>[0]): string =>
      createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString();
    expect(spki(decode(made.SYNAPSE_JWT_PUBLIC_KEY))).toBe(
      spki(createPrivateKey(decode(made.DAYFLOW_MATRIX_JWT_PRIVATE_KEY))),
    );
  });

  it('never repeats a secret', () => {
    const first = generateMessengerEnv();
    const second = generateMessengerEnv();
    const secretNames = Object.keys(first).filter((n) => /KEY|SECRET|PASSWORD/.test(n));
    expect(secretNames).toHaveLength(8);
    const values = [first, second].flatMap((env: Env) => secretNames.map((n) => env[n]));
    expect(new Set(values).size).toBe(16);
  });
});

describe('newMatrixIdentifiers', () => {
  it('returns random identifiers in the expected form', () => {
    const made = Array.from({ length: 1000 }, newMatrixIdentifiers);
    for (const { localpart, matrixDeviceId } of made) {
      expect(localpart).toMatch(/^u[0-9a-f]{32}$/);
      expect(matrixDeviceId).toMatch(/^[0-9a-f]{32}$/);
    }
    const random = made.flatMap((d) => [d.localpart.slice(1), d.matrixDeviceId]);
    expect(new Set(random).size).toBe(2000);
  });
});
