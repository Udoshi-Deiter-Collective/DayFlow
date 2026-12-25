import type { Request } from '@playwright/test';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type Device,
  interruptAt,
  isMatrix,
  openMessenger,
  pathOf,
  useBrowsers,
} from './browser.js';
import { synapseSql, useRealRelay } from './real-relay.js';

/**
 * A setup that is interrupted at each request that changes the server (D-14, D-30, D-32, D-36).
 * One browser per case; the cases of one request run side by side.
 */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay);

/** Every changing request of a normal setup, in order. The first test compares it with a real one. */
const CHANGES = [
  'keys/device_signing/upload',
  'keys/signatures/upload',
  'account_data/m.secret_storage.key.*',
  'account_data/m.secret_storage.default_key',
  'account_data/m.cross_signing.master',
  'account_data/m.cross_signing.user_signing',
  'account_data/m.cross_signing.self_signing',
  'room_keys/version',
  'account_data/m.megolm_backup.v1',
] as const;
type Change = (typeof CHANGES)[number];

const nameOf = (request: Request): string =>
  pathOf(request)
    .replace(/^\/_matrix\/client\/v3\/(user\/[^/]+\/)?/, '')
    .replace(/(m\.secret_storage\.key\.).+/, '$1*');
const isChange = (request: Request): boolean =>
  isMatrix(request) &&
  !['GET', 'OPTIONS'].includes(request.method()) &&
  !/^(filter|keys\/(query|upload))$/.test(nameOf(request));

const masterKeys = async (userId: string): Promise<readonly string[]> =>
  (
    await synapseSql(
      `SELECT keydata::json->>'keys' FROM e2e_cross_signing_keys
       WHERE user_id = '${userId}' AND keytype = 'master'`,
    )
  )
    .split('\n')
    .filter((line) => line !== '');

const WAYS = [
  { how: 'before', page: 'open' },
  { how: 'before', page: 'closed' },
  { how: 'lost', page: 'open' },
  { how: 'lost', page: 'closed' },
  { how: 'close', page: 'closed' },
] as const;
type Way = (typeof WAYS)[number];
const rows: string[] = [];

const prepare = async (lab: Device['browser']['lab']): Promise<string> => {
  const key = await lab.prepare();
  expect(await lab.confirm(key.slice(-9))).toBe(true);
  return key;
};

async function check(change: Change, { how, page }: Way): Promise<void> {
  const device = await newDevice();
  const { browser, person } = device;
  await openMessenger(device);
  const { userId } = await browser.lab.ids();
  const key = await prepare(browser.lab);
  const cut = await interruptAt(browser.page, (r) => isChange(r) && nameOf(r) === change, how);
  const running = browser.lab.run('setup').catch(() => null);
  await cut.happened;
  const label = `${change}, ${how}, ${page}`;
  const note = (state: string, result: string): void => {
    rows.push(`| ${change} | ${how} | ${page} | ${state} | ${result} |`);
  };

  if (page === 'open') {
    await cut.restore();
    const first = await running;
    if (first?.kind === 'done') return note('-', 'completes itself');
    expect(first, label).toEqual({ kind: 'uncertain' });
    const state = await browser.lab.inspect();
    const [before] = await masterKeys(userId);
    expect(await browser.lab.run('finish'), label).toMatchObject({ kind: 'done' });
    expect(await masterKeys(userId), label).toEqual([before]);
    return note(state.kind, 'finish with the key in memory: done');
  }

  if (!browser.page.isClosed()) await browser.page.close();
  await running;
  const before = await masterKeys(userId);
  const { lab } = await browser.newTab();
  expect(await lab.open(person.accountId), label).toBe('open');
  const state = await lab.inspect();
  const isIdentityUpload = change === 'keys/device_signing/upload';
  if (isIdentityUpload && how === 'before') {
    expect(state, label).toEqual({ kind: 'no_keys' });
    await prepare(lab);
    expect(await lab.run('setup'), label).toMatchObject({ kind: 'done' });
    return note(state.kind, 'a new setup: done');
  }
  if (isIdentityUpload) {
    expect(state, label).toMatchObject({ kind: 'no_usable_setup', holdsKeys: false });
    await prepare(lab);
    expect(await lab.run('finish'), label).toEqual({ kind: 'refused' });
    expect(await lab.run('setup'), label).toEqual({ kind: 'refused' });
    expect(await masterKeys(userId), label).toEqual(before);
    return note('no_usable_setup, holds no keys', 'refused; only a reset helps');
  }
  if (state.kind === 'complete') {
    // Everything had arrived, so the key that the person has saved is the one that works.
    expect(state.thisDevice, label).toBe('ready');
    expect(await lab.restore(key), label).toMatchObject({ kind: 'restored' });
    return note('complete, ready', 'the saved key works');
  }
  expect(state, label).toMatchObject({ kind: 'no_usable_setup', holdsKeys: true });
  await prepare(lab);
  expect(await lab.run('finish'), label).toMatchObject({ kind: 'done' });
  expect(await lab.inspect(), label).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
  expect(await masterKeys(userId), label).toEqual(before);
  note('no_usable_setup, holds its keys', 'finish with a new key: done');
}

describe('a setup', () => {
  afterAll(() => {
    process.stdout.write(`${rows.sort().join('\n')}\n`);
  });

  it('sends exactly the changes that are interrupted below', async () => {
    const device = await newDevice();
    await openMessenger(device);
    const { lab } = device.browser;
    await prepare(lab);
    expect(await lab.run('setup')).toMatchObject({ kind: 'done' });
    expect(device.browser.requests().filter(isChange).map(nameOf)).toEqual(CHANGES);
  });

  it.each(CHANGES)('interrupted at %s', async (change) => {
    await Promise.all(WAYS.map((way) => check(change, way)));
  });

  it('repeats the same identity keys for longer than the SDK does', async () => {
    const device = await newDevice();
    const { browser } = device;
    await openMessenger(device);
    await prepare(browser.lab);
    const isUpload = (r: Request): boolean => isChange(r) && nameOf(r) === CHANGES[0];
    const cut = await interruptAt(browser.page, isUpload, 'lost');
    const running = browser.lab.run('setup');
    await expect
      .poll(() => browser.requests().filter(isUpload).length, { timeout: 90_000, interval: 500 })
      .toBeGreaterThan(5);
    const { userId } = await browser.lab.ids();
    const before = await masterKeys(userId);
    await cut.restore();
    expect(await running).toMatchObject({ kind: 'done' });
    const bodies = browser
      .requests()
      .filter(isUpload)
      .map((r) => r.postData());
    expect(new Set(bodies).size).toBe(1);
    expect(before).toHaveLength(1);
    expect(await masterKeys(userId)).toEqual(before);
  });

  it('cannot be finished without the private keys', async () => {
    const device = await newDevice();
    const { browser, person } = device;
    await openMessenger(device);
    await prepare(browser.lab);
    const isStorage = (r: Request): boolean => isChange(r) && nameOf(r) === CHANGES[2];
    const cut = await interruptAt(browser.page, isStorage, 'close');
    await browser.lab.run('setup').catch(() => null);
    await cut.happened;
    const { lab } = await browser.newTab();
    await lab.deleteEncryptionStores();
    expect(await lab.open(person.accountId)).toBe('open');
    expect(await lab.inspect()).toMatchObject({ kind: 'no_usable_setup', holdsKeys: false });
    await prepare(lab);
    expect(await lab.run('finish')).toEqual({ kind: 'refused' });
  });
});
