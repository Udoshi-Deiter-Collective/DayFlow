import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeOf } from '../src/auth/step-up-harness.js';
import { newMasterKey } from '../src/messenger/reset-store-cases.js';
import { createLiveRelay, type LiveRelay, type Person } from './relay-harness.js';

/**
 * The identity check for starting messages again, on the relay as it is shipped and on the real
 * database: its role, its functions and its clock. Time passes by moving what the database knows
 * about the account into the past.
 */

let relay: LiveRelay;
beforeAll(async () => {
  relay = await createLiveRelay();
});
afterAll(() => relay.close());

const DAY_AND_MORE_SECONDS = 25 * 60 * 60;
const JUNK = 'x'.repeat(43);
/** Every time the choice of the method looks at. */
const TIMES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  accounts: ['id', ['created_at', 'email_verified_at']],
  passkey_credentials: ['account_id', ['created_at']],
  totp_factors: ['account_id', ['created_at', 'verified_at']],
  refresh_sessions: ['account_id', ['created_at']],
  audit_events: ['account_id', ['created_at']],
};

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly code: string;
}
const call = async (
  who: Person,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
): Promise<Answer> => {
  const res = await relay.app.inject({
    method,
    url,
    remoteAddress: who.remoteAddress,
    headers: { authorization: `Bearer ${who.accessToken}` },
    ...(payload ? { payload } : {}),
  });
  const body = res.json() as { error?: { code: string } } & Record<string, unknown>;
  return { status: res.statusCode, body, code: body.error?.code ?? '' };
};
/** 25 hours pass for this account. */
const aDayLater = async (accountId: string): Promise<void> => {
  for (const [table, [key, columns]] of Object.entries(TIMES)) {
    const moved = columns.map((c) => `${c} = ${c} - $1 * INTERVAL '1 second'`).join(', ');
    await relay.owner.query(`UPDATE ${table} SET ${moved} WHERE ${key} = $2`, [
      DAY_AND_MORE_SECONDS,
      accountId,
    ]);
  }
};
const permissions = async (accountId: string) =>
  (
    await relay.owner.query<{ state: string; method: string; master_key: string | null }>(
      'SELECT state, method, master_key FROM messenger_reset_permissions WHERE account_id = $1',
      [accountId],
    )
  ).rows;
/** Someone with an authenticator, right after setting it up. */
const withAuthenticator = async () => {
  const who = await relay.signIn();
  const setup = await call(who, 'POST', '/v1/auth/totp/enroll', {});
  expect(setup.status).toBe(200);
  const secret = setup.body['secret'] as string;
  const done = await call(who, 'POST', '/v1/auth/totp/verify', { code: codeOf(secret) });
  expect(done.status).toBe(200);
  return { who, secret };
};
const again = (who: Person): Promise<Person> =>
  relay.signIn(who.email, { cookie: who.deviceCookie });

