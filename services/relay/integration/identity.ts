import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect } from 'vitest';
import { computeTotpAtStep } from '../src/crypto/totp.js';
import type { Member, RealRelay } from './real-relay.js';
import type { LiveRelay, Person } from './relay-harness.js';
import { type Answer, type Json, matrix, object, type Session, text } from './support.js';

/**
 * Identity keys as a client makes them, and the way to a permission to replace them. The checks go
 * through the relay in the test process, on the same database as the shipped one that Synapse asks.
 */

const DAY_AND_MORE_SECONDS = 25 * 60 * 60;
/** Every time the choice of the method looks at. */
const TIMES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  accounts: ['id', ['created_at', 'email_verified_at']],
  passkey_credentials: ['account_id', ['created_at']],
  totp_factors: ['account_id', ['created_at', 'verified_at']],
  refresh_sessions: ['account_id', ['created_at']],
  audit_events: ['account_id', ['created_at']],
};
export const UPLOAD = '/_matrix/client/v3/keys/device_signing/upload';

export interface RelayAnswer {
  readonly status: number;
  readonly body: Json;
  readonly code: string;
}
export async function call(
  live: LiveRelay,
  who: Person,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
): Promise<RelayAnswer> {
  const res = await live.app.inject({
    method,
    url,
    remoteAddress: who.remoteAddress,
    headers: { authorization: `Bearer ${who.accessToken}` },
    ...(payload ? { payload } : {}),
  });
  const body = object(res.json());
  return { status: res.statusCode, body, code: String(object(body['error'])['code'] ?? '') };
}

/** 25 hours pass for this account: what the database knows about it moves into the past. */
export async function aDayLater(live: LiveRelay, accountId: string): Promise<void> {
  for (const [table, [key, columns]] of Object.entries(TIMES)) {
    const moved = columns.map((c) => `${c} = ${c} - $1 * INTERVAL '1 second'`).join(', ');
    await live.owner.query(`UPDATE ${table} SET ${moved} WHERE ${key} = $2`, [
      DAY_AND_MORE_SECONDS,
      accountId,
    ]);
  }
}

const unpadded = (bytes: Buffer): string => bytes.toString('base64').replace(/=+$/, '');
/** Matrix signs JSON with sorted keys and without spaces. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`).join(',')}}`;
};

interface Pair {
  readonly publicKey: string;
  readonly privateKey: KeyObject;
}
const newPair = (): Pair => {
  const pair = generateKeyPairSync('ed25519');
  const raw = pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { publicKey: unpadded(raw), privateKey: pair.privateKey };
};

export interface Identity {
  /** The new public master key, as the permission names it. */
  readonly masterKey: string;
  /** The body of the upload: the master key and the two keys it signs. */
  readonly body: Json;
}

/** Three new identity keys of this person. `signedBy` another master key makes Synapse refuse them. */
export function newIdentity(userId: string, { badSignature = false } = {}): Identity {
  const master = newPair();
  const signer = badSignature ? newPair() : master;
  const part = (usage: string, pair: Pair): Json => {
    const key = {
      user_id: userId,
      usage: [usage],
      keys: { [`ed25519:${pair.publicKey}`]: pair.publicKey },
    };
    const signature = unpadded(sign(null, Buffer.from(canonical(key)), signer.privateKey));
    return { ...key, signatures: { [userId]: { [`ed25519:${master.publicKey}`]: signature } } };
  };
  return {
    masterKey: master.publicKey,
    body: {
      master_key: {
        user_id: userId,
        usage: ['master'],
        keys: { [`ed25519:${master.publicKey}`]: master.publicKey },
      },
      self_signing_key: part('self_signing', newPair()),
      user_signing_key: part('user_signing', newPair()),
    },
  };
}

export const upload = (who: Session, body: Json): Promise<Answer> =>
  matrix('POST', UPLOAD, { token: who.token, body });

