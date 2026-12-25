import type { Locator, Page } from '@playwright/test';
import { expect, it } from 'vitest';
import { type Device, PAGE_ORIGIN, useBrowsers } from './browser.js';
import { confirmKey, dialogOf, introduce, pressIn, seesChats, seesHeading } from './browser-app.js';
import { synapseLog, useRealRelay } from './real-relay.js';
import { eventually, newEmail } from './relay-harness.js';
import { compose, type Json, object, text } from './support.js';

/**
 * The first trial, played through by three people in the app as built, behind the web server of the
 * live site. The names, texts and the group's name are looked for in every log and database.
 */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay, 'app');

const ANN = 'Ann Kestrel';
const BEN = 'Ben Harrier';
const CEM = 'Cem Osprey';
const GROUP = 'Heron walks';
const REASON = 'Ben keeps asking where I live, although I said no to the wagtail.';
const CANNOT_WRITE = 'You can’t write in this group right now. You can still read it or leave.';
const LONG = 90_000;

interface Someone {
  readonly device: Device;
  readonly page: Page;
}
interface Trio {
  readonly ann: Someone;
  readonly ben: Someone;
  readonly cem: Someone;
}

/** A folder for pictures, if one is wanted. */
const shots = process.env['TRIAL_SHOTS'];
const shoot = async (page: Page, name: string): Promise<void> => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, animations: 'disabled' });
};

// ---- One step each ----

/** Signed in, set up, and at the chats. Each person has a recovery key of their own. */
async function setUp(name: string): Promise<Someone> {
  const device = await newDevice(newEmail());
  const { context, page } = device.browser;
  await context.addInitScript((accountId: string) => {
    localStorage.setItem('df_alpha_live_account', accountId);
  }, device.person.accountId);
  const answer = await page.goto(`${PAGE_ORIGIN}/messages`);
  expect([answer?.status(), answer?.headers()['cache-control']]).toEqual([200, 'no-cache']);
  await introduce(page, name);
  await confirmKey(page);
  await seesHeading(page, 'Messages are on');
  await pressIn(page, 'Done');
  await seesChats(page);
  return { device, page };
}

const list = (page: Page): Locator => page.getByRole('navigation', { name: 'Chats' });
const row = (page: Page, name: string): Locator =>
  list(page)
    .locator('.df-chats__row')
    .filter({ has: page.locator('.df-chats__name', { hasText: name }) });
const chat = (page: Page): Locator => page.locator('.df-chat');
const message = (page: Page, content: string): Locator =>
  chat(page).locator('.df-chat__message').filter({ hasText: content }).last();
const open = async (page: Page, name: string): Promise<void> => {
  await row(page, name).click({ timeout: LONG });
  await chat(page).getByRole('heading', { name, level: 2 }).waitFor();
};
const write = async (page: Page, content: string): Promise<void> => {
  await page.getByRole('textbox').fill(content);
  await page.keyboard.press('Enter');
};
const sees = (page: Page, content: string): Promise<void> =>
  message(page, content).waitFor({ timeout: LONG });
/** Gone from the others' server too, so that it can be answered. */
const isSent = (page: Page, content: string): Promise<unknown> =>
  eventually(async () => !/Sending|Waiting/.test(await message(page, content).innerText()), {
    timeoutMs: LONG,
  });
const choose = async (page: Page, menu: Locator, ...entries: readonly string[]): Promise<void> => {
  await menu.click();
  for (const name of entries) await page.getByRole('menuitem', { name, exact: true }).click();
};
const menuOf = (page: Page, content: string): Locator =>
  message(page, content).getByRole('button', { name: /^Actions for/ });
const closeDialog = async (page: Page): Promise<void> => {
  await page.keyboard.press('Escape');
  await dialogOf(page).waitFor({ state: 'hidden' });
};

// ---- Up to the end that is compared ----

