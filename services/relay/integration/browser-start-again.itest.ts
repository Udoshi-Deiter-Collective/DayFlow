import type { Request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { codeOf } from '../src/auth/step-up-harness.js';
import {
  connectPeople,
  type Device,
  openMessenger,
  pathOf,
  say,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import { synapseSql, useRealRelay } from './real-relay.js';
import type { Person } from './relay-harness.js';
import { text } from './support.js';

/**
 * Starting messages again in a real browser, with a permission of the shipped relay (K3, L2).
 *
 * Synapse does not ask the relay yet: that guard is another plan, and without it Synapse answers
 * every new identity with a question that nobody here can answer. So this file proves the way up
 * to Synapse's door, and that its no changes nothing. The way through follows with the guard.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const lab = ({ browser }: Device) => browser.lab;
const DAY_AND_MORE_SECONDS = 25 * 60 * 60;
/** Every time the choice of the method looks at. */
const TIMES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  accounts: ['id', ['created_at', 'email_verified_at']],
  passkey_credentials: ['account_id', ['created_at']],
  totp_factors: ['account_id', ['created_at', 'verified_at']],
  refresh_sessions: ['account_id', ['created_at']],
  audit_events: ['account_id', ['created_at']],
};
const isIdentityUpload = (request: Request): boolean =>
  pathOf(request).endsWith('/keys/device_signing/upload');

const masterKey = (userId: string): Promise<string> =>
  synapseSql(
    `SELECT (keydata::json->'keys')::text FROM e2e_cross_signing_keys
     WHERE user_id = '${userId}' AND keytype = 'master' ORDER BY stream_id DESC LIMIT 1`,
  );
const permissions = async (accountId: string) =>
  (
    await relay
      .live()
      .owner.query<{ state: string; master_key: string | null }>(
        'SELECT state, master_key FROM messenger_reset_permissions WHERE account_id = $1',
        [accountId],
      )
  ).rows;

/** An authenticator that is older than a day, a new sign-in in this browser, and a permission. */
async function withPermission(device: Device): Promise<{ person: Person; permissionId: string }> {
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
  const person = await browsers.signIn(device.browser, email);
  const check = await relay.api(person, 'POST', 'messenger/identity-check', { way: 'now' });
  expect(check.status).toBe(200);
  const answer = await relay.api(person, 'POST', 'auth/step-up/verify', {
    ...{ checkId: check.json['checkId'], method: 'totp' },
    code: codeOf(secret, 1),
  });
  expect(answer.status).toBe(200);
  const permission = await relay.api(person, 'POST', 'messenger/reset-permissions', {
    ...{ way: 'now', stepUpProof: answer.json['proof'] },
  });
  expect(permission.status).toBe(200);
  return { person, permissionId: text(permission.json['permissionId']) };
}

async function newKey(device: Device): Promise<string> {
  const key = await lab(device).prepare();
  expect(await lab(device).confirm(key.slice(-9))).toBe(true);
  return key;
}

describe('starting messages again', () => {
  it("ties the permission to the new key before the upload, and Synapse's no changes nothing", async () => {
    const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
    await connectPeople(relay, ann.person, ben.person);
    await turnOn(ann);
    await turnOn(ben);
    const roomId = await startRoom(ann, ben);
    await say(ben, ann, roomId, 'before');
    const { userId } = await lab(ann).ids();
    const before = await masterKey(userId);

    const { person, permissionId } = await withPermission(ann);
    await ann.browser.reload();
    const again = { browser: ann.browser, person };
    await openMessenger(again);
    await newKey(again);
    // Up to here nothing has asked to change who Ann is.
    const uploads = (): readonly Request[] => ann.browser.requests().filter(isIdentityUpload);
    expect(uploads()).toHaveLength(1);
    expect(await permissions(person.accountId)).toEqual([{ state: 'granted', master_key: null }]);

    expect(await lab(again).run('start_again', permissionId)).toEqual({ kind: 'refused' });
    expect(await lab(again).steps()).toEqual([1]);
    // One upload left, with the key that the relay had tied the permission to just before.
    expect(uploads()).toHaveLength(2);
    const [tied] = await permissions(person.accountId);
    expect(tied?.master_key ?? '').toMatch(/^[A-Za-z0-9+/]{43}$/);
    expect(uploads()[1]?.postData()).toContain(tied?.master_key ?? 'none');
    const calls = ann.browser.requests().map((r) => `${r.method()} ${pathOf(r)}`);
    const tie = calls.lastIndexOf(`PUT /v1/messenger/reset-permissions/${permissionId}/key`);
    expect(tie).toBeGreaterThan(-1);
    expect(tie).toBeLessThan(
      calls.lastIndexOf('POST /_matrix/client/v3/keys/device_signing/upload'),
    );

    expect(await masterKey(userId)).toBe(before);
    expect(await lab(again).resume()).toBeNull();
    expect(await lab(again).inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
    expect((await lab(ben).person(userId)).changedAt).toBeNull();
    await say(again, ben, roomId, 'still the same person');
  });

  it('without a permission of the relay nothing leaves the browser, and one permission is for one key', async () => {
    const ann = await browsers.newDevice();
    await turnOn(ann);
    const { userId } = await lab(ann).ids();
    const before = await masterKey(userId);
    const { person, permissionId } = await withPermission(ann);
    await ann.browser.reload();
    const again = { browser: ann.browser, person };
    await openMessenger(again);
    const uploads = (): number => ann.browser.requests().filter(isIdentityUpload).length;
    const sent = uploads();

    await newKey(again);
    const unknown = permissionId.replace(/.$/, (last) => (last === 'A' ? 'B' : 'A'));
    expect(await lab(again).run('start_again', unknown)).toEqual({ kind: 'refused' });
    expect(uploads()).toBe(sent);
    expect(await permissions(person.accountId)).toEqual([{ state: 'granted', master_key: null }]);

    // The real permission lets one key through to Synapse.
    expect(await lab(again).run('start_again', permissionId)).toEqual({ kind: 'refused' });
    expect(uploads()).toBe(sent + 1);
    const [tied] = await permissions(person.accountId);
    // A further try makes another identity, and the relay does not tie the permission again.
    await newKey(again);
    expect(await lab(again).run('start_again', permissionId)).toEqual({ kind: 'refused' });
    expect(uploads()).toBe(sent + 1);
    expect(await permissions(person.accountId)).toEqual([tied]);

    expect(await masterKey(userId)).toBe(before);
    expect(await lab(again).resume()).toBeNull();
    expect(await lab(again).inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
  });
});