/** The public master key that Synapse has stored for this person, as they see it themselves. */
export async function storedMasterKey(who: Session): Promise<string | null> {
  const { status, json } = await matrix('POST', '/_matrix/client/v3/keys/query', {
    token: who.token,
    body: { device_keys: { [who.userId]: [] } },
  });
  expect(status).toBe(200);
  const keys = object(object(object(json['master_keys'])[who.userId])['keys']);
  const [value] = Object.values(keys);
  return typeof value === 'string' ? value : null;
}

/** Someone whose authenticator counts: set up, 25 hours ago, and signed in again since. */
export interface Owner {
  readonly who: Person;
  readonly member: Member;
  readonly secret: string;
}

export async function settledOwner(relay: RealRelay): Promise<Owner> {
  const live = relay.live();
  const first = await relay.newPerson();
  const setup = await call(live, first, 'POST', '/v1/auth/totp/enroll', {});
  expect(setup.status).toBe(200);
  const secret = text(setup.body['secret']);
  const code = await unusedCode(secret);
  const done = await call(live, first, 'POST', '/v1/auth/totp/verify', { code });
  expect(done.status).toBe(200);
  await aDayLater(live, first.accountId);
  const who = await live.signIn(first.email, { cookie: first.deviceCookie });
  return { who, secret, member: await relay.openSession(who) };
}

const STEP_MS = 30_000;
/** The steps of each secret whose code this file has used. The relay takes every code once. */
const usedSteps = new Map<string, Set<number>>();
const stepNow = (): number => Math.floor(Date.now() / STEP_MS);
/** A code of this secret that was not used before; waits for the next one if all three were. */
async function unusedCode(secret: string): Promise<string> {
  const used = usedSteps.get(secret) ?? new Set<number>();
  usedSteps.set(secret, used);
  for (;;) {
    const now = stepNow();
    const step = [now, now + 1, now - 1].find((candidate) => !used.has(candidate));
    if (step !== undefined) {
      used.add(step);
      return computeTotpAtStep(secret, step);
    }
    await sleep(STEP_MS - (Date.now() % STEP_MS) + 50);
  }
}

/** A fresh proof by the authenticator. A refused code is followed by the next unused one. */
export async function proofByCode(
  live: LiveRelay,
  owner: Owner,
  checkId: unknown,
): Promise<string> {
  const refusals: string[] = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const answer = await call(live, owner.who, 'POST', '/v1/auth/step-up/verify', {
      checkId,
      method: 'totp',
      code: await unusedCode(owner.secret),
    });
    if (answer.status === 200) return text(answer.body['proof']);
    refusals.push(`${answer.status} ${answer.code}`);
  }
  throw new Error(`No code of the authenticator was accepted: ${refusals.join(', ')}`);
}

/** Check, proof and permission, tied to `masterKey` if one is given. Returns the permission's ID. */
export async function permissionFor(
  relay: RealRelay,
  owner: Owner,
  masterKey?: string,
): Promise<string> {
  const live = relay.live();
  const check = await call(live, owner.who, 'POST', '/v1/messenger/identity-check', { way: 'now' });
  expect(check.status).toBe(200);
  const stepUpProof = await proofByCode(live, owner, check.body['checkId']);
  const request = { way: 'now', stepUpProof };
  const permission = await call(
    live,
    owner.who,
    'POST',
    '/v1/messenger/reset-permissions',
    request,
  );
  expect(permission.status).toBe(200);
  const id = text(permission.body['permissionId']);
  if (masterKey !== undefined) {
    const tied = await call(live, owner.who, 'PUT', `/v1/messenger/reset-permissions/${id}/key`, {
      masterKey,
    });
    expect(tied.status).toBe(200);
  }
  return id;
}

export interface Trace {
  readonly state: string | null;
  readonly marks: number;
  readonly audit: readonly string[];
}

