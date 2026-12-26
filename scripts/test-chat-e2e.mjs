#!/usr/bin/env node
/**
 * The messenger end to end: three real browsers with fake cameras, a relay on a throwaway Postgres,
 * and a throwaway LiveKit. Needs Docker and a built relay and web app (`pnpm build`).
 */
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect } from '@playwright/test';

const ROOT = resolve(import.meta.dirname, '..');
const relayDist = (path) => import(join(ROOT, 'services/relay/dist', path));
const PORT = { pg: 25432, relay: 28787, web: 24173, lk: 27880, lkTcp: 27881, lkUdp: 27882 };
const LIVEKIT =
  'livekit/livekit-server:v1.14.1@sha256:d5156d09b1053fd51a11d4cb568031185813044ea6a93a19363705fa270b1b3c';
// The address of this machine on its network: a browser can always reach it, also on a host with
// many virtual interfaces, where loopback candidates are sometimes left out.
const HOST_IP =
  Object.entries(networkInterfaces())
    .filter(([name]) => !/^(lo|docker|br-|veth|virbr|tailscale|wg)/.test(name))
    .flatMap(([, all]) => all ?? [])
    .find((a) => a.family === 'IPv4' && !a.internal)?.address ?? '127.0.0.1';
const run = `dayflow-chat-e2e-${process.pid}`;
const work = mkdtempSync(join(tmpdir(), `${run}-`));
const cleanups = [];
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const step = (text) => console.log(`ok - ${text}`);

function container(name, args) {
  docker('run', '-d', '--rm', '--name', name, ...args);
  cleanups.push(() => docker('rm', '-f', name));
}

