/**
 * Encrypted chat end to end: two browsers, and a look into both databases for anything readable.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';

const SECRET = 'ward round moved to four';
const REPLY = 'understood, four it is';
const PLANTED = 'send it to the new account';
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
/** Forty seconds of sound that names what is in it: long enough to be fetched in parts. */
function recording() {
  const rate = 44_100;
  const data = Buffer.alloc(rate * 2 * 40);
  for (let i = 0; i < data.length; i += 2) data.writeInt16LE(((i * 7) % 2000) - 1000, i);
  data.write(SECRET, 3_000_000);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

export async function encryptedScenario({
  users: [alice, bob, carol],
  openChat,
  newBrowser,
  web,
  docker,
  run,
  owner,
  files,
  step,
  problems,
}) {
  const list = (window) => window.locator('.df-chat-messages');
  const write = async (window, text) => {
    await window.getByRole('textbox', { name: 'Message' }).fill(text);
    await window.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(list(window).getByText(text, { exact: true })).toBeVisible();
  };
  const withChat = async (who, name) => {
    const window = await openChat(who);
    await window.getByRole('button', { name }).first().click();
    return window;
  };

  // Observe actual playback, including detached Audio elements.
  for (const { page } of [alice, bob]) {
    await page.evaluate(() => {
      window.messageAlerts = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = async function () {
        await play.call(this);
        if (this.src.includes('/sounds/')) window.messageAlerts.push(this.volume);
      };
    });
  }
  const alerts = (user) => user.page.evaluate(() => window.messageAlerts);
  const a = await openChat(alice);
  await a.getByRole('button', { name: 'Message bob, online' }).click();
  await write(a, SECRET);
  await expect(a.locator('.df-chat-head')).toContainText('Encrypted');
  const b = await withChat(bob, /^alice/);
  await expect(list(b).getByText(SECRET)).toBeVisible();
  await expect.poll(() => alerts(bob)).toEqual([1]);
  expect(await alerts(alice)).toEqual([]);
  await write(b, REPLY);
  await expect(list(a).getByText(REPLY)).toBeVisible();
  step('a new chat is encrypted, and both read each other');

  const theirs = list(b).locator('.df-chat-msg', { hasText: SECRET });
  await theirs.getByRole('button', { name: 'Add a reaction' }).click();
  await theirs.getByRole('button', { name: 'React with 👍' }).click();
  await expect(
    list(a).locator('.df-chat-msg', { hasText: SECRET }).getByRole('button', { name: '👍 1' }),
  ).toBeVisible();
  await expect.poll(() => alerts(alice)).toEqual([1]);
  expect(await alerts(bob)).toEqual([1]);
  step('each recipient hears one full-volume alert, and reactions stay silent');

  const previews = [];
  for (const [who, { page }] of Object.entries({ alice, bob })) {
    page.on('request', (r) => r.url().includes('/v1/chat/preview') && previews.push(who));
  }
  await a.getByRole('textbox', { name: 'Message' }).fill('see https://example.com/inside now');
  // Longer than the composer waits before it would ask.
  await alice.page.waitForTimeout(1200);
  await a.getByRole('textbox', { name: 'Message' }).press('Enter');
  await expect(list(b).getByText('example.com/inside')).toBeVisible();
  await expect(list(b).locator('.df-chat-link')).toHaveCount(0);
  expect(previews).toEqual([]);
  step('no link, typed or received, is asked of the server');

  const room = (await owner.query('SELECT matrix_room_id AS id FROM chat_rooms WHERE encrypted'))
    .rows[0].id;
  const planted = await bob.page.evaluate(
    async ({ room, body }) => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('df.chat.matrix.'));
      const { homeserverUrl, accessToken } = JSON.parse(localStorage[key]);
      const res = await fetch(
        `${homeserverUrl}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.room.message/planted`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ msgtype: 'm.text', body }),
        },
      );
      return res.status;
    },
    { room, body: PLANTED },
  );
  expect(planted).toBe(403);
  const marked = (window) => list(window).getByText('Not encrypted', { exact: true });
  await expect(marked(a)).toHaveCount(0);
  step('the server takes no readable message into an encrypted chat, and nothing is marked');

  const sound = recording();
  await a.getByLabel('Files to send').setInputFiles([
    { name: 'ward-dot.png', mimeType: 'image/png', buffer: PICTURE },
    { name: 'handover.wav', mimeType: 'audio/wav', buffer: sound },
  ]);
  await a.getByRole('button', { name: 'Send' }).click();
  const picture = list(b).getByRole('img', { name: 'ward-dot.png' });
  await expect(picture).toBeVisible();
  await expect(picture).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => picture.evaluate((img) => img.naturalWidth)).toBe(1);
  const downloading = bob.page.waitForEvent('download');
  await list(b)
    .getByRole('button', { name: /^Download handover\.wav/ })
    .click();
  const saved = await downloading;
  expect(saved.suggestedFilename()).toBe('handover.wav');
  expect(readFileSync(await saved.path()).equals(sound)).toBe(true);
  step('files arrive sealed, are shown, and download as they were sent');

  const player = list(b).locator('audio');
  await expect(player).toHaveAttribute('src', /^\/sealed-media\//);
  await expect.poll(() => player.evaluate((el) => Math.round(el.duration))).toBe(40);
  const reached = await player.evaluate(
    (el) =>
      new Promise((resolve, reject) => {
        el.onseeked = () => resolve(el.currentTime);
        el.onerror = () => reject(new Error('could not play'));
        el.currentTime = 35;
      }),
  );
  expect(reached).toBeGreaterThan(34);
  const part = await player.evaluate(async (el) => {
    const res = await fetch(el.src, { headers: { Range: 'bytes=3000044-3000067' } });
    return { status: 206 === res.status, text: await res.text() };
  });
  expect(part).toEqual({ status: true, text: SECRET });
  step('sound plays and can be sought, opened part by part');

  const stored = readdirSync(files).map((name) => readFileSync(join(files, name)));
  expect(stored.length).toBe(2);
  for (const bytes of stored) {
    expect(bytes.includes(SECRET)).toBe(false);
    expect(bytes.includes(PICTURE.subarray(0, 16))).toBe(false);
  }
  const named = await owner.query(
    "SELECT count(*)::int AS n FROM chat_messages m WHERE to_jsonb(m)::text ~ 'ward-dot|handover'",
  );
  expect(named.rows[0].n).toBe(0);
  await expect(a.locator('.df-chat-hub')).toContainText('Files (2)');
  step('the server holds neither the bytes nor the names, and the chat lists its files');

  const tab = await alice.context.newPage();
  tab.on('pageerror', (e) => problems.push(`alice, second tab: ${e.message}`));
  await tab.goto(web);
  const second = await withChat({ page: tab }, /^bob/);
  await expect(list(second).getByText(SECRET)).toBeVisible();
  await write(second, 'from the second tab');
  await expect(list(b).getByText('from the second tab')).toBeVisible();
  await write(b, 'to both tabs');
  await expect(list(second).getByText('to both tabs')).toBeVisible();
  await expect(list(a).getByText('to both tabs')).toBeVisible();
  step('two tabs share one set of keys');

  await alice.page.close();
  await write(b, 'after the first tab closed');
  await expect(list(second).getByText('after the first tab closed')).toBeVisible();
  await write(second, 'still sending');
  await expect(list(b).getByText('still sending')).toBeVisible();
  step('the other tab takes over when the first closes');

  await bob.page.reload();
  const again = await withChat(bob, /^alice/);
  await expect(list(again).getByText(SECRET)).toBeVisible();
  await expect(list(again).getByText('still sending')).toBeVisible();
  await expect(marked(again)).toHaveCount(0);
  step('after a reload the history opens');

  const toRelay = [];
  const noteSent = (r) => {
    if (r.method() === 'POST' && /\/v1\/chat\/rooms\/[^/]+\/(messages|files)/.test(r.url())) {
      toRelay.push(r.url());
    }
  };
  bob.page.on('request', noteSent);
  await bob.context.route('**/_matrix/**', (route) => route.abort());
  await bob.page.reload();
  // Without Matrix the chat has nothing to list it by: it is opened from the person.
  const cut = await openChat(bob);
  await cut.getByRole('button', { name: /^Message alice/ }).click();
  await expect(cut.locator('.df-chat-head')).toContainText('Encrypted');
  await cut.getByRole('textbox', { name: 'Message' }).fill('typed while cut off');
  await cut.getByRole('textbox', { name: 'Message' }).press('Enter');
  await expect(cut.getByRole('alert')).toContainText('not sent');
  await expect(cut.getByRole('textbox', { name: 'Message' })).toHaveValue('typed while cut off');
  expect(toRelay).toEqual([]);
  bob.page.off('request', noteSent);
  await bob.context.unroute('**/_matrix/**');
  await bob.page.reload();
  const restored = await withChat(bob, /^alice/);
  await expect(list(restored).getByText('still sending')).toBeVisible();
  step('with Matrix out of reach, nothing of an encrypted chat leaves the browser');

  await write(second, 'kept for later');
  await expect(list(restored).getByText('kept for later')).toBeVisible();
  await second.getByRole('button', { name: 'Recovery key' }).click();
  const keySheet = tab.getByRole('dialog', { name: 'Recovery key' });
  await keySheet.getByRole('button', { name: 'Make a recovery key' }).click();
  const recoveryKey = await keySheet.locator('code').innerText();
  expect(recoveryKey.replace(/\s/g, '').length).toBeGreaterThan(40);
  await keySheet.getByRole('button', { name: 'I saved it' }).click();
  step('a recovery key is made when asked for');

  const elsewhere = await newBrowser('alice');
  const third = await withChat(elsewhere, /^bob/);
  await expect(third.getByRole('button', { name: 'Read earlier messages' })).toBeVisible();
  await expect(list(third).getByText(SECRET)).toBeHidden();
  await write(restored, 'new for every browser');
  await expect(list(third).getByText('new for every browser')).toBeVisible();
  step('a new browser reads what is new, with nothing to do, and nothing from before');

  await third.getByRole('button', { name: 'Read earlier messages' }).click();
  const ask = elsewhere.page.getByRole('dialog', { name: 'Recovery key' });
  await ask.getByLabel('Recovery key').fill('not the key');
  await ask.getByRole('button', { name: 'Open messages' }).click();
  await expect(ask.getByRole('alert')).toContainText('not the recovery key');
  await ask.getByLabel('Recovery key').fill(recoveryKey);
  await ask.getByRole('button', { name: 'Open messages' }).click();
  await expect(ask).toContainText('You have a recovery key');
  await ask.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(list(third).getByText(SECRET)).toBeVisible();
  await expect(list(third).getByText('kept for later')).toBeVisible();
  await expect(list(third).getByRole('img', { name: 'ward-dot.png' })).toBeVisible();
  step('the recovery key opens the earlier messages and files');

  const added = await newBrowser('alice');
  const asking = await withChat(added, /^bob/);
  await asking.getByRole('button', { name: 'Read earlier messages' }).click();
  await added.page
    .getByRole('dialog', { name: 'Recovery key' })
    .getByRole('button', { name: 'Approve from another browser' })
    .click();
  const here = added.page.getByRole('dialog', { name: 'Approve a browser' });
  const there = tab.getByRole('dialog', { name: 'Approve a browser' });
  await there.getByRole('button', { name: 'Continue' }).click();
  await expect(here.getByRole('listitem')).toHaveCount(7);
  await expect(there.getByRole('listitem')).toHaveCount(7);
  expect(await here.getByRole('listitem').allInnerTexts()).toEqual(
    await there.getByRole('listitem').allInnerTexts(),
  );
  await there.getByRole('button', { name: 'They match' }).click();
  await here.getByRole('button', { name: 'They match' }).click();
  await expect(here).toContainText('This browser is approved', { timeout: 40_000 });
  await here.getByRole('button', { name: 'Close', exact: true }).last().click();
  await there.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(list(asking).getByText(SECRET)).toBeVisible();
  await added.page.close();
  step('approval from another browser opens the earlier messages, with no key typed');

  // As if carol had no browser with keys yet.
  await alice.context.route('**/_matrix/client/v3/keys/query*', (route) =>
    route.fulfill({ json: { device_keys: {} } }),
  );
  await second.getByRole('button', { name: /^Message carol/ }).click();
  await expect(second.getByRole('heading', { name: 'carol' })).toBeVisible();
  await write(second, 'before carol had keys');
  await expect(second.locator('.df-chat-head')).not.toContainText('Encrypted');
  await alice.context.unroute('**/_matrix/client/v3/keys/query*');
  const c = await withChat(carol, /^alice/);
  await expect(list(c).getByText('before carol had keys')).toBeVisible();
  await write(second, 'now sealed');
  await expect(second.locator('.df-chat-head')).toContainText('Encrypted');
  await expect(list(c).getByText('now sealed')).toBeVisible();
  await expect(list(c).locator('.df-chat-msg', { hasText: 'before carol' })).toContainText(
    'Not encrypted',
  );
  await expect(marked(c)).toHaveCount(1);
  step('a chat from before is encrypted by its maker, and what was older says it was not');

  await second.getByRole('button', { name: 'New meeting or group' }).click();
  const meet = tab.getByRole('dialog', { name: 'Conference and invite' });
  await meet.getByLabel('Title').fill('Rounds');
  await meet.locator('label', { hasText: 'bob' }).click();
  await meet.getByRole('button', { name: 'Create group' }).click();
  await expect(second.getByRole('heading', { name: 'Rounds' })).toBeVisible();
  await write(second, 'said before carol joined');
  await expect(second.locator('.df-chat-head')).toContainText('Encrypted');
  await second.getByRole('button', { name: 'Insert a meeting invite' }).click();
  await meet.locator('label', { hasText: 'carol' }).click();
  await meet.getByRole('button', { name: 'Post invite card' }).click();
  await c.getByRole('button', { name: 'Back to conversations' }).click();
  await c.getByRole('button', { name: /^Rounds/ }).click();
  await expect(list(c).getByText('said before carol joined')).toBeVisible({ timeout: 40_000 });
  step('someone added to a group reads what was written before');

  const fourth = await newBrowser('alice');
  const lost = await withChat(fourth, /^bob/);
  await lost.getByRole('button', { name: 'Read earlier messages' }).click();
  const sheet = fourth.page.getByRole('dialog', { name: 'Recovery key' });
  await sheet.getByRole('button', { name: 'I lost the key' }).click();
  await fourth.page
    .getByRole('dialog', { name: 'Start again' })
    .getByRole('button', { name: 'Lose them and start again' })
    .click();
  await expect(sheet.getByRole('button', { name: 'Make a recovery key' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Close', exact: true }).last().click();
  await write(restored, 'after starting again');
  await expect(list(lost).getByText('after starting again')).toBeVisible();
  step('without the key one can start again, and new messages arrive');

  const atRisk = () =>
    fourth.page.evaluate(
      () => Object.keys(localStorage).filter((k) => k.startsWith('df.chat.unsaved-keys.')).length,
    );
  await expect.poll(atRisk).toBe(1);
  let asked = '';
  fourth.page.once('dialog', (dialog) => {
    asked = dialog.message();
    void dialog.dismiss();
  });
  await fourth.page.keyboard.press('Escape');
  await fourth.page.getByRole('button', { name: 'Menu' }).click();
  await fourth.page.locator('[data-action="auth:sign-out"]').click();
  await expect.poll(() => asked).toContain('You have not saved a recovery key');
  expect(await atRisk()).toBe(1);
  step('signing out without a saved key is questioned first, and can be called off');

  const back = await withChat(fourth, /^bob/);
  await back.getByRole('button', { name: 'Recovery key', exact: true }).click();
  await sheet.getByRole('button', { name: 'Make a recovery key' }).click();
  const secondKey = await sheet.locator('code').innerText();
  expect(secondKey).not.toBe(recoveryKey);
  await sheet.getByRole('button', { name: 'I saved it' }).click();
  await expect.poll(atRisk).toBe(0);
  // Keys go into a backup some seconds after they arrive.
  const backedUp = () =>
    Number(
      docker(
        'exec',
        `${run}-synapse-pg`,
        'psql',
        '-U',
        'synapse',
        '-tAc',
        `SELECT count(*) FROM e2e_room_keys k WHERE k.version =
           (SELECT max(version) FROM e2e_room_keys_versions WHERE user_id = k.user_id AND deleted = 0)`,
      ),
    );
  await expect.poll(backedUp, { timeout: 30_000 }).toBeGreaterThan(0);
  const fifth = await newBrowser('alice');
  const last = await withChat(fifth, /^bob/);
  await last.getByRole('button', { name: 'Read earlier messages' }).click();
  const enter = fifth.page.getByRole('dialog', { name: 'Recovery key' });
  await enter.getByLabel('Recovery key').fill(secondKey);
  await enter.getByRole('button', { name: 'Open messages' }).click();
  await expect(enter).toContainText('You have a recovery key');
  await enter.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(list(last).getByText('after starting again')).toBeVisible();
  await expect(list(last).getByText(SECRET)).toBeHidden();
  step('the new recovery key opens what was written since, and not what was lost');

  const events = docker(
    'exec',
    `${run}-synapse-pg`,
    'psql',
    '-U',
    'synapse',
    '-tAc',
    "SELECT type || '=' || count(*) FROM events WHERE type IN ('m.room.message','m.room.encrypted') GROUP BY type",
  );
  // The one written before its chat was encrypted, and no other.
  expect(events).toMatch(/m\.room\.message=1\b/);
  expect(events).toMatch(/m\.room\.encrypted=\d+/);
  const readable = docker(
    'exec',
    `${run}-synapse-pg`,
    'psql',
    '-U',
    'synapse',
    '-tAc',
    `SELECT count(*) FROM event_json WHERE json LIKE '%${SECRET}%' OR json LIKE '%${REPLY}%'`,
  );
  expect(readable).toBe('0');
  const kept = await owner.query(
    "SELECT count(*)::int AS n FROM chat_messages m WHERE to_jsonb(m)::text LIKE '%ward round%'",
  );
  expect(kept.rows[0].n).toBe(0);
  step('neither database holds a readable word');
}