describe('the identity check on the shipped relay', () => {
  it('gives a permission for a code of a settled authenticator, and ties it to one key', async () => {
    const { who: first, secret } = await withAuthenticator();
    const fresh = await call(first, 'GET', '/v1/messenger/identity-check');
    expect(fresh.body['choice']).toMatchObject({ kind: 'settling' });
    expect(await call(first, 'POST', '/v1/messenger/identity-check', { way: 'now' })).toMatchObject(
      { status: 409, code: 'WAY_NOT_OPEN' },
    );

    await aDayLater(first.accountId);
    expect((await call(first, 'GET', '/v1/messenger/identity-check')).body['choice']).toEqual({
      kind: 'sign_in_again',
      method: 'totp',
    });
    const who = await again(first);
    expect((await call(who, 'GET', '/v1/messenger/identity-check')).body).toMatchObject({
      choice: { kind: 'now', method: 'totp' },
      afterLoss: [{ lost: ['totp'], choice: { kind: 'after_wait', method: 'email', why: 'lost' } }],
    });

    const check = await call(who, 'POST', '/v1/messenger/identity-check', { way: 'now' });
    expect(check.body).toMatchObject({ methods: ['totp', 'recovery_code'] });
    const answer = await call(who, 'POST', '/v1/auth/step-up/verify', {
      checkId: check.body['checkId'],
      method: 'totp',
      code: codeOf(secret, 1),
    });
    expect(answer.status).toBe(200);
    const stepUpProof = answer.body['proof'];
    const request = { way: 'now', stepUpProof };
    const permission = await call(who, 'POST', '/v1/messenger/reset-permissions', request);
    expect(permission.status).toBe(200);
    expect(Date.parse(permission.body['expiresAt'] as string) - Date.now()).toBeLessThanOrEqual(
      10 * 60_000,
    );
    expect(await call(who, 'POST', '/v1/messenger/reset-permissions', request)).toMatchObject({
      status: 403,
      code: 'STEP_UP_REQUIRED',
    });

    const url = `/v1/messenger/reset-permissions/${String(permission.body['permissionId'])}/key`;
    const masterKey = newMasterKey();
    expect((await call(who, 'PUT', url, { masterKey })).body).toEqual(permission.body);
    expect((await call(who, 'PUT', url, { masterKey })).status).toBe(200);
    expect(await call(who, 'PUT', url, { masterKey: newMasterKey() })).toMatchObject({
      status: 403,
      code: 'STEP_UP_REQUIRED',
    });
    expect(await permissions(who.accountId)).toEqual([
      { state: 'granted', method: 'totp', master_key: masterKey },
    ]);
    // Nothing about it reaches the log of requests.
    expect(relay.logText()).not.toMatch(/identity-check|reset-permissions/);
  });

  it('the patient attacker with a stolen session gets nothing, today or after 25 hours', async () => {
    const { who: first, secret } = await withAuthenticator();
    await aDayLater(first.accountId);
    const owner = await again(first);
    // The thief holds what the owner's browser holds, and no factor.
    const thief = owner;
    const add = await call(thief, 'POST', '/v1/auth/passkey/register/options', {});
    expect(add).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
    const off = await call(thief, 'DELETE', '/v1/auth/totp', { code: '000000' });
    expect(off.status).toBeGreaterThanOrEqual(400);
    const replace = await call(thief, 'POST', '/v1/auth/totp/enroll', {});
    expect(replace).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });

    const tries = async (who: Person): Promise<void> => {
      const check = await call(who, 'POST', '/v1/messenger/identity-check', { way: 'now' });
      const { checkId } = check.body;
      const email = await call(who, 'POST', '/v1/auth/step-up/email/start', { checkId });
      expect(email).toMatchObject({ status: 400, code: 'STEP_UP_METHOD_NOT_ALLOWED' });
      const opened = await call(who, 'POST', '/v1/auth/step-up', {
        purpose: 'messenger.start_again',
      });
      expect(opened.status).toBe(400);
      for (const stepUpProof of [JUNK, String(checkId)]) {
        const asked = await call(who, 'POST', '/v1/messenger/reset-permissions', {
          way: 'now',
          stepUpProof,
        });
        expect(asked).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
      }
      const tied = await call(
        who,
        'PUT',
        `/v1/messenger/reset-permissions/${String(checkId)}/key`,
        {
          masterKey: newMasterKey(),
        },
      );
      expect(tied).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
    };
    await tries(thief);
    await aDayLater(thief.accountId);
    await tries(thief);
    expect(await permissions(thief.accountId)).toEqual([]);
    expect((await relay.repo.listPasskeys(thief.accountId)).length).toBe(0);
    // The owner still can.
    const check = await call(owner, 'POST', '/v1/messenger/identity-check', { way: 'now' });
    const answer = await call(owner, 'POST', '/v1/auth/step-up/verify', {
      checkId: check.body['checkId'],
      method: 'totp',
      code: codeOf(secret, 1),
    });
    expect(answer.status).toBe(200);
  });
});