async function until(what, check) {
  for (let i = 0; i < 120; i++) {
    try {
      if (await check()) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function main() {
  const ownerPass = randomBytes(12).toString('hex');
  const appPass = randomBytes(12).toString('hex');
  const apiKey = 'e2ekey12345';
  const apiSecret = randomBytes(32).toString('base64url');

  container(`${run}-pg`, [
    '-p',
    `127.0.0.1:${PORT.pg}:5432`,
    '-e',
    'POSTGRES_USER=dayflow',
    '-e',
    'POSTGRES_DB=dayflow',
    '-e',
    `POSTGRES_PASSWORD=${ownerPass}`,
    '-e',
    `POSTGRES_APP_PASSWORD=${appPass}`,
    'postgres:17-alpine',
  ]);
  container(`${run}-livekit`, [
    '-p',
    `127.0.0.1:${PORT.lk}:7880`,
    '-p',
    `${HOST_IP}:${PORT.lkTcp}:${PORT.lkTcp}`,
    '-p',
    `${HOST_IP}:${PORT.lkUdp}:${PORT.lkUdp}/udp`,
    '-e',
    `LIVEKIT_KEYS=${apiKey}: ${apiSecret}`,
    '-e',
    `LIVEKIT_CONFIG=port: 7880\nrtc:\n  tcp_port: ${PORT.lkTcp}\n  udp_port: ${PORT.lkUdp}\n  use_external_ip: false\nroom:\n  auto_create: true\n`,
    LIVEKIT,
    '--node-ip',
    HOST_IP,
  ]);

  const { createDbPool } = await relayDist('db/pool.js');
  const { runMigrations } = await relayDist('db/migrate.js');
  const owner = createDbPool(`postgres://dayflow:${ownerPass}@127.0.0.1:${PORT.pg}/dayflow`);
  const pool = createDbPool(`postgres://dayflow_app:${appPass}@127.0.0.1:${PORT.pg}/dayflow`);
  cleanups.push(async () => Promise.all([owner.end(), pool.end()]));
  await until('Postgres', async () => (await owner.query('SELECT 1')).rowCount === 1);
  // The relay's role, as a real install makes it. Fed in, so file permissions do not matter.
  execFileSync('docker', ['exec', '-i', `${run}-pg`, 'sh', '-s'], {
    input: readFileSync(join(ROOT, 'deploy/docker/postgres-init/01-roles.sh')),
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  await runMigrations(owner);

  const web = `http://127.0.0.1:${PORT.web}`;
  const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  const { loadConfig } = await relayDist('config.js');
  const config = loadConfig({
    DAYFLOW_RELAY_BIND: '127.0.0.1',
    DAYFLOW_RELAY_PORT: String(PORT.relay),
    DAYFLOW_PUBLIC_URL: web,
    DAYFLOW_WEB_ORIGIN: web,
    DAYFLOW_ALLOW_ORIGINS: web,
    DAYFLOW_TRUST_PROXY: '0',
    LOG_LEVEL: 'error',
    DATABASE_URL: 'postgres://unused:unused@127.0.0.1:1/unused',
    REDIS_URL: 'redis://127.0.0.1:1',
    SMTP_URL: 'smtp://127.0.0.1:1',
    SMTP_FROM: 'DayFlow <no-reply@dayflow.local>',
    DAYFLOW_MASTER_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_TOKEN_HMAC_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
    DAYFLOW_CALLS_ENABLED: '1',
    DAYFLOW_LIVEKIT_URL: `ws://127.0.0.1:${PORT.lk}`,
    DAYFLOW_LIVEKIT_INTERNAL_URL: `http://127.0.0.1:${PORT.lk}`,
    DAYFLOW_LIVEKIT_API_KEY: apiKey,
    DAYFLOW_LIVEKIT_API_SECRET: apiSecret,
    DAYFLOW_CHAT_FILES_DIR: join(work, 'files'),
  });
  const { buildServer } = await relayDist('server.js');
  const { createPostgresRepository } = await relayDist('db/repository.js');
  const { createPostgresAdminRepository } = await relayDist('db/admin-repository.js');
  const { createChatStore } = await relayDist('chat/store.js');
  const { createMemoryMailer } = await relayDist('mail/mailer.js');
  const mailer = createMemoryMailer();
  const app = await buildServer({
    config,
    checkDb: async () => true,
    checkRedis: async () => true,
    repo: createPostgresRepository(pool),
    adminRepo: createPostgresAdminRepository(pool),
    chatStore: createChatStore(pool),
    mailer,
  });
  await app.listen({ host: '127.0.0.1', port: PORT.relay });
  cleanups.push(() => app.close());

  const preview = spawn(
    'pnpm',
    [
      '--filter',
      '@dayflow/web',
      'exec',
      'vite',
      'preview',
      '--port',
      String(PORT.web),
      '--strictPort',
    ],
    {
      cwd: ROOT,
      env: { ...process.env, VITE_RELAY_URL: `http://127.0.0.1:${PORT.relay}` },
      stdio: 'ignore',
      detached: true,
    },
  );
  cleanups.push(() => process.kill(-preview.pid));
  await until('the web app', async () => (await fetch(web)).ok);

  const browser = await chromium.launch({
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  cleanups.push(() => browser.close());

  const problems = [];
  const users = [];
  diagnose = async () => {
    for (const { name, page, trace } of users) {
      if (page.isClosed()) continue;
      await page.screenshot({ path: join(ROOT, 'test-results', `chat-fail-${name}.png`) });
      console.log(
        name,
        (await page.locator('dialog').allInnerTexts()).map((t) => t.slice(0, 300)),
      );
      console.log(trace.slice(-25).join('\n'));
    }
    console.log(docker('logs', '--tail', '40', `${run}-livekit`));
    console.log(problems);
  };
  async function user(name, viewport = { width: 1280, height: 800 }) {
    const context = await browser.newContext({ viewport, permissions: ['camera', 'microphone'] });
    const page = await context.newPage();
    const trace = [];
    users.push({ name, page, trace });
    page.on('console', (m) =>
      trace.push(
        m
          .text()
          .replace(/(access_token|join_request)=[^& ]+/g, '$1=…')
          .slice(0, 250),
      ),
    );
    page.on(
      'request',
      (r) => r.url().includes('/call') && trace.push(`${r.method()} ${r.url().split('/v1/')[1]}`),
    );
    page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
    const email = `${name}@example.test`;
    await page.goto(`${web}/request-account`);
    await page.locator('#df-auth-first-name').fill(name);
    await page.locator('#df-auth-email').fill(email);
    await page.locator('#df-auth-email').press('Enter');
    let code;
    await until(`the code for ${name}`, () => {
      code = mailer.sent.findLast((m) => m.to === email && m.code)?.code;
      return code;
    });
    await page.locator('#df-auth-otp-code').fill(code);
    await page
      .locator('#df-auth-otp-code')
      .press('Enter')
      .catch(() => {});
    await expect(page.getByRole('button', { name: 'DayFlow Messenger' })).toBeVisible();
    return { name, page, context };
  }
  const openChat = async ({ page }) => {
    const window = page.getByRole('dialog', { name: 'Messenger' });
    if (!(await window.isVisible())) {
      await page.getByRole('button', { name: 'DayFlow Messenger' }).click();
    }
    await expect(window).toBeVisible();
    return window;
  };
  /** Videos that are really playing frames. */
  const playing = ({ page }) =>
    page
      .locator('.df-chat-call video')
      .evaluateAll(
        (all) => all.filter((v) => v.videoWidth > 0 && !v.paused && v.currentTime > 0.5).length,
      );
  /** Bytes of sound that arrived, read from the elements that play it. */
  const hearing = ({ page }) =>
    page
      .locator('body > audio')
      .evaluateAll((all) => all.filter((a) => !a.paused && a.currentTime > 0.5).length);
  /** The call, docked above the chat. */
  const inCall = ({ page }) => page.getByRole('region', { name: 'Call' });
  /** Tiles whose picture is really drawn on screen. Playing is not enough: a video can play unseen. */
  async function showing({ page }) {
    let drawn = 0;
    for (const video of await page.locator('.df-chat-call video').all()) {
      const png = (await video.screenshot()).toString('base64');
      const green = await page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 32;
        canvas.height = 32;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, 32, 32);
        const d = ctx.getImageData(0, 0, 32, 32).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 90 && d[i] < 120) n++;
        return n / (d.length / 4);
      }, png);
      if (green > 0.5) drawn++;
    }
    return drawn;
  }

  /** No serious accessibility finding in the messenger. */
  async function accessible({ page }, what) {
    const { violations } = await new AxeBuilder({ page }).include('dialog[open]').analyze();
    const serious = violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map(
        (v) =>
          `${v.id}: ${v.nodes
            .map((n) => n.target.join(' '))
            .slice(0, 4)
            .join(', ')}`,
      );
    expect(serious, what).toEqual([]);
  }

  const alice = await user('alice');
  const bob = await user('bob');
  const carol = await user('carol', { width: 390, height: 780 });
  step('three new accounts signed in');

  const a = await openChat(alice);
  await expect(a.getByRole('button', { name: 'Message bob, online' })).toBeVisible();
  await expect(a.getByRole('button', { name: 'Message carol, online' })).toBeVisible();
  step('everyone is listed and online, with nothing to set up');
  await alice.page.keyboard.press('Control+k');
  await expect(a.getByRole('searchbox', { name: 'Find people or chats' })).toBeFocused();

  await a.getByRole('button', { name: 'Message bob, online' }).click();
  await a.getByRole('textbox', { name: 'Message' }).fill('Hello Bob');
  await a.getByRole('textbox', { name: 'Message' }).press('Enter');
  await expect(bob.page.locator('.df-ws-messenger-badge')).toHaveText('1');
  const b = await openChat(bob);
  await b
    .getByRole('button', { name: /^alice/ })
    .first()
    .click();
  await expect(b.locator('.df-chat-messages').getByText('Hello Bob')).toBeVisible();
  await b.getByRole('textbox', { name: 'Message' }).fill('Hi Alice');
  await b.getByRole('button', { name: 'Send' }).click();
  await expect(a.locator('.df-chat-messages').getByText('Hi Alice')).toBeVisible();
  step('direct messages both ways, live, with an unread count');

  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxAADjAwMDAAAGwMCAUdbEV0AAAAASUVORK5CYII=',
    'base64',
  );
  const big = randomBytes(30 * 1024 * 1024);
  writeFileSync(join(work, 'dot.png'), png);
  writeFileSync(join(work, 'report.bin'), big);
  await a
    .getByLabel('Files to send')
    .setInputFiles([join(work, 'dot.png'), join(work, 'report.bin')]);
  // Files wait with the message until Send.
  await expect(a.getByRole('list', { name: 'Files to be sent' })).toContainText('report.bin');
  await a.getByRole('button', { name: 'Send' }).click();
  const image = b.locator('.df-chat-messages').getByRole('img', { name: 'dot.png' });
  await expect.poll(() => image.evaluate((i) => i.naturalWidth)).toBe(2);
  const link = b.locator('.df-chat-messages').getByRole('link', { name: /report\.bin/ });
  await expect(link).toHaveAccessibleName(/30\.0 MB/, { timeout: 30_000 });
  const got = await bob.page.request.get(`${web}${await link.getAttribute('href')}`);
  expect(Buffer.from(await got.body()).equals(big)).toBe(true);
  const part = await bob.page.request.get(`${web}${await link.getAttribute('href')}`, {
    headers: { range: 'bytes=10-19' },
  });
  expect(part.status()).toBe(206);
  expect(Buffer.from(await part.body()).equals(big.subarray(10, 20))).toBe(true);
  const forged = await bob.page.request.get(
    `${web}${(await link.getAttribute('href')).replace(/s=./, 's=_')}`,
  );
  expect(forged.status()).toBe(404);
  step('a picture shows inline; a 30 MB file arrives byte for byte');
  const shared = a.getByRole('complementary', { name: 'Shared files, links and people' });
  await expect(shared.getByRole('tab', { name: 'Files (2)' })).toBeVisible();
  await a.getByRole('textbox', { name: 'Message' }).fill('see https://example.com/page today');
  await a.getByRole('textbox', { name: 'Message' }).press('Enter');
  await expect(b.locator('.df-chat-link')).toContainText('example.com');
  await expect(shared.getByRole('tab', { name: 'Links (1)' })).toBeVisible();
  step('files and links are gathered in the shared panel; a link shows as a card');

  const hello = b.locator('.df-chat-msg', { hasText: 'Hello Bob' });
  await hello.getByRole('button', { name: 'Add a reaction' }).click();
  await hello.getByRole('button', { name: 'React with 👍' }).click();
  await expect(
    a.locator('.df-chat-msg', { hasText: 'Hello Bob' }).getByRole('button', { name: '👍 1' }),
  ).toBeVisible();
  step('a reaction reaches the other side');

  await a.getByRole('button', { name: 'Voice call', exact: true }).click();
  const ring = bob.page.getByRole('dialog', { name: 'Incoming call' });
  await expect(ring).toBeVisible();
  await ring.getByRole('button', { name: 'Answer', exact: true }).click();
  await expect.poll(() => hearing(alice), { timeout: 20_000 }).toBeGreaterThan(0);
  await expect.poll(() => hearing(bob), { timeout: 20_000 }).toBeGreaterThan(0);
  await inCall(alice).getByRole('button', { name: 'Leave call' }).click();
  await expect(inCall(bob)).toBeHidden({ timeout: 15_000 });
  await expect(a.locator('.df-chat-messages').getByText(/^Voice call, 0:/)).toBeVisible();
  step('voice call: rings, answers, sound both ways, hang up ends it for both');

  await a.getByRole('button', { name: 'Video call', exact: true }).click();
  await bob.page
    .getByRole('dialog', { name: 'Incoming video call' })
    .getByRole('button', { name: 'Answer with video' })
    .click();
  await expect.poll(() => playing(alice), { timeout: 20_000 }).toBe(2);
  await expect.poll(() => playing(bob), { timeout: 20_000 }).toBe(2);
  await expect.poll(() => showing(alice)).toBe(2);
  await expect.poll(() => showing(bob)).toBe(2);
  step('video call: both pictures are on screen on both sides');
  await a.getByRole('textbox', { name: 'Message' }).fill('typing during the call');
  await a.getByRole('textbox', { name: 'Message' }).press('Enter');
  await inCall(alice).getByRole('button', { name: 'Minimize call' }).click();
  await expect(inCall(alice).locator('video')).toHaveCount(0);
  await inCall(alice).getByRole('button', { name: 'Expand call' }).click();
  await expect.poll(() => showing(alice)).toBe(2);
  await a.getByRole('button', { name: 'Minimize', exact: true }).click();
  await alice.page.locator('.df-chat-pill__open').click();
  await expect.poll(() => showing(alice), { timeout: 20_000 }).toBe(2);
  step('the chat stays usable during a call; the call and the window fold away and come back');

  const c = await openChat(carol);
  await inCall(alice).getByRole('button', { name: 'Ring someone' }).click();
  await inCall(alice).getByRole('button', { name: 'Ring carol' }).click();
  await carol.page
    .getByRole('dialog', { name: 'Incoming video call' })
    .getByRole('button', { name: 'Answer with video' })
    .click();
  for (const who of [alice, bob, carol]) {
    await expect.poll(() => playing(who), { timeout: 30_000 }).toBe(3);
  }
  for (const who of [alice, bob, carol]) await expect.poll(() => showing(who)).toBe(3);
  step('a third person is rung into a running call: three-way video');
  for (const who of [carol, bob]) {
    await inCall(who).getByRole('button', { name: 'Leave call' }).click();
  }
  await expect(inCall(alice)).toBeHidden({ timeout: 20_000 });

  await a.getByRole('button', { name: 'New meeting or group' }).click();
  const sheet = alice.page.getByRole('dialog', { name: 'Conference and invite' });
  await sheet.getByLabel('Title').fill('Everyone');
  await alice.page.screenshot({ path: join(ROOT, 'test-results', 'chat-sheet.png') });
  await sheet.locator('label', { hasText: 'bob' }).click();
  await sheet.locator('label', { hasText: 'carol' }).click();
  await sheet.getByRole('button', { name: 'Create group' }).click();
  await expect(a.getByRole('heading', { name: 'Everyone' })).toBeVisible();
  await a.getByRole('textbox', { name: 'Message' }).fill('Hello all');
  await a.getByRole('textbox', { name: 'Message' }).press('Enter');
  for (const [who, window] of [
    [bob, b],
    [carol, c],
  ]) {
    await openChat(who);
    // On a phone the list is one step back from the open chat.
    const back = window.getByRole('button', { name: 'Back to conversations' });
    if (await back.isVisible()) await back.click();
    await window.getByRole('button', { name: /^Everyone/ }).click();
    await expect(window.locator('.df-chat-messages').getByText('Hello all')).toBeVisible();
  }
  await a.getByRole('button', { name: 'Video call', exact: true }).click();
  for (const who of [bob, carol]) {
    await who.page
      .getByRole('dialog', { name: 'Incoming video call' })
      .getByRole('button', { name: 'Answer with video' })
      .click();
  }
  for (const who of [alice, bob, carol]) {
    await expect.poll(() => playing(who), { timeout: 30_000 }).toBe(3);
  }
  for (const who of [alice, bob, carol]) await expect.poll(() => showing(who)).toBe(3);
  step('group chat and a video conference of three');
  await accessible(alice, 'during a conference');
  await accessible(carol, 'on a phone');
  await alice.page.screenshot({ path: join(ROOT, 'test-results', 'chat-conference.png') });
  await carol.page.screenshot({ path: join(ROOT, 'test-results', 'chat-conference-phone.png') });
  for (const who of [bob, carol, alice]) {
    const view = inCall(who);
    if (await view.isVisible()) await view.getByRole('button', { name: 'Leave call' }).click();
  }
  await expect(a.getByRole('button', { name: 'Video call', exact: true })).toBeVisible({
    timeout: 20_000,
  });

  await a.getByRole('button', { name: 'Conf / Invite' }).click();
  await sheet.getByRole('button', { name: 'Launch and post invite' }).click();
  await expect(inCall(alice)).toBeVisible();
  for (const who of [carol, bob]) {
    await who.page
      .getByRole('dialog', { name: 'Incoming video call' })
      .getByRole('button', { name: 'Decline' })
      .click();
  }
  const card = b.locator('.df-chat-invite');
  await expect(card).toContainText('Live now');
  await card.getByRole('button', { name: 'Join audio only' }).click();
  await expect.poll(() => hearing(bob), { timeout: 20_000 }).toBeGreaterThan(0);
  step('an invite card is posted, shows the meeting as live, and is joined from');
  await inCall(bob).getByRole('button', { name: 'Leave call' }).click();
  await inCall(alice).getByRole('button', { name: 'Leave call' }).click();
  await expect(card).not.toContainText('Live now', { timeout: 60_000 });

  await a.getByRole('button', { name: /^bob/ }).first().click();
  await a.getByRole('button', { name: 'Voice call', exact: true }).click();
  await bob.page
    .getByRole('dialog', { name: 'Incoming call' })
    .getByRole('button', { name: 'Decline' })
    .click();
  await expect(inCall(alice)).toBeHidden();
  await expect(a.locator('.df-chat-messages').getByText('Voice call declined')).toBeVisible();
  step('a declined call ends for the caller and is written down');
  await accessible(alice, 'a chat with files and links');
  await a.getByRole('button', { name: 'Conf / Invite' }).click();
  await accessible(alice, 'the invite sheet');
  await sheet.getByRole('button', { name: 'Close dialog' }).click();
  step('no serious accessibility findings');

  await alice.page.screenshot({ path: join(ROOT, 'test-results', 'chat-window.png') });
  await carol.page.screenshot({ path: join(ROOT, 'test-results', 'chat-phone.png') });
  await carol.context.close();
  await expect(a.getByRole('button', { name: 'Message carol, offline' })).toBeVisible({
    timeout: 15_000,
  });
  step('closing the browser shows the person as offline');

  await bob.page.reload();
  const again = await openChat(bob);
  await again
    .getByRole('button', { name: /^alice/ })
    .first()
    .click();
  await expect(again.locator('.df-chat-messages').getByText('Hello Bob')).toBeVisible();
  step('after a reload the history is there');

  expect(problems).toEqual([]);
  console.log('\nThe messenger works end to end.');
}

let code = 0;
let diagnose = async () => {};
try {
  await main();
} catch (error) {
  await diagnose().catch(() => {});
  console.error(error.message);
  code = 1;
} finally {
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch {}
  }
  rmSync(work, { recursive: true, force: true });
  process.exit(code);
}
