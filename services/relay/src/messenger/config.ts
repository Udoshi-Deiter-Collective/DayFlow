import { createPublicKey, type KeyObject } from 'node:crypto';

export interface MessengerConfig {
  /** Permanent once accounts exist: it is part of every Matrix ID. */
  readonly serverName: string;
  /** Origin the browser talks to. */
  readonly publicUrl: string;
  /** Origin the relay talks to. */
  readonly internalUrl: string;
  /** Signs Matrix sign-ins. Whoever holds it can sign in as any Matrix user. */
  readonly jwtPrivateKey: KeyObject;
  /** Shared with the policy module inside Synapse. */
  readonly policySecret: string;
}

export interface MessengerEnv {
  readonly DAYFLOW_MESSENGER_ENABLED: '0' | '1';
  readonly DAYFLOW_MATRIX_SERVER_NAME?: string | undefined;
  readonly DAYFLOW_MATRIX_PUBLIC_URL?: string | undefined;
  readonly DAYFLOW_MATRIX_INTERNAL_URL?: string | undefined;
  readonly DAYFLOW_MATRIX_JWT_PRIVATE_KEY?: string | undefined;
  readonly DAYFLOW_MATRIX_POLICY_SECRET?: string | undefined;
}

const SERVER_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/;
const POLICY_SECRET = /^[A-Za-z0-9_-]{43,}$/;
const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

function required(raw: string | undefined, label: string): string {
  const value = raw?.trim();
  if (!value) throw new Error(`${label} is required when DAYFLOW_MESSENGER_ENABLED=1`);
  return value;
}

function parseServerName(raw: string | undefined): string {
  const label = 'DAYFLOW_MATRIX_SERVER_NAME';
  const value = required(raw, label);
  if (!SERVER_NAME.test(value)) {
    throw new Error(`${label} must be a lowercase host name, optionally with a port`);
  }
  return value;
}

function parseOrigin(raw: string | undefined, label: string, httpOnlyOnLoopback: boolean): string {
  const value = required(raw, label);
  const url = URL.canParse(value) ? new URL(value) : null;
  const isOrigin = url !== null && url.pathname === '/' && !/[?#@]/.test(value);
  const isAllowedScheme =
    url?.protocol === 'https:' ||
    (url?.protocol === 'http:' && (!httpOnlyOnLoopback || LOOPBACK_HOSTS.includes(url.hostname)));
  if (!isOrigin || !isAllowedScheme) {
    const scheme = httpOnlyOnLoopback ? 'https, or http on a loopback host,' : 'http or https,';
    throw new Error(`${label} must be ${scheme} with no path, query or login data`);
  }
  return url.origin;
}

function parsePolicySecret(raw: string | undefined): string {
  const label = 'DAYFLOW_MATRIX_POLICY_SECRET';
  const value = required(raw, label);
  if (!POLICY_SECRET.test(value)) {
    throw new Error(`${label} must be at least 43 base64url characters (32 random bytes)`);
  }
  return value;
}

const publicPart = (key: KeyObject): Buffer =>
  createPublicKey(key).export({ type: 'spki', format: 'der' });

/** Reads the messenger settings. Messages name the variable and never contain its value. */
export function parseMessengerConfig(
  env: MessengerEnv,
  relayKey: KeyObject | null,
  parseKey: (raw: string, label: string) => KeyObject,
): {
  readonly config: MessengerConfig | null;
  readonly issues: readonly string[];
  readonly secrets: readonly string[];
} {
  if (env.DAYFLOW_MESSENGER_ENABLED !== '1') return { config: null, issues: [], secrets: [] };

  const issues: string[] = [];
  const attempt = <T>(read: () => T): T | null => {
    try {
      return read();
    } catch (err) {
      issues.push(err instanceof Error ? err.message : 'Messenger configuration invalid');
      return null;
    }
  };

  const serverName = attempt(() => parseServerName(env.DAYFLOW_MATRIX_SERVER_NAME));
  const publicUrl = attempt(() =>
    parseOrigin(env.DAYFLOW_MATRIX_PUBLIC_URL, 'DAYFLOW_MATRIX_PUBLIC_URL', true),
  );
  const internalUrl = attempt(() =>
    parseOrigin(env.DAYFLOW_MATRIX_INTERNAL_URL, 'DAYFLOW_MATRIX_INTERNAL_URL', false),
  );
  const jwtPrivateKey = attempt(() => {
    const label = 'DAYFLOW_MATRIX_JWT_PRIVATE_KEY';
    const key = parseKey(required(env.DAYFLOW_MATRIX_JWT_PRIVATE_KEY, label), label);
    // Compared as keys, because the same key can be written as PEM or base64.
    if (relayKey && publicPart(key).equals(publicPart(relayKey))) {
      throw new Error(`${label} must differ from DAYFLOW_JWT_PRIVATE_KEY`);
    }
    return key;
  });
  const policySecret = attempt(() => parsePolicySecret(env.DAYFLOW_MATRIX_POLICY_SECRET));

  // The name can never change later, so a public server must not start on the development default.
  if (serverName?.split(':')[0] === 'localhost' && publicUrl?.startsWith('https:')) {
    issues.push(
      'DAYFLOW_MATRIX_SERVER_NAME must be chosen explicitly for a public server, not localhost',
    );
  }

  if (
    issues.length > 0 ||
    serverName === null ||
    publicUrl === null ||
    internalUrl === null ||
    jwtPrivateKey === null ||
    policySecret === null
  ) {
    return { config: null, issues, secrets: [] };
  }
  return {
    config: { serverName, publicUrl, internalUrl, jwtPrivateKey, policySecret },
    issues,
    secrets: [
      required(env.DAYFLOW_MATRIX_JWT_PRIVATE_KEY, 'DAYFLOW_MATRIX_JWT_PRIVATE_KEY'),
      // The body of the PEM form, whichever form was configured.
      jwtPrivateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
      policySecret,
    ],
  };
}
