import { setTimeout as sleep } from 'node:timers/promises';
import type { Request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import type { LabFile } from '../../../packages/messenger/live/lab.js';
import {
  blockOf,
  connectPeople,
  type Device,
  interruptAt,
  pathOf,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import { synapseSql, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { compose, login, MATRIX_PROXY_URL } from './support.js';

/** Files between two real browsers: locked before they leave, checked before they open (MSG-165). */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay);

const MB = 1024 * 1024;
const UPLOAD = '/_matrix/media/v3/upload';
const isUpload = (r: Request): boolean => pathOf(r) === UPLOAD && r.method() === 'POST';
const HEX = /^[0-9a-f]{32}$/;
let made = 0;
/** No two files of a run have the same size, so that the storage can be asked for one of them. */
const file = (size: number, more: Partial<LabFile> = {}): LabFile => {
  made += 1;
  return {
    ...{ name: `secret-name-${made}.dat`, type: '', size: size + made, seed: 7_919 * made },
    ...{ head: `PLAIN-BEGINNING-${made}-`, text: '', ...more },
  };
};

/** Ann and Ben in a chat of two. */
const annAndBen = async () => {
  const [ann, ben] = [await newDevice(), await newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  await turnOn(ann);
  await turnOn(ben);
  return { ann, ben, roomId: await startRoom(ann, ben) };
};
const filesIn = async ({ browser }: Device, roomId: string) =>
  (await browser.lab.timeline(roomId)).flatMap((item) =>
    item.body.kind === 'file' ? [{ ...item.body, eventId: item.eventId }] : [],
  );
/** The event of the file with this name, once this browser has it. */
const arrived = async (device: Device, roomId: string, name: string): Promise<string> => {
  let eventId: string | null = null;
  await eventually(
    async () => {
      eventId = (await filesIn(device, roomId)).find((f) => f.name === name)?.eventId ?? null;
      return eventId !== null;
    },
    { timeoutMs: 90_000 },
  );
  return eventId ?? '';
};
const inSynapse = (script: string): Promise<string> =>
  compose('exec', '-T', 'synapse', 'sh', '-c', script);
const storedWithSize = async (size: number): Promise<readonly string[]> =>
  (await inSynapse(`find /data/media_store -type f -size ${size}c`)).split('\n').filter(Boolean);

describe('files between two browsers', () => {
  it('100 MB arrive unchanged, and one byte more is refused', async () => {
    const { ann, ben, roomId } = await annAndBen();
    const large = { ...file(0), size: 100 * MB, name: 'hundred.dat', text: 'All of it' };
    const key = await ann.browser.lab.sendFile(roomId, large);
    expect(key).toMatch(HEX);
    const eventId = await arrived(ben, roomId, 'hundred.dat');
    expect((await filesIn(ben, roomId)).at(-1)).toMatchObject({
      ...{ name: 'hundred.dat', size: 100 * MB, shows: 'download', mayRun: false },
      text: 'All of it',
    });
    const opened = await ben.browser.lab.openFile(roomId, eventId);
    expect(opened).toEqual({
      ...{ size: 100 * MB, type: 'application/octet-stream' },
      sha256: await ann.browser.lab.hashOfFile(large),
    });
    const steps = await ann.browser.lab.fileSteps();
    expect(steps.slice(0, 3)).toEqual(['locking 0', 'locking 100', 'sending 0']);
    expect(steps.at(-1)).toBe('sending 100');

    const uploads = ann.browser.requests().filter(isUpload).length;
    const tooLarge = { ...large, size: 100 * MB + 1, name: 'too-large.bin' };
    expect(await ann.browser.lab.sendFile(roomId, tooLarge)).toBe('file_too_large');
    expect(ann.browser.requests().filter(isUpload)).toHaveLength(uploads);
  }, 600_000);

  it('the server has neither the beginning nor the name nor the type of a file', async () => {
    const { ann, ben, roomId } = await annAndBen();
    const picture = file(300_000, { type: 'image/gif', text: 'A caption nobody else reads' });
    // It begins like a GIF, so the sender states that it is one.
    const gif = { ...picture, head: 'GIF89aPLAIN-PICTURE-BEGINNING' };
    const plain = file(200_000);
    for (const sent of [gif, plain]) {
      expect(await ann.browser.lab.sendFile(roomId, sent)).toMatch(HEX);
      await arrived(ben, roomId, sent.name);
    }
    expect((await filesIn(ben, roomId)).find((f) => f.name === gif.name)?.shows).toBe('picture');

    // Positive control: the storage does hold a file of each size.
    for (const { size } of [gif, plain]) expect(await storedWithSize(size)).toHaveLength(1);
    const found = await inSynapse(
      'grep -rlE "PLAIN-(PICTURE-)?BEGINNING|secret-name|caption nobody" /data/media_store || true',
    );
    expect(found.trim()).toBe('');
    const rows = await synapseSql(
      `SELECT media_type || '|' || coalesce(upload_name, '') FROM local_media_repository
       WHERE media_length IN (${gif.size}, ${plain.size})`,
    );
    expect(rows.trim().split('\n')).toEqual([
      'application/octet-stream|',
      'application/octet-stream|',
    ]);
    const events = await synapseSql(
      `SELECT count(*) FROM event_json WHERE room_id = '${roomId}'
       AND (json LIKE '%secret-name%' OR json LIKE '%image/gif%' OR json LIKE '%mxc://%'
         OR json LIKE '%caption nobody%')`,
    );
    expect(events.trim()).toBe('0');
    // The upload itself named nothing either.
    const uploads = ann.browser.requests().filter(isUpload);
    expect(uploads.map((r) => new URL(r.url()).search)).toEqual(uploads.map(() => ''));
    expect(uploads.at(-1)?.headers()['content-type']).toBe('application/octet-stream');
  });

  it('a file that was changed on the server is refused, and someone outside reads nothing', async () => {
    const { ann, ben, roomId } = await annAndBen();
    const sent = file(150_000);
    expect(await ann.browser.lab.sendFile(roomId, sent)).toMatch(HEX);
    const eventId = await arrived(ben, roomId, sent.name);
    const [path = ''] = await storedWithSize(sent.size);
    expect(path).not.toBe('');
    expect(await ben.browser.lab.openFile(roomId, eventId)).toMatchObject({ size: sent.size });
    const mediaId = (
      await synapseSql(
        `SELECT media_id FROM local_media_repository WHERE media_length = ${sent.size}`,
      )
    ).trim();
    const serverName = (await ann.browser.lab.ids()).userId.split(':').slice(1).join(':');
    const address = `/_matrix/client/v1/media/download/${serverName}/${mediaId}`;
    const outsider = await login();
    const get = (from: string, token?: string) =>
      fetch(`${MATRIX_PROXY_URL}${from}`, {
        headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
      });
    const answer = await get(address, outsider.token);
    const body = Buffer.from(await answer.arrayBuffer());
    // The server cannot know who may have a file, so the lock is all that protects it.
    if (answer.status === 200) {
      expect(body).toHaveLength(sent.size);
      expect(body.includes(sent.head)).toBe(false);
      expect(answer.headers.get('content-type')).toBe('application/octet-stream');
    } else {
      expect(answer.status).toBeGreaterThanOrEqual(400);
    }
    expect((await get(address)).status).toBe(401);
    // The old way, which needs no sign-in, is closed.
    const old = await get(`/_matrix/media/v3/download/${serverName}/${mediaId}`);
    expect(old.status).toBeGreaterThanOrEqual(400);

    // One bit of it changes on the server's disk.
    await inSynapse(
      `python -c "import sys; p = sys.argv[1]; b = bytearray(open(p, 'rb').read()); b[1000] ^= 1; open(p, 'wb').write(b)" ${path}`,
    );
    expect(await ben.browser.lab.openFile(roomId, eventId)).toBe('damaged');
  });

  it('nothing is sent after a break or a stop, and a token is renewed in between', async () => {
    const { ann, ben, roomId } = await annAndBen();
    const { lab, page } = ann.browser;
    const before = (await filesIn(ben, roomId)).length;

    const broken = file(90_000);
    const cut = await interruptAt(page, isUpload, 'before');
    expect(await lab.sendFile(roomId, broken)).toBe('not_sent');
    await cut.restore();

    // Held on its way, until "Stop" is pressed.
    const stopped = file(80_000);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**${UPLOAD}`, async (route, request) => {
      if (request.method() !== 'POST') return route.fallback();
      await held;
      await route.abort().catch(() => undefined);
    });
    const sending = lab.sendFile(roomId, stopped);
    await eventually(async () => (await lab.fileSteps()).at(-1) === 'sending 0');
    await lab.stopFile();
    expect(await sending).toBe('stopped');
    release();
    await page.unroute(`**${UPLOAD}`);

    // The server says once that it does not know the token.
    const renewed = file(70_000);
    let refused = 0;
    await page.route(`**${UPLOAD}`, (route, request) => {
      if (request.method() !== 'POST' || refused > 0) return route.fallback();
      refused += 1;
      return route.fulfill({
        status: 401,
        headers: { 'access-control-allow-origin': '*' },
        json: { errcode: 'M_UNKNOWN_TOKEN', error: 'Unknown' },
      });
    });
    const uploads = ann.browser.requests().filter(isUpload).length;
    expect(await lab.sendFile(roomId, renewed)).toMatch(HEX);
    await page.unroute(`**${UPLOAD}`);
    const tokens = ann.browser
      .requests()
      .filter(isUpload)
      .slice(uploads)
      .map((r) => r.headers()['authorization']);
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).not.toBe(tokens[1]);

    const eventId = await arrived(ben, roomId, renewed.name);
    expect(await ben.browser.lab.openFile(roomId, eventId)).toMatchObject({
      size: renewed.size,
      sha256: await lab.hashOfFile(renewed),
    });
    await sleep(3_000);
    const names = (await filesIn(ben, roomId)).slice(before).map((f) => f.name);
    expect(names).toEqual([renewed.name]);
    expect((await filesIn(ann, roomId)).map((f) => f.name)).not.toContain(broken.name);
    expect((await filesIn(ann, roomId)).map((f) => f.name)).not.toContain(stopped.name);
  });

  it('a file waits for someone who has not opened the chat, and is deleted like a text', async () => {
    const [ann, cem] = [await newDevice(), await newDevice()];
    await connectPeople(relay, ann.person, cem.person);
    await turnOn(ann);
    await turnOn(cem);
    const { lab } = ann.browser;
    const roomId = await lab.createDirect((await cem.browser.lab.ids()).userId);
    await eventually(async () => (await blockOf(ann.browser, roomId)) === 'waiting_for_member');
    const early = file(60_000, { text: 'Sent before you came' });
    // The upload goes out now, the message with its key only once Cem is there.
    expect(await lab.sendFile(roomId, early)).toMatch(HEX);
    expect(await filesIn(ann, roomId)).toMatchObject([{ name: early.name, eventId: null }]);
    await eventually(async () =>
      (await cem.browser.lab.conversations()).some((c) => c.roomId === roomId),
    );
    await cem.browser.lab.join(roomId);
    const eventId = await arrived(cem, roomId, early.name);
    expect(await cem.browser.lab.openFile(roomId, eventId)).toMatchObject({
      size: early.size,
      sha256: await lab.hashOfFile(early),
    });

    await eventually(async () => (await filesIn(ann, roomId))[0]?.eventId === eventId);
    expect(await lab.deleteForEveryone(roomId, eventId)).toBe('done');
    await eventually(async () => (await filesIn(cem, roomId)).length === 0);
    // The key went with the message: nobody opens the file any more.
    expect(await cem.browser.lab.openFile(roomId, eventId)).toBe('not_possible');
    expect(await storedWithSize(early.size)).toHaveLength(1);
  });
});
