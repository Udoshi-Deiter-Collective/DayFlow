import type { Request } from '@playwright/test';
import { expect } from 'vitest';
import {
  type AgeBand,
  type Browsers,
  connectPeople,
  type Device,
  interruptAt,
  openMessenger,
  pathOf,
  reads,
  say,
  startRoom,
  turnOn,
} from './browser.js';
import { type RealRelay, synapseSql } from './real-relay.js';

/** Steps for stores that a browser keeps after its sign-in or its Matrix device has ended. */

/** How many message keys the server has in this person's backup. */
export const backedUp = async (userId: string): Promise<number> =>
  Number(await synapseSql(`SELECT count(*) FROM e2e_room_keys WHERE user_id = '${userId}'`));

export const isKeyUpload = (request: Request): boolean =>
  request.method() === 'PUT' && pathOf(request).endsWith('/room_keys/keys');

export interface Precious {
  readonly ann: Device;
  readonly ben: Device;
  readonly key: string;
  readonly roomId: string;
  readonly userId: string;
  readonly deviceId: string;
  /** Lets Ann's browser upload message keys again. */
  allowBackup(): Promise<void>;
}

export const PRECIOUS = 'never backed up';

/** Ann can read a message whose key is in her browser and nowhere else. */
export async function withPrecious(
  relay: RealRelay,
  browsers: Browsers,
  ann?: Device,
  ageBand?: AgeBand,
): Promise<Precious> {
  const first = ann ?? (await browsers.newDevice());
  const ben = await browsers.newDevice(undefined, ageBand);
  await connectPeople(relay, first.person, ben.person);
  const key = await turnOn(first);
  await turnOn(ben);
  const { page, lab } = first.browser;
  await page.route('**/room_keys/keys**', (route) =>
    isKeyUpload(route.request()) ? route.abort() : route.fallback(),
  );
  const roomId = await startRoom(first, ben);
  await say(ben, first, roomId, PRECIOUS);
  const { userId, deviceId } = await lab.ids();
  expect(await backedUp(userId)).toBe(0);
  return {
    ...{ ann: first, ben, key, roomId, userId, deviceId },
    allowBackup: () => page.unroute('**/room_keys/keys**'),
  };
}

/** The relay renews the sign-in, but the browser never learns the new token. */
export async function loseRefresh({ ann }: Precious): Promise<void> {
  const { page, lab } = ann.browser;
  await ann.browser.reload();
  const cut = await interruptAt(page, (r) => pathOf(r) === '/v1/auth/refresh', 'lost');
  expect(await lab.open(ann.person.accountId)).toBe('unreachable');
  await cut.restore();
  await page.close();
}

/** Another Matrix session of the same DayFlow device, so that the one in the browser is replaced. */
export async function replaceMapping(relay: RealRelay, { person }: Device): Promise<void> {
  expect((await relay.api(person, 'POST', 'messenger/session')).status).toBe(200);
}

/** After a mismatch: a new device, the old store, and the message again from there. */
export async function rescuesPrecious(precious: Precious): Promise<unknown> {
  const { ann, key, roomId, userId, deviceId } = precious;
  const { lab } = ann.browser;
  await openMessenger(ann);
  expect((await lab.ids()).deviceId).not.toBe(deviceId);
  const before = [await lab.inspect(), await lab.hasKeptStore()];
  expect(before).toMatchObject([{ kind: 'complete', thisDevice: 'lacks_keys' }, true]);
  expect(await lab.timeline(roomId)).not.toContainEqual(
    expect.objectContaining({ body: { kind: 'text', text: PRECIOUS } }),
  );
  const result = await lab.restore(key);
  await reads(ann.browser, roomId, PRECIOUS);
  expect(await backedUp(userId)).toBeGreaterThan(0);
  const states = before.map((state) =>
    // The marks are public keys, so they differ from person to person.
    typeof state === 'object' && 'marks' in state ? { ...state, marks: null } : state,
  );
  return { states, result };
}
