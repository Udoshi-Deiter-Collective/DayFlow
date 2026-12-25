import type { Request } from '@playwright/test';
import { afterAll, describe, expect, it } from 'vitest';
import {
  addDevice,
  type Device,
  interruptAt,
  isMatrix,
  openMessenger,
  pathOf,
  turnOn,
  useBrowsers,
} from './browser.js';
import { useRealRelay } from './real-relay.js';
import { anotherPermission, masterKey, withPermission } from './start-again.js';

/**
 * A start again that is cut off at each request that changes a server: what the page or the next
 * opening says, and that the person gets from there to a setup that a further browser can open
 * (K5, K6, D-29, D-36, T-03-38). One person per case; the cases of one request run side by side.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

/** Every changing request of a start again, in order. The first test compares it with a real one. */
const CHANGES = [
  'PUT reset-permissions/*/key',
  'POST keys/device_signing/upload',
  'POST keys/signatures/upload',
  'DELETE room_keys/version/*',
  'PUT account_data/m.cross_signing.master',
  'PUT account_data/m.cross_signing.self_signing',
  'PUT account_data/m.cross_signing.user_signing',
  'PUT account_data/m.megolm_backup.v1',
  'PUT account_data/m.secret_storage.key.*',
  'PUT account_data/m.secret_storage.default_key',
  'POST room_keys/version',
  // From here the SDK is done, and the confirmed key is saved.
  'POST keys/signatures/upload',
  'PUT account_data/m.secret_storage.key.*',
  'PUT account_data/m.secret_storage.default_key',
  'PUT account_data/m.cross_signing.master',
  'PUT account_data/m.cross_signing.user_signing',
  'PUT account_data/m.cross_signing.self_signing',
  'PUT account_data/m.megolm_backup.v1',
] as const;

const nameOf = (request: Request): string =>
  `${request.method()} ${pathOf(request)
    .replace(/^\/_matrix\/client\/v3\/(user\/[^/]+\/)?/, '')
    .replace(/^\/v1\/messenger\/(reset-permissions)\/[^/]+/, '$1/*')
    .replace(/(m\.secret_storage\.key\.).+/, '$1*')
    .replace(/(room_keys\/version)\/.+/, '$1/*')}`;
const isChange = (request: Request): boolean => {
  if (['GET', 'OPTIONS'].includes(request.method())) return false;
  const name = nameOf(request);
  if (name === CHANGES[0]) return true;
  return (
    isMatrix(request) &&
    !/ (filter|keys\/(query|upload|claim)|sendToDevice\/.*|rooms\/.*|room_keys\/keys.*)$/.test(name)
  );
};
/** The change with this number, and every repeat of it. */
const changeAt = (index: number): ((request: Request) => boolean) => {
  let count = 0;
  let found: string | null = null;
  return (request) => {
    if (!isChange(request)) return false;
    const sent = `${nameOf(request)} ${request.postData() ?? ''}`;
    if (found !== null) return sent === found;
    count += 1;
    if (count - 1 !== index) return false;
    found = sent;
    return true;
  };
};

const WAYS = [
  { how: 'before', page: 'open' },
  { how: 'before', page: 'closed' },
  { how: 'lost', page: 'open' },
  { how: 'lost', page: 'closed' },
  { how: 'close', page: 'closed' },
] as const;
type Way = (typeof WAYS)[number];
type Lab = Device['browser']['lab'];
const rows: string[] = [];

const prepare = async (lab: Lab): Promise<string> => {
  const key = await lab.prepare();
  expect(await lab.confirm(key.slice(-9))).toBe(true);
  return key;
};

