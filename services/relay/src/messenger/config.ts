import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';

/** Limits and switches that protect people from unwanted contact. */
export interface SafetySettings {
  /** Messaging for people under 18. Off until counsel has approved the rules (H-5). */
  readonly minorsEnabled: boolean;
  readonly invitesPerDay: number;
  /** Replaces `invitesPerDay` while an account is younger than `newAccountDays`. */
  readonly newAccountInvitesPerDay: number;
  readonly newAccountDays: number;
  readonly pendingRequestsMax: number;
  readonly wrongCodesPerHour: number;
  readonly reportsPerDay: number;
}

export const DEFAULT_SAFETY: SafetySettings = {
  minorsEnabled: false,
  invitesPerDay: 10,
  newAccountInvitesPerDay: 3,
  newAccountDays: 7,
  pendingRequestsMax: 20,
  wrongCodesPerHour: 5,
  reportsPerDay: 10,
};

export interface PushConfig {
  /** P-256. Its public half is given to browsers. */
  readonly vapidKey: KeyObject;
  /** `mailto:` or `https:` address that push services may use to reach the operator. */
  readonly subject: string;
  /** The same value as Synapse's policy module has. */
  readonly gatewayUrl: string;
}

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
  readonly safety: SafetySettings;
  /** Web Push for messages. Null or missing: no alerts, and no pusher is offered. */
  readonly push?: PushConfig | null;
  /** The only accounts that may use messages, for a trial. Null: everyone, by explicit choice. */
  readonly accounts: ReadonlySet<string> | null;
  /** Every account may use Matrix and reach every other, with nothing to set up. */
  readonly openDirectory?: boolean;
  /** Readable messages and reactions, as well as encrypted ones. */
  readonly plaintext?: boolean;
  /** Calls through LiveKit. Missing or null: there are none. */
  readonly calls?: CallSettings | null;
}

export interface CallSettings {
  /** Origin of LiveKit that the browser opens a WebSocket to. */
  readonly publicUrl: string;
  /** Origin that the relay asks. */
  readonly internalUrl: string;
  readonly apiKey: string;
  /** Whoever holds it can put anyone into any call. */
  readonly apiSecret: string;
}

/** Whether the messenger is on for this account. */
export const isOnFor = ({ accounts }: MessengerConfig, accountId: string): boolean =>
  accounts === null || accounts.has(accountId);

export interface MessengerEnv {
  readonly DAYFLOW_MESSENGER_ENABLED: '0' | '1';
  readonly DAYFLOW_MATRIX_SERVER_NAME?: string | undefined;
  readonly DAYFLOW_MATRIX_PUBLIC_URL?: string | undefined;
  readonly DAYFLOW_MATRIX_INTERNAL_URL?: string | undefined;
  readonly DAYFLOW_MATRIX_JWT_PRIVATE_KEY?: string | undefined;
  readonly DAYFLOW_MATRIX_POLICY_SECRET?: string | undefined;
  readonly DAYFLOW_MATRIX_OPEN_DIRECTORY?: string | undefined;
  readonly DAYFLOW_MATRIX_PLAINTEXT?: string | undefined;
  readonly DAYFLOW_MESSENGER_MINORS_ENABLED?: string | undefined;
  readonly DAYFLOW_MESSENGER_INVITES_PER_DAY?: string | undefined;
  readonly DAYFLOW_MESSENGER_NEW_ACCOUNT_INVITES_PER_DAY?: string | undefined;
  readonly DAYFLOW_MESSENGER_NEW_ACCOUNT_DAYS?: string | undefined;
  readonly DAYFLOW_MESSENGER_PENDING_REQUESTS_MAX?: string | undefined;
  readonly DAYFLOW_MESSENGER_WRONG_CODES_PER_HOUR?: string | undefined;
  readonly DAYFLOW_MESSENGER_REPORTS_PER_DAY?: string | undefined;
  readonly DAYFLOW_MESSENGER_ACCOUNTS?: string | undefined;
  readonly DAYFLOW_CALLS_ENABLED?: string | undefined;
  readonly DAYFLOW_LIVEKIT_URL?: string | undefined;
  readonly DAYFLOW_LIVEKIT_INTERNAL_URL?: string | undefined;
  readonly DAYFLOW_LIVEKIT_API_KEY?: string | undefined;
  readonly DAYFLOW_LIVEKIT_API_SECRET?: string | undefined;
  readonly DAYFLOW_WEBPUSH_PRIVATE_KEY?: string | undefined;
  readonly DAYFLOW_WEBPUSH_SUBJECT?: string | undefined;
  readonly DAYFLOW_MATRIX_PUSH_GATEWAY_URL?: string | undefined;
}

