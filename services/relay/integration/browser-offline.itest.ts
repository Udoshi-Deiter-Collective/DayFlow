import { setTimeout as sleep } from 'node:timers/promises';
import type { Request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import {
  blockOf,
  connectPeople,
  type Device,
  interruptAt,
  openMessenger,
  pathOf,
  reads,
  startRoom,
  textsIn,
  turnOn,
  useBrowsers,
} from './browser.js';
import { replaceMapping } from './browser-stores.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/** A message that waits arrives once and in order, whatever happens to the browser meanwhile. */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay);
const isSend = (r: Request): boolean => pathOf(r).includes('/send/m.room.encrypted/');

async function annWith(count: 1 | 2) {
  const ann = await newDevice();
  const key = await turnOn(ann);
  const others: Device[] = [];
  const rooms: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const other = await newDevice();
    await connectPeople(relay, ann.person, other.person);
    await turnOn(other);
    others.push(other);
    rooms.push(await startRoom(ann, other));
  }
  return { ann, key, others, rooms };
}
const allSent = async ({ browser }: Device, roomId: string) =>
  (await browser.lab.timeline(roomId)).every((item) => item.delivery === 'sent');

describe('messages that wait', () => {
  it('arrive once and in order after an outage, a reload and another outage', async () => {
    const { ann, others, rooms } = await annWith(2);
    const { browser } = ann;
    const write = async (from: number, to: number): Promise<void> => {
      for (let i = from; i <= to; i += 1) {
        const key = await browser.lab.send(rooms[i % 2] ?? '', `message ${i}`);
        expect(key).toMatch(/^[0-9a-f]{32}$/);
      }
    };
    await browser.context.setOffline(true);
    await write(1, 6);
    // The page itself needs the network, so only messages are held back during the reload.
    const cut = await interruptAt(browser.page, isSend, 'before');
    await browser.context.setOffline(false);
    await browser.reload();
    await openMessenger(ann);
    for (const roomId of rooms) {
      await eventually(async () => (await textsIn(browser, roomId)).length === 3);
    }
    await browser.context.setOffline(true);
    await write(7, 12);
    expect(await browser.lab.storedText()).not.toContain('message 7');
    await cut.restore();
    await browser.context.setOffline(false);

    const expected = [
      [2, 4, 6, 8, 10, 12],
      [1, 3, 5, 7, 9, 11],
    ].map((all) => all.map((i) => `message ${i}`));
    for (const [index, roomId] of rooms.entries()) {
      const [other, texts] = [others[index] as Device, expected[index] as string[]];
      await reads(other.browser, roomId, texts.at(-1) ?? '', 90_000);
      await eventually(() => allSent(ann, roomId));
      await sleep(2_000);
      expect(await textsIn(other.browser, roomId)).toEqual(texts);
      expect(await textsIn(browser, roomId)).toEqual(texts);
    }
  });

  it('arrive once if the answer was lost and the page reloaded', async () => {
    const { ann, others, rooms } = await annWith(1);
    const [other, roomId] = [others[0] as Device, rooms[0] ?? ''];
    const cut = await interruptAt(ann.browser.page, isSend, 'lost');
    await ann.browser.lab.send(roomId, 'just once');
    await ann.browser.lab.send(roomId, 'then this');
    await cut.happened;
    await ann.browser.reload();
    await cut.restore();
    await openMessenger(ann);
    await reads(other.browser, roomId, 'then this');
    await eventually(() => allSent(ann, roomId));
    expect(await textsIn(other.browser, roomId)).toEqual(['just once', 'then this']);
    expect(await textsIn(ann.browser, roomId)).toEqual(['just once', 'then this']);
  });

  it('arrive once if the browser closed while one was on its way', async () => {
    const { ann, others, rooms } = await annWith(1);
    const [other, roomId] = [others[0] as Device, rooms[0] ?? ''];
    const cut = await interruptAt(ann.browser.page, isSend, 'close');
    await ann.browser.lab.send(roomId, 'just once').catch(() => undefined);
    await cut.happened;
    const tab = await ann.browser.newTab();
    expect(await tab.lab.open(ann.person.accountId)).toBe('open');
    await eventually(async () => (await blockOf(tab, roomId)) === null);
    await tab.lab.send(roomId, 'then this');
    await reads(other.browser, roomId, 'then this');
    await eventually(async () =>
      (await tab.lab.timeline(roomId)).every((item) => item.delivery === 'sent'),
    );
    expect(await textsIn(other.browser, roomId)).toEqual(['just once', 'then this']);
    expect(await textsIn(tab, roomId)).toEqual(['just once', 'then this']);
  });

  it('go out once the other person has joined', async () => {
    const [ann, ben] = [await newDevice(), await newDevice()];
    await connectPeople(relay, ann.person, ben.person);
    await turnOn(ann);
    await turnOn(ben);
    const roomId = await ann.browser.lab.createDirect((await ben.browser.lab.ids()).userId);
    await eventually(async () => (await blockOf(ann.browser, roomId)) === 'waiting_for_member');
    await ann.browser.lab.send(roomId, 'early');
    await eventually(async () =>
      (await ben.browser.lab.conversations()).some((c) => c.roomId === roomId && c.isInvitation),
    );
    expect((await ann.browser.lab.timeline(roomId))[0]?.delivery).toBe('waiting');
    await ben.browser.lab.join(roomId);
    await reads(ben.browser, roomId, 'early');
  });

  it('move to the new device after a mismatch, and are sent once by that one', async () => {
    const { ann, key, others, rooms } = await annWith(1);
    const [other, roomId] = [others[0] as Device, rooms[0] ?? ''];
    const { lab, context } = ann.browser;
    const { deviceId } = await lab.ids();
    await context.setOffline(true);
    await lab.send(roomId, 'kept');
    await lab.setDraft(roomId, 'not finished');
    await lab.close();
    await context.setOffline(false);
    await replaceMapping(relay, ann);
    await ann.browser.reload();
    await openMessenger(ann);
    expect((await lab.ids()).deviceId).not.toBe(deviceId);
    expect(await lab.draft(roomId)).toBe('not finished');
    await eventually(async () => (await textsIn(ann.browser, roomId)).includes('kept'));
    expect(await lab.restore(key)).toMatchObject({ kind: 'restored' });
    await reads(other.browser, roomId, 'kept');
    await eventually(() => allSent(ann, roomId));
    await ann.browser.reload();
    await openMessenger(ann);
    await sleep(5_000);
    expect(await textsIn(other.browser, roomId)).toEqual(['kept']);
  });
});