async function check(index: number, { how, page }: Way): Promise<void> {
  const label = `${index + 1} ${CHANGES[index]}, ${how}, ${page}`;
  const ann = await browsers.newDevice();
  const oldKey = await turnOn(ann);
  const { userId } = await ann.browser.lab.ids();
  const before = await masterKey(userId);
  const permit = await withPermission(relay, browsers, ann);
  const { person } = permit;
  await ann.browser.reload();
  const again = { browser: ann.browser, person };
  await openMessenger(again);
  const shown = await prepare(again.browser.lab);

  const cut = await interruptAt(again.browser.page, changeAt(index), how);
  const running = again.browser.lab.run('start_again', permit.permissionId).catch(() => null);
  await cut.happened;
  let { lab } = again.browser;
  let first = 'page closed';
  if (page === 'open') {
    await cut.restore();
    first = (await running)?.kind ?? 'no result';
  } else {
    if (!again.browser.page.isClosed()) await again.browser.page.close();
    await running;
    ({ lab } = await again.browser.newTab());
    expect(await lab.open(person.accountId), label).toBe('open');
  }

  const state = await lab.inspect();
  const resume = await lab.resume();
  const isReplaced = (await masterKey(userId)) !== before;
  const found = `${state.kind}${state.kind === 'complete' ? `, ${state.thisDevice}` : ''}`;
  const said = resume === null ? 'no record' : `${resume.path}: ${resume.kind}`;
  /** The key that must open everything on a further browser at the end. */
  let works = shown;
  let end = '';
  if (first === 'done' || resume?.kind === 'done') {
    end = first === 'done' ? 'completes itself' : 'done already, the key that was shown works';
    expect(resume?.kind ?? 'done', label).toBe('done');
    expect(isReplaced, label).toBe(true);
  } else if (first === 'refused' || resume?.kind === 'unchanged') {
    end = 'nothing was changed, the old key works';
    expect(isReplaced, label).toBe(false);
    works = oldKey;
  } else if (resume?.kind === 'finish') {
    // With the page still open the key is in memory; after a reload a new one is confirmed.
    if (page === 'closed') works = await prepare(lab);
    expect(await lab.run('finish'), label).toMatchObject({ kind: 'done' });
    end = `finish with ${page === 'open' ? 'the key in memory' : 'a new key'}: done`;
  } else if (resume?.kind === 'needs_reset') {
    // The server has an identity whose private keys are nowhere: only a new check leads on.
    expect(isReplaced, label).toBe(true);
    const second = await anotherPermission(relay, permit);
    works = await prepare(lab);
    expect(await lab.run('start_again', second.permissionId), label).toMatchObject({
      kind: 'done',
    });
    end = 'a second start again with a new check: done';
  }
  rows.push(
    `| ${String(index + 1).padStart(2, '0')} ${CHANGES[index]} | ${how} | ${page} | ` +
      `${first} | ${isReplaced ? 'new' : 'old'} identity | ${found} | ${said} | ${end} |`,
  );
  // Whatever happened, the person is told something true, and is never left without a way.
  expect(end, `${label}: ${first}, ${found}, ${said}`).not.toBe('');
  expect(await lab.inspect(), label).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
  expect((await lab.resume())?.kind ?? 'done', label).toMatch(/^(done|unchanged)$/);
  const other = await addDevice(browsers, again);
  await openMessenger(other);
  expect(await other.browser.lab.restore(works), label).toMatchObject({ kind: 'restored' });
  await Promise.all([other.browser.close(), again.browser.close()]);
}

describe('a start again that is cut off', () => {
  afterAll(() => {
    process.stdout.write(`${rows.sort().join('\n')}\n`);
  });

  it('sends exactly the changes that are interrupted below', async () => {
    const ann = await browsers.newDevice();
    await turnOn(ann);
    const { person, permissionId } = await withPermission(relay, browsers, ann);
    await ann.browser.reload();
    const again = { browser: ann.browser, person };
    await openMessenger(again);
    await prepare(again.browser.lab);
    const sent = ann.browser.requests().length;
    expect(await again.browser.lab.run('start_again', permissionId)).toMatchObject({
      kind: 'done',
    });
    const changes = ann.browser.requests().slice(sent).filter(isChange).map(nameOf);
    expect(changes).toEqual(CHANGES);
  });

  it.each(CHANGES.map((change, index) => ({ change, index, number: index + 1 })))(
    'at change $number, $change',
    async ({ index }) => {
      await Promise.all(WAYS.map((way) => check(index, way)));
    },
  );
});