/** What using a permission left behind in the relay's database. */
export async function traceOf(live: LiveRelay, accountId: string, id: string): Promise<Trace> {
  const one = async (sql: string, values: readonly unknown[]) =>
    (await live.owner.query<{ readonly value: string }>(sql, [...values])).rows.map(
      (row) => row.value,
    );
  const [state] = await one(
    'SELECT state AS value FROM messenger_reset_permissions WHERE id = $1',
    [id],
  );
  const marks = await one('SELECT id AS value FROM messenger_restart_marks WHERE id = $1', [id]);
  const audit = await one(
    `SELECT event_type AS value FROM audit_events
     WHERE account_id = $1 AND event_type LIKE 'messenger.restart%' ORDER BY created_at, id`,
    [accountId],
  );
  return { state: state ?? null, marks: marks.length, audit };
}

const V3 = '/_matrix/client/v3';
/** The four secrets of a recovery setup, as account data, and the key that locks them. */
export const SECRETS = [
  'm.cross_signing.master',
  'm.cross_signing.self_signing',
  'm.cross_signing.user_signing',
  'm.megolm_backup.v1',
] as const;
const dataPath = (who: Session, type: string): string =>
  `${V3}/user/${encodeURIComponent(who.userId)}/account_data/${type}`;

/** Stores one piece of account data as any Matrix session can. `{}` is how clients delete it. */
export const storeData = (who: Session, type: string, content: Json): Promise<Answer> =>
  matrix('PUT', dataPath(who, type), { token: who.token, body: content });

/** A new version of the key backup, without any key in it. Returns its number. */
export async function newBackup(who: Session): Promise<string> {
  const answer = await matrix('POST', `${V3}/room_keys/version`, {
    token: who.token,
    body: {
      algorithm: 'm.megolm_backup.v1.curve25519-aes-sha2',
      auth_data: { public_key: newPair().publicKey, signatures: {} },
    },
  });
  expect(answer.status).toBe(200);
  return text(answer.json['version']);
}

export const deleteBackup = (who: Session, version: string): Promise<Answer> =>
  matrix('DELETE', `${V3}/room_keys/version/${version}`, { token: who.token });

/** A complete recovery setup: key storage with its four secrets, and a key backup. */
export async function recoverySetup(who: Session): Promise<{ readonly version: string }> {
  const key = 'm.secret_storage.key.test';
  const stored = [
    await storeData(who, key, { algorithm: 'm.secret_storage.v1.aes-hmac-sha2' }),
    await storeData(who, 'm.secret_storage.default_key', { key: 'test' }),
  ];
  for (const secret of SECRETS) {
    stored.push(await storeData(who, secret, { encrypted: { test: { ciphertext: 'x' } } }));
  }
  expect(stored.map((answer) => answer.status)).toEqual(stored.map(() => 200));
  return { version: await newBackup(who) };
}

/** Everything of it that a plain Matrix session can delete. */
export async function deleteRecoverySetup(who: Session, version: string): Promise<void> {
  const types = ['m.secret_storage.key.test', 'm.secret_storage.default_key', ...SECRETS];
  for (const type of types) expect((await storeData(who, type, {})).status).toBe(200);
  expect((await deleteBackup(who, version)).status).toBe(200);
}

/** What Synapse's own tables hold of a recovery setup of this person. No user ID is returned. */
export async function setupRows(
  sql: (statement: string) => Promise<string>,
  who: Session,
): Promise<{ readonly data: string; readonly backups: string }> {
  const name = who.userId.replaceAll("'", "''");
  const data = await sql(
    `SELECT count(*) || ' rows, ' || count(*) FILTER (WHERE content = '{}') || ' emptied'
     FROM account_data WHERE user_id = '${name}'
       AND (account_data_type LIKE 'm.secret\\_storage.%' OR account_data_type LIKE 'm.cross\\_signing.%'
            OR account_data_type LIKE 'm.megolm\\_backup.%')`,
  );
  const backups = await sql(
    `SELECT count(*) || ' rows, ' || count(*) FILTER (WHERE deleted = 1) || ' marked deleted'
     FROM e2e_room_keys_versions WHERE user_id = '${name}'`,
  );
  return { data: data.trim(), backups: backups.trim() };
}
