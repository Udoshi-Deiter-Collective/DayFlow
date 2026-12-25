import { beforeAll, expect, it } from 'vitest';
import { addDevice, useBrowsers } from './browser.js';
import { useRealRelay } from './real-relay.js';
import { newEmail } from './relay-harness.js';
import { object } from './support.js';
import { ways } from './ways.js';

/**
 * The relay as shipped, with the messenger switched off, on a database that has every migration of
 * this phase (MSG-150): what an account could do before, it can do now, and nothing of the
 * messenger answers.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);
const { addPasskey, addAuthenticator } = ways(relay);

const HIDDEN = { error: { code: 'NOT_FOUND', message: 'Not found.' } };

beforeAll(async () => {
  // A new container with the switch off. People still sign in through the relay in this process.
  await relay.start({ DAYFLOW_MESSENGER_ENABLED: '0' });
}, 300_000);

it('has the tables of this phase, and hides every route that uses them', async () => {
  const { owner } = relay.live();
  for (const table of ['messenger_reset_waits', 'messenger_reset_permissions']) {
    const found = await owner.query<{ name: string | null }>('SELECT to_regclass($1) AS name', [
      table,
    ]);
    expect(found.rows[0]?.name, table).toBe(table);
  }
  const who = await relay.live().signIn(undefined, { ageBand: null });
  expect((await relay.api(who, 'GET', 'messenger/status')).json).toEqual({ available: false });
  for (const [method, path] of [
    ['POST', 'messenger/session'],
    ['GET', 'messenger/profile'],
    ['GET', 'messenger/identity-check'],
    ['POST', 'messenger/identity-check'],
    ['GET', 'messenger/devices'],
    ['GET', 'messenger/restart-mark'],
    ['POST', 'messenger/reset-waits/check'],
    ['POST', 'messenger/reset-waits'],
    ['POST', 'messenger/reset-waits/stop'],
    ['POST', 'messenger/reset-permissions'],
  ] as const) {
    const answer = await relay.api(who, method, path, method === 'POST' ? {} : undefined);
    expect([answer.status, answer.json], `${method} ${path}`).toEqual([404, HIDDEN]);
  }
  // No job of the messenger runs, and nothing of it is said at the start.
  expect(await relay.log()).not.toMatch(/messenger.*(worker|notice)/i);
});

it('serves sign-in, a passkey, an authenticator, the removal of a device and the deletion of an account', async () => {
  // Through the container's own sign-in, with its code by email: only that counts as recent.
  const first = await browsers.newDevice(newEmail());
  const phone = first.person;
  await addPasskey(phone);
  await addAuthenticator(phone);
  const account = await relay.api(phone, 'GET', 'account');
  expect(account.status).toBe(200);
  expect(account.json).toMatchObject({ totpEnabled: true });
  expect(account.json['passkeys']).toHaveLength(1);

  const laptop = (await addDevice(browsers, first)).person;
  expect((await relay.api(laptop, 'GET', 'account')).status).toBe(200);
  const devices = await relay.api(phone, 'GET', 'devices');
  expect(devices.json['devices']).toHaveLength(2);
  expect((await relay.api(phone, 'DELETE', `devices/${laptop.deviceId}`)).status).toBe(200);
  expect((await relay.api(laptop, 'GET', 'account')).status).toBe(401);

  expect((await relay.api(phone, 'DELETE', 'account')).status).toBe(200);
  const going = await relay.api(phone, 'GET', 'account');
  expect(object(going.json['account'])['deletionScheduledFor']).toEqual(expect.any(String));
  expect((await relay.api(phone, 'POST', 'account/delete/cancel')).status).toBe(200);
  const staying = await relay.api(phone, 'GET', 'account');
  expect(object(staying.json['account'])['deletionScheduledFor']).toBeNull();
});