const TEXTS = {
  hello: 'Hello Ben, the wagtail is back',
  answer: 'Hello Ann, send me your address',
  no: 'No, I do not want that',
  plan: 'Shall we meet by the wagtail pond?',
  reply: 'Yes, at the wagtail pond at nine',
  edited: 'Yes, at the wagtail pond at ten',
  gone: 'This wagtail line goes away',
  cem: 'I bring the wagtail map',
  reloaded: 'Good, I bring wagtail stickers',
} as const;

/** Contacts by a link and by a code, a chat of two and a group of three. */
async function meet(withShots = false): Promise<Trio> {
  const [ann, ben, cem] = await Promise.all([setUp(ANN), setUp(BEN), setUp(CEM)]);
  const [a, b, c] = [ann.page, ben.page, cem.page];

  await a.getByRole('button', { name: 'Invite someone' }).click();
  await pressIn(a, 'Make invite');
  const link = await dialogOf(a).getByLabel('Your link').inputValue();
  await pressIn(a, 'Done');
  await b.goto(link);
  await seesHeading(b, 'Use an invite');
  expect(new URL(b.url()).hash).toBe('');
  await pressIn(b, 'Send request');
  await seesHeading(b, 'Request sent');
  await closeDialog(b);

  await pressIn(a, 'Invite someone');
  await dialogOf(a).getByLabel('You’re together: show a code').check();
  await pressIn(a, 'Make invite');
  const code = await dialogOf(a).locator('.df-contacts__code [aria-hidden]').innerText();
  await pressIn(a, 'Done');
  await c.getByRole('button', { name: 'I have an invite' }).click();
  await dialogOf(c).getByLabel('Link or code').fill(code.toLowerCase());
  await pressIn(c, 'Send request');
  await seesHeading(c, 'Request sent');
  await closeDialog(c);

  for (const name of [BEN, CEM]) {
    await dialogOf(a)
      .getByRole('button', { name: `Accept ${name}` })
      .click({ timeout: LONG });
  }
  await dialogOf(a)
    .getByRole('button', { name: `Write to ${CEM}` })
    .waitFor();
  if (withShots) await shoot(a, 'contacts');

  await dialogOf(a)
    .getByRole('button', { name: `Write to ${BEN}` })
    .click();
  await chat(a).waitFor({ timeout: LONG });
  // Ben has not opened the chat, so it waits here first.
  await write(a, TEXTS.hello);
  await open(b, ANN);
  await sees(b, TEXTS.hello);
  await write(b, TEXTS.answer);
  await sees(a, TEXTS.answer);
  await write(a, TEXTS.no);
  await sees(b, TEXTS.no);
  if (withShots) await shoot(a, 'chat-of-two');

  await list(a).getByRole('button', { name: 'New chat' }).click();
  await pressIn(a, 'New group');
  await dialogOf(a).getByLabel('Name of the group').fill(GROUP);
  for (const name of [BEN, CEM]) await dialogOf(a).getByLabel(name).check();
  await pressIn(a, 'Make group');
  await chat(a).getByRole('heading', { name: GROUP }).waitFor({ timeout: LONG });
  for (const page of [b, c]) {
    await list(page)
      .getByRole('button', { name: `Look at the invitation from ${ANN}` })
      .click({ timeout: LONG });
    await pressIn(page, 'Join');
    await dialogOf(page).waitFor({ state: 'hidden', timeout: LONG });
  }
  await write(a, TEXTS.plan);
  for (const page of [b, c]) await sees(page, TEXTS.plan);
  await open(b, GROUP);
  await open(c, GROUP);

  // Strangers to each other, but they see each other's names.
  for (const [page, other] of [
    [b, CEM],
    [c, BEN],
  ] as const) {
    await choose(
      page,
      page.getByRole('button', { name: `Actions for the chat with ${GROUP}` }),
      'People',
    );
    await dialogOf(page).getByText(`${other} · Not a contact`).waitFor({ timeout: LONG });
    await closeDialog(page);
  }

  await choose(b, menuOf(b, TEXTS.plan), 'Reply');
  await write(b, TEXTS.reply);
  for (const page of [a, c]) {
    await sees(page, TEXTS.reply);
    await message(page, TEXTS.reply).getByText(TEXTS.plan).waitFor();
  }
  await choose(a, menuOf(a, TEXTS.reply), 'React', 'Heart');
  for (const page of [b, c]) {
    await message(page, TEXTS.reply)
      .getByRole('button', { name: /^Heart, 1 person/ })
      .waitFor({ timeout: LONG });
  }
  await isSent(b, TEXTS.reply);
  await choose(b, menuOf(b, TEXTS.reply), 'Edit');
  await write(b, TEXTS.edited);
  for (const page of [a, c]) {
    await sees(page, TEXTS.edited);
    await message(page, TEXTS.edited).getByText('Edited').waitFor();
  }
  await write(c, TEXTS.gone);
  await sees(a, TEXTS.gone);
  await sees(b, TEXTS.gone);
  await isSent(c, TEXTS.gone);
  await choose(c, menuOf(c, TEXTS.gone), 'Delete');
  await pressIn(c, 'Delete for everyone');
  for (const page of [a, b]) {
    await chat(page).getByText(`${CEM} deleted this message.`).waitFor({ timeout: LONG });
    await expect.poll(() => chat(page).getByText(TEXTS.gone).count()).toBe(0);
  }
  await write(c, TEXTS.cem);
  for (const page of [a, b]) await sees(page, TEXTS.cem);

  // The web server answers for the page itself. Synapse must not answer with who was here before
  // the others joined: then they would get no key for what is written next.
  await a.reload();
  await open(a, GROUP);
  await write(a, TEXTS.reloaded);
  for (const page of [b, c]) {
    await sees(page, TEXTS.reloaded);
    expect(await chat(page).getByText('can’t be opened').count()).toBe(0);
  }
  return { ann, ben, cem };
}