const SERVER_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/;
const POLICY_SECRET = /^[A-Za-z0-9_-]{43,}$/;
/** As `newUlid` makes them. */
const ACCOUNT_ID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const MAX_LIMIT = 1000;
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

function parseSwitch(raw: string | undefined, label: string, fallback: boolean): boolean {
  const value = raw?.trim();
  if (!value) return fallback;
  if (value !== '0' && value !== '1') throw new Error(`${label} must be 0 or 1`);
  return value === '1';
}

function parseLimit(raw: string | undefined, label: string, fallback: number): number {
  const value = raw?.trim();
  if (!value) return fallback;
  // Zero is refused, because it could be read as "no limit".
  if (!/^[1-9]\d{0,3}$/.test(value) || Number(value) > MAX_LIMIT) {
    throw new Error(`${label} must be a whole number from 1 to ${MAX_LIMIT}`);
  }
  return Number(value);
}

/** The browser opens a WebSocket: wss, or ws on a loopback host. */
function parseSocketOrigin(raw: string | undefined, label: string): string {
  const value = required(raw, label);
  const url = URL.canParse(value) ? new URL(value) : null;
  const isOrigin = url !== null && url.pathname === '/' && !/[?#@]/.test(value);
  const isAllowed =
    url?.protocol === 'wss:' || (url?.protocol === 'ws:' && LOOPBACK_HOSTS.includes(url.hostname));
  if (!isOrigin || !isAllowed) {
    throw new Error(`${label} must be wss, or ws on a loopback host, with no path or query`);
  }
  return `${url.protocol}//${url.host}`;
}

function parseMatching(raw: string | undefined, label: string, pattern: RegExp, shape: string) {
  const value = required(raw, label);
  if (!pattern.test(value)) throw new Error(`${label} must be ${shape}`);
  return value;
}

/** Null when calls are off. Throws when they are on and something is missing. */
function parseCalls(env: MessengerEnv): CallSettings | null {
  if (!parseSwitch(env.DAYFLOW_CALLS_ENABLED, 'DAYFLOW_CALLS_ENABLED', false)) return null;
  return {
    publicUrl: parseSocketOrigin(env.DAYFLOW_LIVEKIT_URL, 'DAYFLOW_LIVEKIT_URL'),
    internalUrl: parseOrigin(
      env.DAYFLOW_LIVEKIT_INTERNAL_URL,
      'DAYFLOW_LIVEKIT_INTERNAL_URL',
      false,
    ),
    apiKey: parseMatching(
      env.DAYFLOW_LIVEKIT_API_KEY,
      'DAYFLOW_LIVEKIT_API_KEY',
      /^[A-Za-z0-9_-]{8,}$/,
      'at least 8 base64url characters',
    ),
    apiSecret: parseMatching(
      env.DAYFLOW_LIVEKIT_API_SECRET,
      'DAYFLOW_LIVEKIT_API_SECRET',
      POLICY_SECRET,
      'at least 43 base64url characters (32 random bytes)',
    ),
  };
}

/** All three or none: half a setup must not look like working alerts. */
function parsePush(env: MessengerEnv): PushConfig | null {
  const raw = env.DAYFLOW_WEBPUSH_PRIVATE_KEY?.trim();
  const subject = env.DAYFLOW_WEBPUSH_SUBJECT?.trim();
  const gatewayUrl = env.DAYFLOW_MATRIX_PUSH_GATEWAY_URL?.trim();
  if (!raw && !subject && !gatewayUrl) return null;
  const names =
    'DAYFLOW_WEBPUSH_PRIVATE_KEY, DAYFLOW_WEBPUSH_SUBJECT and DAYFLOW_MATRIX_PUSH_GATEWAY_URL';
  if (!raw || !subject || !gatewayUrl) throw new Error(`${names} must be set together`);
  if (!/^(mailto:|https:)/.test(subject)) {
    throw new Error('DAYFLOW_WEBPUSH_SUBJECT must begin with mailto: or https:');
  }
  if (
    !URL.canParse(gatewayUrl) ||
    new URL(gatewayUrl).pathname !== '/_matrix/push/v1/notify' ||
    !/^https?:/.test(gatewayUrl)
  ) {
    throw new Error(
      'DAYFLOW_MATRIX_PUSH_GATEWAY_URL must be an http or https URL with the path /_matrix/push/v1/notify',
    );
  }
  let vapidKey: KeyObject | null = null;
  try {
    vapidKey = createPrivateKey(
      raw.startsWith('-----') ? raw : Buffer.from(raw, 'base64').toString('utf8'),
    );
  } catch {
    // The cause can quote the value.
  }
  if (vapidKey?.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error(
      'DAYFLOW_WEBPUSH_PRIVATE_KEY must be a P-256 private key in PEM, or its base64',
    );
  }
  return { vapidKey, subject, gatewayUrl };
}

const EVERYONE = 'everyone';

function parseAccounts(raw: string | undefined): ReadonlySet<string> | null {
  const label = 'DAYFLOW_MESSENGER_ACCOUNTS';
  // Never a default: a forgotten list must not open the messenger to everyone.
  const value = raw?.trim();
  if (!value) {
    throw new Error(
      `${label} is required when DAYFLOW_MESSENGER_ENABLED=1: account IDs, or "${EVERYONE}"`,
    );
  }
  if (value === EVERYONE) return null;
  const ids = value.split(',').map((id) => id.trim());
  // Also an empty entry: a slip here must never open the messenger to everyone.
  if (!ids.every((id) => ACCOUNT_ID.test(id))) {
    throw new Error(`${label} must be account IDs, separated by commas, or "${EVERYONE}"`);
  }
  return new Set(ids);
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

  const limit = (
    name: Exclude<keyof MessengerEnv, 'DAYFLOW_MESSENGER_ENABLED'>,
    fallback: number,
  ): number | null => attempt(() => parseLimit(env[name], name, fallback));
  const minorsEnabled = attempt(() =>
    parseSwitch(
      env.DAYFLOW_MESSENGER_MINORS_ENABLED,
      'DAYFLOW_MESSENGER_MINORS_ENABLED',
      DEFAULT_SAFETY.minorsEnabled,
    ),
  );
  const invitesPerDay = limit('DAYFLOW_MESSENGER_INVITES_PER_DAY', DEFAULT_SAFETY.invitesPerDay);
  const newAccountInvitesPerDay = limit(
    'DAYFLOW_MESSENGER_NEW_ACCOUNT_INVITES_PER_DAY',
    DEFAULT_SAFETY.newAccountInvitesPerDay,
  );
  const newAccountDays = limit('DAYFLOW_MESSENGER_NEW_ACCOUNT_DAYS', DEFAULT_SAFETY.newAccountDays);
  const pendingRequestsMax = limit(
    'DAYFLOW_MESSENGER_PENDING_REQUESTS_MAX',
    DEFAULT_SAFETY.pendingRequestsMax,
  );
  const wrongCodesPerHour = limit(
    'DAYFLOW_MESSENGER_WRONG_CODES_PER_HOUR',
    DEFAULT_SAFETY.wrongCodesPerHour,
  );
  const reportsPerDay = limit('DAYFLOW_MESSENGER_REPORTS_PER_DAY', DEFAULT_SAFETY.reportsPerDay);
  const openDirectory = attempt(() =>
    parseSwitch(env.DAYFLOW_MATRIX_OPEN_DIRECTORY, 'DAYFLOW_MATRIX_OPEN_DIRECTORY', false),
  );
  const plaintext = attempt(() =>
    parseSwitch(env.DAYFLOW_MATRIX_PLAINTEXT, 'DAYFLOW_MATRIX_PLAINTEXT', false),
  );
  // Checked by the number of issues below, because null is a valid value.
  const accounts = attempt(() => parseAccounts(env.DAYFLOW_MESSENGER_ACCOUNTS));
  const push = attempt(() => parsePush(env));

  const calls = attempt(() => parseCalls(env));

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
    policySecret === null ||
    minorsEnabled === null ||
    invitesPerDay === null ||
    newAccountInvitesPerDay === null ||
    newAccountDays === null ||
    pendingRequestsMax === null ||
    wrongCodesPerHour === null ||
    reportsPerDay === null
  ) {
    return { config: null, issues, secrets: [] };
  }
  return {
    config: {
      serverName,
      publicUrl,
      internalUrl,
      jwtPrivateKey,
      policySecret,
      safety: {
        minorsEnabled,
        invitesPerDay,
        newAccountInvitesPerDay,
        newAccountDays,
        pendingRequestsMax,
        wrongCodesPerHour,
        reportsPerDay,
      },
      accounts,
      openDirectory: openDirectory === true,
      plaintext: plaintext === true,
      calls,
      push,
    },
    issues,
    secrets: [
      required(env.DAYFLOW_MATRIX_JWT_PRIVATE_KEY, 'DAYFLOW_MATRIX_JWT_PRIVATE_KEY'),
      // The body of the PEM form, whichever form was configured.
      jwtPrivateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
      policySecret,
      ...(calls ? [calls.apiSecret] : []),
      ...(env.DAYFLOW_WEBPUSH_PRIVATE_KEY ? [env.DAYFLOW_WEBPUSH_PRIVATE_KEY.trim()] : []),
    ],
  };
}
