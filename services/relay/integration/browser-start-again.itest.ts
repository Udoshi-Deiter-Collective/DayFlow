import type { Request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import {
  addDevice,
  connectPeople,
  type Device,
  openMessenger,
  pathOf,
  say,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { masterKey, withPermission } from './start-again.js';

/**
 * Starting messages again in a real browser, with a permission of the shipped relay and Synapse's
 * guard (K3, K4, L2): three parties agree on one change, or nothing changes.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const lab = ({ browser }: Device) => browser.lab;
const isIdentityUpload = (request: Request): boolean =>
  pathOf(request).endsWith('/keys/device_signing/upload');

const permissions = async (accountId: string) =>
  (
    await relay
      .live()
      .owner.query<{ state: string; master_key: string | null }>(
        'SELECT state, master_key FROM messenger_reset_permissions WHERE account_id = $1',
        [accountId],
      )
  ).rows;

async function newKey(device: Device): Promise<string> {
  const key = await lab(device).prepare();
  expect(await lab(device).confirm(key.slice(-9))).toBe(true);
  return key;
}

describe('starting messages again', () => {
  it('replaces the identity with a permission that is tied to the new key before the upload', async () => {
    const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
    await connectPeople(relay, ann.person, ben.person);
    const oldKey = await turnOn(ann);
    await turnOn(ben);
    const roomId = await startRoom(ann, ben);
    await say(ben, ann, roomId, 'before');
    const { userId } = await lab(ann).ids();
    const before = await masterKey(userId);

    const { person, permissionId } = await withPermission(relay, browsers, ann);
    await ann.browser.reload();
    const again = { browser: ann.browser, person };
    await openMessenger(again);
    const fresh = await newKey(again);
    // Up to here nothing has asked to change who Ann is.
    const uploads = (): readonly Request[] => ann.browser.requests().filter(isIdentityUpload);
    expect(uploads()).toHaveLength(1);
    expect(await permissions(person.accountId)).toEqual([{ state: 'granted', master_key: null }]);

    expect(await lab(again).run('start_again', permissionId)).toMatchObject({
      ...{ kind: 'done', variant: 'start_again' },
    });
    expect(await lab(again).steps()).toEqual([1, 2, 3]);
    expect(await lab(again).resume()).toBeNull();
    expect(await lab(again).inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });

    // The relay tied the permission to exactly the key that Synapse now has, before the upload.
    const after = await masterKey(userId);
    expect(after).not.toBe(before);
    const [tied, ...more] = await permissions(person.accountId);
    expect(more).toEqual([]);
    expect(tied?.master_key ?? '').toMatch(/^[A-Za-z0-9+/]{43}$/);
    expect(after).toContain(tied?.master_key ?? 'none');
    expect(uploads()[1]?.postData()).toContain(tied?.master_key ?? 'none');
    await eventually(async () => (await permissions(person.accountId))[0]?.state === 'replaced');
    const calls = ann.browser.requests().map((r) => `${r.method()} ${pathOf(r)}`);
    const tie = calls.indexOf(`PUT /v1/messenger/reset-permissions/${permissionId}/key`);
    expect(tie).toBeGreaterThan(-1);
    expect(tie).toBeLessThan(
      calls.lastIndexOf('POST /_matrix/client/v3/keys/device_signing/upload'),
    );

    await eventually(async () => (await lab(ben).person(userId)).changedAt !== null);
    await say(again, ben, roomId, 'after starting again');

    // The old recovery key opens nothing any more; the new one does.
    const other = await addDevice(browsers, again);
    await openMessenger(other);
    expect(await lab(other).restore(oldKey)).toEqual({
      ...{ kind: 'problem', problem: { kind: 'wrong_key' } },
    });
    expect(await lab(other).restore(fresh)).toMatchObject({ kind: 'restored' });
    expect(await lab(other).inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
  });

  it('without a permission nothing leaves the browser, and one permission is for one key, once', async () => {
    const ann = await browsers.newDevice();
    await turnOn(ann);
    const { userId } = await lab(ann).ids();
    const before = await masterKey(userId);
    const { person, permissionId } = await withPermission(relay, browsers, ann);
    await ann.browser.reload();
    const again = { browser: ann.browser, person };
    await openMessenger(again);
    const uploads = (): number => ann.browser.requests().filter(isIdentityUpload).length;
    const sent = uploads();

    await newKey(again);
    const unknown = permissionId.replace(/.$/, (last) => (last === 'A' ? 'B' : 'A'));
    expect(await lab(again).run('start_again', unknown)).toEqual({ kind: 'refused' });
    expect(await lab(again).steps()).toEqual([1]);
    expect(uploads()).toBe(sent);
    expect(await permissions(person.accountId)).toEqual([{ state: 'granted', master_key: null }]);
    expect(await masterKey(userId)).toBe(before);
    expect(await lab(again).resume()).toBeNull();
    expect(await lab(again).inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });

    // A client that was modified, with a valid token and no permission: Synapse says no.
    await lab(again)
      .replaceIdentity()
      .catch(() => undefined);
    expect(uploads()).toBe(sent + 1);
    expect(await masterKey(userId)).toBe(before);

    // The real permission works, once.
    expect(await lab(again).run('start_again', permissionId)).toMatchObject({ kind: 'done' });
    expect(uploads()).toBe(sent + 2);
    const after = await masterKey(userId);
    expect(after).not.toBe(before);
    await newKey(again);
    expect(await lab(again).run('start_again', permissionId)).toEqual({ kind: 'refused' });
    expect(uploads()).toBe(sent + 2);
    expect(await masterKey(userId)).toBe(after);
    expect(await lab(again).inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
  });
});