// ---- What Ben sees and hears at the end ----

const withoutTimes = (shown: string): string =>
  shown.replace(/\b\d{1,2}:\d{2}( [AP]M)?/g, '{time}').replace(/^(now|\d+ (min|h))$/gm, '{ago}');

/**
 * From now on, every piece of text that the messenger shows or reads out. Ben then looks at both
 * chats as they are, and stays in the group: so both runs record the same moments.
 */
async function watch(page: Page): Promise<void> {
  // As text, because the types of this folder know no document.
  await page.evaluate(`(() => {
    const seen = new Set();
    const look = () => {
      const parts = document.querySelectorAll('.df-chats, dialog, [role=status], [role=alert]');
      for (const part of parts) {
        const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) seen.add(texts.currentNode.data.trim());
        for (const named of part.querySelectorAll('[aria-label], [title], [placeholder]')) {
          for (const name of ['aria-label', 'title', 'placeholder']) {
            seen.add(named.getAttribute(name) ?? '');
          }
        }
      }
    };
    look();
    new MutationObserver(look).observe(document.body, {
      subtree: true, childList: true, characterData: true, attributes: true,
    });
    globalThis.trialSeen = seen;
  })()`);
  await open(page, ANN);
  await sees(page, TEXTS.no);
  await message(page, TEXTS.answer).getByText('Read').waitFor({ timeout: LONG });
  await open(page, GROUP);
  await sees(page, TEXTS.reloaded);
  await message(page, TEXTS.edited).getByText('Read by 2').waitFor({ timeout: LONG });
}
async function whatBenSaw({ page }: Someone) {
  await chat(page).getByText(CANNOT_WRITE).waitFor({ timeout: LONG });
  await chat(page).getByText(`${ANN} left.`).waitFor();
  expect(await page.getByRole('textbox').count()).toBe(0);
  const inGroup = await chat(page).innerText();
  await open(page, ANN);
  await chat(page)
    .getByText(`${ANN} left this chat. You can’t write here any more.`)
    .waitFor({ timeout: LONG });
  const ofTwo = await chat(page).innerText();
  // One more look at the contacts, which the page repeats every 30 seconds.
  await page.waitForTimeout(35_000);
  const lines = await page.evaluate<readonly string[]>('[...globalThis.trialSeen]');
  return {
    ofTwo: withoutTimes(ofTwo),
    inGroup: withoutTimes(inGroup),
    list: withoutTimes(await list(page).innerText()),
    lines: [...new Set(lines.map(withoutTimes))].sort(),
  };
}
async function contactsOf({ device }: Someone): Promise<readonly Json[]> {
  const { json } = await relay.api(device.person, 'GET', 'messenger/contacts');
  return (json['contacts'] as readonly unknown[]).map(object);
}

