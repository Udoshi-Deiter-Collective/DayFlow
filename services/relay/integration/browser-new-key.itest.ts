import { setTimeout as sleep } from 'node:timers/promises';
import type { Request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import {
  addDevice,
  connectPeople,
  type Device,
  interruptAt,
  openMessenger,
  pathOf,
  reads,
  say,
  startRoom,
  textsIn,
  turnOn,
  useBrowsers,
} from './browser.js';
import { backedUp } from './browser-stores.js';
import { synapseSql, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/** A new recovery key (N1): "lost", "someone may have seen it", and what stands in their way. */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const MESSAGES = ['one', 'two', 'three'];
const lab = ({ browser }: Device) => browser.lab;
const isKeys = (request: Request): boolean => pathOf(request).includes('/room_keys/keys');
const problem = (kind: string) => ({ kind: 'problem', problem: { kind } });

/** The versions of the backup that the server has not deleted. */
const versions = async (userId: string): Promise<readonly string[]> =>
  (
    await synapseSql(
      `SELECT version FROM e2e_room_keys_versions WHERE user_id = '${userId}' AND deleted = 0`,
    )
  )
    .split('\n')
    .filter((line) => line !== '');
const backedUpIn = async (userId: string, version: string): Promise<number> =>
  Number(
    await synapseSql(
      `SELECT count(*) FROM e2e_room_keys WHERE user_id = '${userId}' AND version = ${Number(version)}`,
    ),
  );
const storageKeys = async (userId: string): Promise<string> =>
  synapseSql(
    `SELECT content FROM account_data
     WHERE user_id = '${userId}' AND account_data_type = 'm.secret_storage.default_key'`,
  );

async function newKey(device: Device): Promise<string> {
  const key = await lab(device).prepare();
  expect(await lab(device).confirm(key.slice(-9))).toBe(true);
  return key;
}

/** Ann can read three messages, and their keys are in her backup. */
async function withHistory() {
  const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  const key = await turnOn(ann);
  await turnOn(ben);
  const roomId = await startRoom(ann, ben);
  for (const message of MESSAGES) await say(ben, ann, roomId, message);
  const { userId } = await lab(ann).ids();
  await eventually(
    async () =>
      (await lab(ann).backupStates()).at(-1) === 'complete' && (await backedUp(userId)) > 0,
    { timeoutMs: 60_000 },
  );
  const [version] = await versions(userId);
  return { ann, ben, key, roomId, userId, version: version ?? '', count: await backedUp(userId) };
}
type History = Awaited<ReturnType<typeof withHistory>>;

/** Ann's second browser holds the identity and the key of the backup, but no message keys yet. */
async function partlyRestored({ ann, key }: History): Promise<Device> {
  const second = await addDevice(browsers, ann);
  await openMessenger(second);
  const cut = await interruptAt(second.browser.page, isKeys, 'before');
  expect(await lab(second).restore(key)).toEqual({ kind: 'paused' });
  await cut.restore();
  return second;
}

/** A further browser of Ann's opens everything with this key, and nothing with the others. */
async function opensWith(
  { ann, roomId }: History,
  key: string,
  oldKeys: readonly string[],
  messages: readonly string[] = MESSAGES,
): Promise<Device> {
  const third = await addDevice(browsers, ann);
  await openMessenger(third);
  for (const old of oldKeys) {
    expect(await lab(third).restore(old)).toEqual(problem('wrong_key'));
  }
  expect(await lab(third).restore(key)).toMatchObject({ kind: 'restored' });
  for (const message of messages) await reads(third.browser, roomId, message);
  return third;
}

describe('"I lost my key"', () => {
  it('on a partly restored device: a new key, the same backup, and everything can be read', async () => {
    const history = await withHistory();
    const { userId, version, count, key } = history;
    const second = await partlyRestored(history);
    expect(await lab(second).newKeyConditions()).toEqual({
      ...{ lost: null, seen: 'not_restored' },
      hasBackup: true,
    });
    const storageBefore = await storageKeys(userId);

    const fresh = await newKey(second);
    expect(await lab(second).run('seen')).toEqual({
      ...{ kind: 'conditions_changed', reason: 'not_restored' },
      halfDone: false,
    });
    expect(await storageKeys(userId)).toBe(storageBefore);
    expect(await lab(second).resume()).toBeNull();

    expect(await lab(second).run('lost')).toMatchObject({ kind: 'done', variant: 'lost' });
    expect(await lab(second).steps()).toEqual([1, 2, 3]);
    expect(await storageKeys(userId)).not.toBe(storageBefore);
    expect(await versions(userId)).toEqual([version]);
    expect(await backedUp(userId)).toBe(count);
    expect(await lab(second).resume()).toBeNull();
    await opensWith(history, fresh, [key]);
  });

  it('forced past the check for "seen" on a partly restored device, messages are gone', async () => {
    const history = await withHistory();
    const { ann, roomId, userId, version, key } = history;
    const second = await partlyRestored(history);
    await lab(second).replaceBackupAnyway();
    await eventually(async () => !(await versions(userId)).includes(version));

    const third = await addDevice(browsers, ann);
    await openMessenger(third);
    await lab(third).restore(key);
    await sleep(5_000);
    expect(await textsIn(third.browser, roomId)).toEqual([]);
  });
});

describe('"someone may have seen my key"', () => {
  it('on a complete device: a new key and a new backup, and the old ones open nothing', async () => {
    const history = await withHistory();
    const { ann, ben, roomId, userId, version, count, key } = history;
    const other = await opensWith(history, key, []);
    expect(await lab(ann).newKeyConditions()).toEqual({ lost: null, seen: null, hasBackup: true });

    const fresh = await newKey(ann);
    expect(await lab(ann).run('seen')).toMatchObject({ kind: 'done', variant: 'seen' });
    expect(await lab(ann).steps()).toEqual([1, 2, 3]);
    const [replaced, ...more] = await versions(userId);
    expect(more).toEqual([]);
    expect(replaced).not.toBe(version);
    await eventually(async () => (await backedUpIn(userId, replaced ?? '')) >= count, {
      timeoutMs: 60_000,
    });
    expect(await backedUpIn(userId, version)).toBe(0);
    await opensWith(history, fresh, [key]);

    // Ann's other device stays signed in, reads and sends, and never uses the deleted backup.
    const seenBefore = other.browser.requests().length;
    await say(ben, other, roomId, 'after the new key');
    await say(other, ben, roomId, 'from the other device');
    await sleep(3_000);
    const uploads = other.browser
      .requests()
      .slice(seenBefore)
      .filter((r) => r.method() === 'PUT' && isKeys(r))
      .map((r) => new URL(r.url()).searchParams.get('version'));
    expect(uploads.filter((used) => used === version)).toEqual([]);
    // It says that its keys are safe only if they go to the new backup.
    const last = (await lab(other).backupStates()).at(-1);
    process.stdout.write(`The other device after "seen": backup ${last}\n`);
    expect(last === 'complete' ? uploads.includes(replaced ?? '') : true).toBe(true);
  });

  it('page closed between the deletion of the old backup and the new one: goes on from here', async () => {
    const history = await withHistory();
    const { ann, userId, version, key } = history;
    const { browser, person } = ann;
    await newKey(ann);
    const isDeletion = (r: Request): boolean =>
      r.method() === 'DELETE' && pathOf(r).includes('/room_keys/version/');
    const cut = await interruptAt(browser.page, isDeletion, 'close');
    const running = lab(ann)
      .run('seen')
      .catch(() => null);
    await cut.happened;
    await running;
    expect(await versions(userId)).toEqual([]);

    const tab = await browser.newTab();
    expect(await tab.lab.open(person.accountId)).toBe('open');
    expect(await tab.lab.resume()).toMatchObject({
      path: 'new_key',
      reason: 'seen',
      kind: 'finish',
    });
    const fresh = await tab.lab.prepare();
    expect(await tab.lab.confirm(fresh.slice(-9))).toBe(true);
    expect(await tab.lab.run('finish')).toMatchObject({ kind: 'done' });
    expect(await tab.lab.resume()).toBeNull();
    const [replaced] = await versions(userId);
    expect(replaced).not.toBe(version);
    await eventually(async () => (await backedUpIn(userId, replaced ?? '')) > 0, {
      timeoutMs: 60_000,
    });
    await opensWith(history, fresh, [key]);
  });

  it('is refused while the backup is not finished, and nothing changes', async () => {
    const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
    await connectPeople(relay, ann.person, ben.person);
    await turnOn(ann);
    await turnOn(ben);
    await ann.browser.page.route('**/room_keys/keys**', (route) =>
      route.request().method() === 'PUT' ? route.abort() : route.fallback(),
    );
    const roomId = await startRoom(ann, ben);
    await say(ben, ann, roomId, 'not in the backup');
    const { userId } = await lab(ann).ids();
    const before = await versions(userId);
    expect((await lab(ann).newKeyConditions()).seen).toBe('backup_unfinished');
    await newKey(ann);
    expect(await lab(ann).run('seen')).toMatchObject({
      ...{ kind: 'conditions_changed', reason: 'backup_unfinished' },
    });
    expect(await versions(userId)).toEqual(before);
    expect(await lab(ann).run('lost')).toMatchObject({ kind: 'done', variant: 'lost' });
    expect(await versions(userId)).toEqual(before);
  });
});

describe('a device that cannot make a new key', () => {
  it('is told so: it holds no keys of the identity', async () => {
    const history = await withHistory();
    const { ann, userId } = history;
    const second = await addDevice(browsers, ann);
    await openMessenger(second);
    const conditions = await lab(second).newKeyConditions();
    expect(conditions.lost).not.toBeNull();
    expect(conditions.seen).not.toBeNull();
    const storageBefore = await storageKeys(userId);
    await newKey(second);
    expect(await lab(second).run('lost')).toMatchObject({ kind: 'conditions_changed' });
    expect(await storageKeys(userId)).toBe(storageBefore);
  });
});
