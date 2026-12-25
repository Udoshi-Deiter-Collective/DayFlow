import { setTimeout as sleep } from 'node:timers/promises';
import { expect } from 'vitest';
import { codeOf } from '../src/auth/step-up-harness.js';
import type { Browsers, Device } from './browser.js';
import { type RealRelay, synapseSql } from './real-relay.js';
import type { Person } from './relay-harness.js';
import { text } from './support.js';

/** What several files about starting again need: a permission of the shipped relay. */

const DAY_AND_MORE_SECONDS = 25 * 60 * 60;
const TOTP_STEP_MS = 30_000;
/** Every time the choice of the method looks at. */
const TIMES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  accounts: ['id', ['created_at', 'email_verified_at']],
  passkey_credentials: ['account_id', ['created_at']],
  totp_factors: ['account_id', ['created_at', 'verified_at']],
  refresh_sessions: ['account_id', ['created_at']],
  audit_events: ['account_id', ['created_at']],
};

/** The public identity key that Synapse names now. */
export const masterKey = (userId: string): Promise<string> =>
  synapseSql(
    `SELECT (keydata::json->'keys')::text FROM e2e_cross_signing_keys
     WHERE user_id = '${userId}' AND keytype = 'master' ORDER BY stream_id DESC LIMIT 1`,
  );

export interface Permit {
  readonly person: Person;
  readonly permissionId: string;
  readonly secret: string;
  /** The step of the authenticator code that the check took. No code up to it works again. */
  readonly usedStep: number;
}

async function permit(relay: RealRelay, person: Person, secret: string): Promise<Permit> {
  const check = await relay.api(person, 'POST', 'messenger/identity-check', { way: 'now' });
  expect(check.status).toBe(200);
  const usedStep = Math.floor(Date.now() / TOTP_STEP_MS) + 1;
  const answer = await relay.api(person, 'POST', 'auth/step-up/verify', {
    ...{ checkId: check.json['checkId'], method: 'totp' },
    code: codeOf(secret, 1),
  });
  expect(answer.status).toBe(200);
  const permission = await relay.api(person, 'POST', 'messenger/reset-permissions', {
    ...{ way: 'now', stepUpProof: answer.json['proof'] },
  });
  expect(permission.status).toBe(200);
  return { person, secret, usedStep, permissionId: text(permission.json['permissionId']) };
}

/** An authenticator that is older than a day, a new sign-in in this browser, and a permission. */
export async function withPermission(
  relay: RealRelay,
  browsers: Browsers,
  device: Device,
): Promise<Permit> {
  const { accountId, email } = device.person;
  const setup = await relay.api(device.person, 'POST', 'auth/totp/enroll', {});
  expect(setup.status).toBe(200);
  const secret = text(setup.json['secret']);
  const verified = await relay.api(device.person, 'POST', 'auth/totp/verify', {
    code: codeOf(secret),
  });
  expect(verified.status).toBe(200);
  for (const [table, [key, columns]] of Object.entries(TIMES)) {
    const moved = columns.map((c) => `${c} = ${c} - $1 * INTERVAL '1 second'`).join(', ');
    await relay
      .live()
      .owner.query(`UPDATE ${table} SET ${moved} WHERE ${key} = $2`, [
        DAY_AND_MORE_SECONDS,
        accountId,
      ]);
  }
  return permit(relay, await browsers.signIn(device.browser, email), secret);
}

/** A further identity check of the same person, with a code that was not used yet. */
export async function anotherPermission(relay: RealRelay, used: Permit): Promise<Permit> {
  while (Math.floor(Date.now() / TOTP_STEP_MS) + 1 <= used.usedStep) await sleep(1_000);
  return permit(relay, used.person, used.secret);
}