const reportIds = async (): Promise<readonly string[]> => {
  const { json } = await relay.asAdmin('GET', 'messenger/reports');
  return (json['reports'] as readonly unknown[]).map((entry) => text(object(entry)['id']));
};

// ---- The trial ----

it('the whole trial, and a block that looks like an ordinary leave', async () => {
  // First the run to compare with: Ann only leaves both chats.
  const plain = await meet();
  await watch(plain.ben.page);
  for (const [name, button] of [
    [BEN, 'Leave chat'],
    [GROUP, 'Leave group'],
  ] as const) {
    const { page } = plain.ann;
    await open(page, name);
    await choose(
      page,
      page.getByRole('button', { name: `Actions for the chat with ${name}` }),
      'Leave this chat',
    );
    await pressIn(page, button);
    await dialogOf(page).waitFor({ state: 'hidden', timeout: LONG });
    await row(page, name).waitFor({ state: 'hidden' });
  }
  const afterLeaving = await whatBenSaw(plain.ben);
  for (const { device } of Object.values(plain) as readonly Someone[]) {
    await device.browser.close();
  }

  const trio = await meet(true);
  const { ann, ben, cem } = trio;
  const a = ann.page;
  await shoot(a, 'group');
  await a.setViewportSize({ width: 390, height: 844 });
  await shoot(a, 'phone-group');
  await a.getByRole('button', { name: 'Back to chats' }).click();
  await shoot(a, 'phone-list');
  await a.setViewportSize({ width: 1280, height: 720 });

  await watch(ben.page);
  await open(a, BEN);
  await sees(a, TEXTS.answer);
  const bensId = text((await contactsOf(ann)).find((c) => c['displayName'] === BEN)?.['userId']);
  await choose(a, menuOf(a, TEXTS.answer), `Block ${BEN}`);
  await seesHeading(a, `Block ${BEN}?`);
  const shared = await dialogOf(a).locator('.df-msg-names li').allInnerTexts();
  expect([...shared].sort()).toEqual([`Chat with ${BEN}`, `${GROUP} (3 people)`]);
  await shoot(a, 'block');

  // The report: what is read from the screen is what an administrator opens.
  await pressIn(a, 'Report first');
  await dialogOf(a).getByLabel('Insults or harassment').check();
  await dialogOf(a).getByLabel('What happened?').fill(REASON);
  await dialogOf(a).getByRole('checkbox', { name: TEXTS.no }).check();
  await pressIn(a, 'Look at the report');
  const preview = dialogOf(a).getByRole('region', { name: 'What is sent' });
  const [about, topic, reason] = await preview.locator('dd').allInnerTexts();
  const shown = await Promise.all(
    (await preview.locator('li').all()).map(async (entry) => ({
      sender: (await entry.locator('p').first().innerText()).split(' · ')[0],
      sentAt: await entry.locator('time').getAttribute('datetime'),
      text: await entry.locator('.df-msg-preview__text').innerText(),
    })),
  );
  await shoot(a, 'report-preview');
  const before = await reportIds();
  await pressIn(a, 'Send report');
  await seesHeading(a, 'Report sent');
  const ids = (await reportIds()).filter((id) => !before.includes(id));
  expect(ids).toHaveLength(1);
  const read = await relay.asAdmin('POST', `messenger/reports/${ids[0]}/read`);
  const report = object(read.json['report']);
  const sent = (report['messages'] as readonly unknown[]).map(object);
  expect([about, topic, reason]).toEqual([BEN, 'Insults or harassment', REASON]);
  expect(report).toMatchObject({ reportedUserId: bensId, category: 'harassment', reason });
  expect(shown).toEqual(
    sent.map((m) => ({
      sender: m['senderId'] === bensId ? BEN : 'You',
      sentAt: m['sentAt'],
      text: m['text'],
    })),
  );
  expect(shown.map((m) => m.text)).toEqual([TEXTS.answer, TEXTS.no]);
  // Nothing went out that the preview did not name.
  expect(Object.keys(report).sort()).toEqual(['category', 'messages', 'reason', 'reportedUserId']);
  for (const m of sent) {
    expect(Object.keys(m).sort()).toEqual(['eventId', 'senderId', 'sentAt', 'text']);
  }

  await pressIn(a, `Block ${BEN}`);
  await pressIn(a, 'Block and leave 2 chats');
  await seesHeading(a, `${BEN} is blocked`);
  await pressIn(a, 'Done');
  await row(a, BEN).waitFor({ state: 'hidden' });
  await row(a, GROUP).waitFor({ state: 'hidden' });

  // Ben's page against the one of the first run.
  expect(await whatBenSaw(ben)).toEqual(afterLeaving);
  await chat(cem.page).getByText(CANNOT_WRITE).waitFor({ timeout: LONG });
  await chat(cem.page).getByText(`${ANN} left.`).waitFor();

  // Unblocked, but neither a contact nor back in a chat.
  await choose(a, a.getByRole('button', { name: 'Messages menu' }), 'Message settings');
  await pressIn(a, 'Blocked people');
  await pressIn(a, `Unblock ${BEN}`);
  await pressIn(a, 'Unblock');
  await dialogOf(a).getByText('You haven’t blocked anyone.').waitFor();
  await closeDialog(a);
  await a.reload();
  await seesChats(a);
  await a.waitForTimeout(5_000);
  expect(await list(a).locator('.df-chats__row').count()).toBe(0);
  expect((await contactsOf(ann)).map((c) => c['displayName'])).toEqual([CEM]);

  for (const theme of ['lumen-dark', 'lumen-light']) {
    for (const [who, page] of [
      ['ben', ben.page],
      ['cem', cem.page],
    ] as const) {
      await page.evaluate(`document.documentElement.setAttribute('data-df-theme', '${theme}')`);
      await shoot(page, `${theme}-${who}`);
    }
  }

  await expectNoTraces(trio, bensId);
}, 900_000);

