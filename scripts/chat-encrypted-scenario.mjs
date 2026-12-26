/**
 * Encrypted chat end to end: two browsers, and a look into both databases for anything readable.
 */
import { expect } from '@playwright/test';

const SECRET = 'ward round moved to four';
const REPLY = 'understood, four it is';

export async function encryptedScenario({
  users: [alice, bob],
  openChat,
  newBrowser,
  web,
  docker,
  run,
  owner,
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

  const a = await openChat(alice);
  await a.getByRole('button', { name: 'Message bob, online' }).click();
  await write(a, SECRET);
  await expect(a.locator('.df-chat-head')).toContainText('Encrypted');
  const b = await withChat(bob, /^alice/);
  await expect(list(b).getByText(SECRET)).toBeVisible();
  await write(b, REPLY);
  await expect(list(a).getByText(REPLY)).toBeVisible();
  step('a new chat is encrypted, and both read each other');

  const theirs = list(b).locator('.df-chat-msg', { hasText: SECRET });
  await theirs.getByRole('button', { name: 'Add a reaction' }).click();
  await theirs.getByRole('button', { name: 'React with 👍' }).click();
  await expect(
    list(a).locator('.df-chat-msg', { hasText: SECRET }).getByRole('button', { name: '👍 1' }),
  ).toBeVisible();
  step('a reaction arrives');

  await write(a, 'see https://example.com/inside now');
  await expect(list(b).getByText('example.com/inside')).toBeVisible();
  await expect(list(b).locator('.df-chat-link')).toHaveCount(0);
  step('no link card asks the server about an address');

  await a.getByLabel('Files to send').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(SECRET),
  });
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(
    a.getByText('This chat is encrypted. Files cannot be sent to it yet.'),
  ).toBeVisible();
  step('a file is refused until files can be sealed');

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
  step('after a reload the history opens');

  await write(second, 'kept for later');
  await expect(list(again).getByText('kept for later')).toBeVisible();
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
  await write(again, 'new for every browser');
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
  step('the recovery key opens the earlier messages');

  const events = docker(
    'exec',
    `${run}-synapse-pg`,
    'psql',
    '-U',
    'synapse',
    '-tAc',
    "SELECT type || '=' || count(*) FROM events WHERE type IN ('m.room.message','m.room.encrypted') GROUP BY type",
  );
  expect(events).not.toContain('m.room.message=');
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
