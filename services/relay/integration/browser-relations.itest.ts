import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '../../../packages/messenger/src/contract.js';
import {
  connectPeople,
  type Device,
  openMessenger,
  reads,
  startRoom,
  textsIn,
  turnOn,
  useBrowsers,
} from './browser.js';
import { synapseSql, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/**
 * Replies, edits, reactions and deletions between two real browsers. The server may learn neither
 * which message one of them belongs to nor what it says.
 */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay);

const annAndBen = async (): Promise<readonly [Device, Device, string]> => {
  const [ann, ben] = [await newDevice(), await newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  await turnOn(ann);
  await turnOn(ben);
  return [ann, ben, await startRoom(ann, ben)];
};

/** What both must agree on. */
const seenBy = async ({ browser }: Device, roomId: string) =>
  (await browser.lab.timeline(roomId)).map((i) => ({
    ...{ eventId: i.eventId, senderId: i.senderId, body: i.body, isEdited: i.isEdited },
    ...{ replyTo: i.replyTo, reactions: i.reactions },
  }));
type Seen = Awaited<ReturnType<typeof seenBy>>;

async function bothSee(all: readonly Device[], roomId: string, check: (seen: Seen) => boolean) {
  for (const device of all) {
    await eventually(async () => check(await seenBy(device, roomId)), { timeoutMs: 60_000 });
  }
  const [first, ...others] = await Promise.all(all.map((device) => seenBy(device, roomId)));
  for (const other of others) expect(other).toEqual(first);
}
const itemWith = async (
  { browser }: Device,
  roomId: string,
  text: string,
): Promise<TimelineItem> => {
  await reads(browser, roomId, text);
  const items = await browser.lab.timeline(roomId);
  const found = items.find((i) => i.body.kind === 'text' && i.body.text === text);
  if (found === undefined) throw new Error('not there');
  return found;
};
const idOf = async (device: Device, roomId: string, text: string): Promise<string> => {
  let id: string | null = null;
  await eventually(async () => {
    id = (await itemWith(device, roomId, text)).eventId;
    return id !== null;
  });
  return id ?? '';
};
const reopen = async (device: Device): Promise<void> => {
  await device.browser.reload();
  await openMessenger(device);
};
const jsonOf = (roomId: string, more = ''): Promise<string> =>
  synapseSql(
    `SELECT j.json::json->>'content' FROM event_json j JOIN events e USING (event_id)
     WHERE e.room_id = '${roomId}' ${more}`,
  );

describe('replies, edits, reactions and deletions', () => {
  it('look the same to both, and the server learns nothing of them', async () => {
    const [ann, ben, roomId] = await annAndBen();
    const both = [ann, ben];
    const [annLab, benLab] = [ann.browser.lab, ben.browser.lab];
    const [annId, benId] = [(await annLab.ids()).userId, (await benLab.ids()).userId];

    await annLab.send(roomId, 'At eight?');
    const target = await idOf(ben, roomId, 'At eight?');
    await benLab.sendContent(roomId, { kind: 'text', text: 'Yes', replyTo: target });
    await bothSee(both, roomId, (s) => s[1]?.replyTo?.text === 'At eight?');

    await annLab.sendContent(roomId, { kind: 'edit', target, text: 'At nine?' });
    // The quote follows.
    await bothSee(
      both,
      roomId,
      (s) => s[0]?.isEdited === true && s[1]?.replyTo?.text === 'At nine?',
    );

    await benLab.react(roomId, target, 'heart');
    await benLab.react(roomId, target, 'thumbs_up');
    await annLab.react(roomId, target, 'heart');
    await bothSee(both, roomId, (s) => s[0]?.reactions[1]?.userIds.length === 2);
    expect((await seenBy(ann, roomId))[0]?.reactions).toEqual([
      { reaction: 'thumbs_up', userIds: [benId] },
      { reaction: 'heart', userIds: [benId, annId] },
    ]);

    // Before anything is emptied: all six are there, and all look alike.
    const contents = (await jsonOf(roomId, "AND e.type = 'm.room.encrypted'")).trim().split('\n');
    expect(contents).toHaveLength(6);
    for (const line of contents) {
      expect(Object.keys(JSON.parse(line) as object).sort()).toEqual([
        ...['algorithm', 'ciphertext', 'device_id', 'sender_key', 'session_id'],
      ]);
    }
    const everything = contents.join('\n');
    for (const word of ['relat', 'reaction', 'heart', 'thumbs', 'edit', target]) {
      expect(everything).not.toContain(word);
    }

    await benLab.react(roomId, target, 'heart');
    await bothSee(both, roomId, (s) => s[0]?.reactions[1]?.userIds.join() === annId);
    // The same search finds the ID where Matrix needs it.
    const reactionId = (
      await synapseSql(`SELECT redacts FROM redactions JOIN events USING (event_id)
        WHERE room_id = '${roomId}'`)
    ).trim();
    expect(reactionId).toMatch(/^\$/);
    expect(await jsonOf(roomId, "AND e.type = 'm.room.redaction'")).toContain(reactionId);

    await reopen(ben);
    await bothSee(both, roomId, (s) => s.length === 2 && s[0]?.isEdited === true);

    expect(await annLab.deleteForEveryone(roomId, target)).toBe('done');
    const isGone = (s: Seen): boolean =>
      s[0]?.body.kind === 'deleted' && s[1]?.replyTo?.text === null && s.length === 2;
    await bothSee(both, roomId, isGone);
    const readable = JSON.stringify(await benLab.timeline(roomId));
    expect(readable).not.toMatch(/At eight|At nine/);
    await reopen(ben);
    await reopen(ann);
    await bothSee(both, roomId, isGone);
    expect(JSON.stringify(await benLab.timeline(roomId))).not.toMatch(/At eight|At nine/);
    // Neither the message nor its edit is left on the server.
    const left = await jsonOf(
      roomId,
      `AND e.type = 'm.room.encrypted' AND e.sender = '${annId}'
       AND NOT EXISTS (SELECT 1 FROM redactions r WHERE r.redacts = e.event_id)`,
    );
    expect(left.trim().split('\n')).toHaveLength(2); // the heart and the announcement
    expect(ann.browser.consoleText() + ben.browser.consoleText()).toBe('');
  });

  it('nobody changes or deletes what somebody else wrote, also not with a modified client', async () => {
    const [ann, ben, roomId] = await annAndBen();
    await ann.browser.lab.send(roomId, 'mine');
    const target = await idOf(ben, roomId, 'mine');
    const benLab = ben.browser.lab;
    expect(await benLab.sendContent(roomId, { kind: 'edit', target, text: 'forged' })).toBe(
      'not_yours',
    );
    expect(await benLab.deleteForEveryone(roomId, target)).toBe('not_yours');

    const relation = (kind: string) => ({
      'my.dayflow.id': 'b'.repeat(32),
      'my.dayflow.relation': { kind, event_id: target },
    });
    const forged = { msgtype: 'm.text', body: 'forged' };
    await benLab.sendAnything(roomId, { ...forged, ...relation('edit') });
    // Matrix's own way, whose relation the server can read.
    await benLab.sendAnything(roomId, {
      ...forged,
      'm.new_content': forged,
      'm.relates_to': { rel_type: 'm.replace', event_id: target },
    });
    await benLab.sendAnything(roomId, {
      ...{ msgtype: 'my.dayflow.deletion', body: '' },
      ...{ ...relation('deletion'), 'my.dayflow.id': 'c'.repeat(32) },
    });
    expect(await benLab.redactAnything(roomId, target)).toBe(403);
    await benLab.send(roomId, 'the end');
    await reads(ann.browser, roomId, 'the end');
    expect(await textsIn(ann.browser, roomId)).toEqual(['mine', 'the end']);
    expect((await ann.browser.lab.timeline(roomId))[0]?.isEdited).toBe(false);
  });
});

describe('read marks', () => {
  it('are shown, and stop both ways once they are turned off', async () => {
    const [ann, ben, roomId] = await annAndBen();
    const [annLab, benLab] = [ann.browser.lab, ben.browser.lab];
    const { userId: annId } = await annLab.ids();
    const readBy = async ({ browser }: Device, text: string) =>
      (await browser.lab.timeline(roomId)).find(
        (i) => i.body.kind === 'text' && i.body.text === text,
      )?.readBy.length;
    const receiptsOf = (): Promise<string> =>
      synapseSql(
        `SELECT receipt_type || ' ' || event_id FROM receipts_linearized
         WHERE room_id = '${roomId}' AND user_id = '${annId}' ORDER BY 1`,
      );

    await benLab.send(roomId, 'first');
    await reads(ann.browser, roomId, 'first');
    expect((await annLab.conversations())[0]?.hasNew).toBe(true);
    await annLab.markRead(roomId);
    await eventually(async () => (await readBy(ben, 'first')) === 1);
    await eventually(async () => (await annLab.conversations())[0]?.hasNew === false);
    const before = await receiptsOf();
    expect(before).toMatch(/^m\.read \$/m);

    await annLab.setReadMarks(false);
    await eventually(async () => !(await annLab.readMarks()));
    await annLab.send(roomId, 'from Ann');
    await reads(ben.browser, roomId, 'from Ann');
    await benLab.markRead(roomId);
    await benLab.send(roomId, 'second');
    await reads(ann.browser, roomId, 'second');
    await annLab.markRead(roomId);
    const secondId = await idOf(ann, roomId, 'second');
    await eventually(async () => (await receiptsOf()).includes(`m.read.private ${secondId}`));
    expect((await receiptsOf()).match(/^m\.read \$.*$/gm)).toEqual(
      before.match(/^m\.read \$.*$/gm),
    );
    expect(await readBy(ann, 'from Ann')).toBe(0);
    expect(await readBy(ben, 'second')).toBe(0);

    // The setting is on the server, so another start knows it.
    await reopen(ann);
    await eventually(async () => !(await annLab.readMarks()));
    expect(await readBy(ann, 'from Ann')).toBe(0);
    // On again: what Ben has read is there, so its absence before was the switch.
    await annLab.setReadMarks(true);
    await eventually(async () => (await readBy(ann, 'from Ann')) === 1);
  });
});

describe('earlier messages', () => {
  it('come in steps, each once and in order', async () => {
    const [ann, ben, roomId] = await annAndBen();
    const all = Array.from({ length: 70 }, (_, i) => `message ${i + 1}`);
    for (const text of all) await ann.browser.lab.send(roomId, text);
    await reads(ben.browser, roomId, 'message 70', 180_000);
    // Synapse answers a second first sync from its cache for two minutes. A reload within that time
    // starts with the old state and catches up.
    await sleep(125_000);
    await reopen(ben);
    await reads(ben.browser, roomId, 'message 70');
    expect(await textsIn(ben.browser, roomId)).toEqual(all.slice(40));
    expect(await ben.browser.lab.showEarlier(roomId)).toBe('more');
    expect(await textsIn(ben.browser, roomId)).toEqual(all.slice(10));
    expect(await ben.browser.lab.showEarlier(roomId)).toBe('all');
    expect(await textsIn(ben.browser, roomId)).toEqual(all);
  }, 400_000);
});