const dump = (service: string, user: string, name: string): Promise<string> =>
  compose('exec', '-T', service, 'pg_dump', '--data-only', '-U', user, name);

/** What people wrote and are called: only on their devices, but for the names in the relay. */
async function expectNoTraces(trio: Trio, bensId: string): Promise<void> {
  const secrets = /\bwagtail\b|Heron walks|send me your address|do not want that/;
  const names = /\b(Kestrel|Harrier|Osprey)\b/;
  const [relayData, synapseData] = [
    await dump('postgres', 'dayflow', 'dayflow'),
    await dump('synapse-postgres', 'synapse', 'synapse'),
  ];
  const logs = [await relay.log(), await synapseLog()];
  // Each place really has what this run did.
  expect([relayData.includes(BEN), synapseData.includes(bensId)]).toEqual([true, true]);
  // Synapse writes warnings only, so its start is all that is always there.
  expect([logs[0]?.includes('/v1/messenger'), logs[1]?.includes('STARTING SERVER')]).toEqual([
    true,
    true,
  ]);
  const where = {
    relayData: secrets.test(relayData),
    synapseData: secrets.test(synapseData) || names.test(synapseData),
    relayLog: secrets.test(logs[0] ?? '') || names.test(logs[0] ?? ''),
    synapseLog: secrets.test(logs[1] ?? '') || names.test(logs[1] ?? ''),
    consoles: (Object.values(trio) as readonly Someone[]).some(({ device }) => {
      const written = device.browser.consoleText();
      return secrets.test(written) || names.test(written);
    }),
  };
  expect(where).toEqual({
    ...{ relayData: false, synapseData: false },
    ...{ relayLog: false, synapseLog: false, consoles: false },
  });
}
