import { execFile } from 'node:child_process';
import { createPrivateKey, type KeyObject, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SignJWT } from 'jose';
import { newMatrixIdentifiers } from '../src/messenger/identifiers.js';

export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Run pnpm test:messenger:integration`);
  return value;
}

export const SYNAPSE_URL = required('MESSENGER_IT_SYNAPSE_URL');
export const MATRIX_PROXY_URL = required('MESSENGER_IT_MATRIX_PROXY_URL');
export const RELAY_PROXY_URL = required('MESSENGER_IT_RELAY_PROXY_URL');
export const POLICY_SECRET = required('DAYFLOW_MATRIX_POLICY_SECRET');
const STUB_URL = required('MESSENGER_IT_STUB_URL');
const ENV_FILE = required('MESSENGER_IT_ENV_FILE');
/**
 * The Compose project of this run, and the start of the name of every container that a test starts
 * by hand. One of six test slots and nothing else: no command here may ever address the production
 * containers, or those of a run in another slot.
 */
export const PROJECT = required('MESSENGER_IT_PROJECT');
if (!/^dayflow-messenger-test(-s[1-5])?$/.test(PROJECT)) {
  throw new Error(`MESSENGER_IT_PROJECT is not a project of the tests: ${PROJECT}`);
}
const JWT_KEY = createPrivateKey(
  Buffer.from(required('DAYFLOW_MATRIX_JWT_PRIVATE_KEY'), 'base64').toString('utf8'),
);

/** Far above any expected answer, so that a request that hangs fails its test. */
export const REQUEST_TIMEOUT_MS = 30_000;

export type Json = Readonly<Record<string, unknown>>;
export interface Answer {
  readonly status: number;
  readonly json: Json;
}

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const object = (value: unknown): Json => (isObject(value) ? value : {});
export function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Expected text in the answer');
  return value;
}

export async function matrix(
  method: string,
  path: string,
  options: { readonly token?: string; readonly body?: unknown; readonly base?: string } = {},
): Promise<Answer> {
  const { token, body, base = SYNAPSE_URL } = options;
  const res = await fetch(`${base}${path}`, {
    method,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const parsed: unknown = await res.json().catch(() => null);
  return { status: res.status, json: object(parsed) };
}

export interface TokenChanges {
  readonly key?: KeyObject;
  readonly issuer?: string;
  readonly audience?: string;
  readonly expiresAt?: number;
}

/** Written out rather than taken from the relay, so that the tests check the agreed contract. */
export function signToken(localpart: string, changes: TokenChanges = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = changes.expiresAt ?? now + 60;
  return new SignJWT()
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuer(changes.issuer ?? 'dayflow-relay')
    .setAudience(changes.audience ?? 'dayflow-synapse')
    .setSubject(localpart)
    .setIssuedAt(expiresAt - 60)
    .setNotBefore(expiresAt - 60)
    .setExpirationTime(expiresAt)
    .sign(changes.key ?? JWT_KEY);
}

export const tokenLogin = (token: string, deviceId: string): Promise<Answer> =>
  matrix('POST', '/_matrix/client/v3/login', {
    body: { type: 'org.matrix.login.jwt', token, device_id: deviceId, refresh_token: true },
  });

export const newLocalpart = (): string => newMatrixIdentifiers().localpart;

export interface Session {
  readonly localpart: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly token: string;
  readonly refreshToken: string;
  readonly expiresInMs: number;
}

export async function login(
  localpart = newLocalpart(),
  deviceId: string = randomUUID(),
): Promise<Session> {
  const { status, json } = await tokenLogin(await signToken(localpart), deviceId);
  if (status !== 200) throw new Error(`Login failed: ${status} ${String(json['errcode'])}`);
  return {
    localpart,
    userId: text(json['user_id']),
    deviceId: text(json['device_id']),
    token: text(json['access_token']),
    refreshToken: text(json['refresh_token']),
    expiresInMs: Number(json['expires_in_ms']),
  };
}

/** The only form of a new room that the policy will accept (D-24, D-26). */
export const createRoomBody = (
  kind: 'direct' | 'group',
  invitees: readonly string[] = [],
): Json => ({
  preset: 'private_chat',
  creation_content: { 'my.dayflow.room_kind': kind },
  initial_state: [
    { type: 'm.room.guest_access', state_key: '', content: { guest_access: 'forbidden' } },
  ],
  ...(invitees.length === 0 ? {} : { invite: invitees }),
});

/** The content of a message as a client would encrypt it. Nobody can decrypt this one. */
export const encryptedEvent = (): Json => ({
  algorithm: 'm.megolm.v1.aes-sha2',
  ciphertext: randomUUID(),
  sender_key: randomUUID(),
  device_id: randomUUID(),
  session_id: randomUUID(),
});

export type PolicyMode =
  | 'allow'
  | 'allow_reset'
  | 'deny'
  | 'deny_invite'
  | 'deny_join'
  | 'deny_send'
  | 'deny_to_device'
  | 'slow'
  | 'error'
  | 'malformed'
  | 'truthy';

/** Sets the stub's behavior and clears its record. Waits for a stub that is still starting. */
export async function setPolicy(mode: PolicyMode): Promise<void> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const answer = await matrix('PUT', '/control', { base: STUB_URL, body: { mode } }).catch(
      () => null,
    );
    if (answer?.status === 200) return;
    if (Date.now() > deadline) throw new Error('The policy stub does not answer');
    await sleep(200);
  }
}

async function readStub(key: 'requests' | 'paths'): Promise<readonly unknown[]> {
  const { json } = await matrix('GET', '/control', { base: STUB_URL });
  const value = json[key];
  if (!Array.isArray(value)) throw new Error('The policy stub gave no record');
  return value;
}
/** The bodies the stub received with the right secret since the last `setPolicy`. */
export const policyRequests = async (): Promise<readonly Json[]> =>
  (await readStub('requests')).map(object);
/** Every path that reached the stub since the last `setPolicy`, whatever the secret. */
export const stubPaths = async (): Promise<readonly string[]> =>
  (await readStub('paths')).map(text);

/** What `docker compose config` makes of the shipped file alone, given only `settings`. */
export async function shippedConfig(
  settings: Readonly<Record<string, string>>,
  ...profiles: readonly string[]
): Promise<Json> {
  const { stdout } = await promisify(execFile)(
    'docker',
    [
      'compose',
      ...['-f', composeFile('docker-compose.yml'), '--env-file', '/dev/null'],
      ...profiles.flatMap((name) => ['--profile', name]),
      ...['config', '--format', 'json', '--no-env-resolution'],
    ],
    { env: { PATH: process.env['PATH'], HOME: process.env['HOME'], ...settings } },
  );
  return object(JSON.parse(stdout));
}

const composeFile = (name: string): string =>
  fileURLToPath(new URL(`../../../deploy/docker/${name}`, import.meta.url));

export const compose = (...args: readonly string[]): Promise<string> => composeWith({}, ...args);

/**
 * `settings` win over the env file, for this one command. The project is always `PROJECT`: this must
 * never address the production containers.
 */
export async function composeWith(
  settings: Readonly<Record<string, string>>,
  ...args: readonly string[]
): Promise<string> {
  return (await composeRun(settings, args)).toString('utf8');
}

/** What the command wrote, byte for byte: a file of a container, or a dump that is not text. */
export const composeBytes = (...args: readonly string[]): Promise<Buffer> => composeRun({}, args);

async function composeRun(
  settings: Readonly<Record<string, string>>,
  args: readonly string[],
): Promise<Buffer> {
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('COMPOSE_'));
  const env = { ...Object.fromEntries(inherited), ...settings };
  const { stdout } = await promisify(execFile)(
    'docker',
    [
      'compose',
      ...['-p', PROJECT],
      ...['-f', composeFile('docker-compose.yml')],
      ...['-f', composeFile('docker-compose.messenger-test.yml')],
      ...['--env-file', ENV_FILE],
      ...['--profile', 'messenger'],
      ...args,
    ],
    { env, maxBuffer: 512 * 1024 * 1024, encoding: 'buffer' },
  );
  return stdout;
}

async function isReachable(url: string): Promise<boolean> {
  const answer = await fetch(url, { signal: AbortSignal.timeout(1_000) }).catch(() => null);
  await answer?.body?.cancel();
  return answer?.status === 200;
}

/** Resolves at the first 200 from `/health`. */
export async function synapseHealthy(): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (!(await isReachable(`${SYNAPSE_URL}/health`))) {
    if (Date.now() > deadline) throw new Error('Synapse did not come back');
    await sleep(100);
  }
}

/** Apache looks up Synapse's address once, and a restarted container may have another. */
export async function restartProxy(): Promise<void> {
  await compose('restart', 'matrix-proxy');
  const deadline = Date.now() + 30_000;
  while (!(await isReachable(`${MATRIX_PROXY_URL}/_matrix/client/versions`))) {
    if (Date.now() > deadline) throw new Error('The proxy does not reach Synapse');
    await sleep(200);
  }
}
