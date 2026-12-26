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
import { encryptedScenario } from './chat-encrypted-scenario.mjs';
import { matrixStack, publicProxy } from './matrix-stack.mjs';

const ROOT = resolve(import.meta.dirname, '..');
/** `--matrix`: the same scenario with words and reactions over Matrix. */
const NATIVE = process.argv.includes('--native');
const NATIVE_RELAY = process.argv.includes('--native-relay');
const ENCRYPTED = NATIVE || process.argv.includes('--encrypted');
const MATRIX = ENCRYPTED || process.argv.includes('--matrix');
const relayDist = (path) => import(join(ROOT, 'services/relay/dist', path));
const PORT = {
  pg: 25432,
  relay: 28787,
  web: 24173,
  lk: 27880,
  lkTcp: 27881,
  lkUdp: 27882,
  synapse: 28019,
  proxy: 28020,
};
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

/** `env` values go by name, so that no secret shows in the list of processes. */
function container(name, args, env = {}) {
  const named = Object.keys(env).flatMap((k) => ['-e', k]);
  execFileSync('docker', ['run', '-d', '--name', name, ...named, ...args], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  cleanups.push(() => docker('rm', '-f', '-v', name));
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

  // The browser reaches the homeserver through the same path rules as in production.
  const proxy = MATRIX
    ? publicProxy({ root: ROOT, target: `http://127.0.0.1:${PORT.synapse}`, port: PORT.proxy })
    : null;
  await proxy?.listen();
  if (proxy) cleanups.push(() => proxy.close());
  const matrixServer = MATRIX
    ? matrixStack({
        root: ROOT,
        run,
        synapsePort: PORT.synapse,
        publicUrl: proxy.url,
        container,
        docker: (args) => docker(...args),
        until,
      })
    : null;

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
    // Synapse's container reaches the relay through the Docker gateway, not through loopback.
    DAYFLOW_RELAY_BIND: MATRIX ? '0.0.0.0' : '127.0.0.1',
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
    ...(matrixServer && { ...matrixServer.relay, DAYFLOW_CHAT_TRANSPORT: 'matrix' }),
    ...(ENCRYPTED && { DAYFLOW_CHAT_ENCRYPTION: '1' }),
  });
  const { buildServer } = await relayDist('server.js');
  const { createPostgresRepository } = await relayDist('db/repository.js');
  const { createPostgresAdminRepository } = await relayDist('db/admin-repository.js');
  const { createChatStore } = await relayDist('chat/store.js');
  const { createMemoryMailer } = await relayDist('mail/mailer.js');
  const mailer = createMemoryMailer();
  const relayParts = async (config, isMatrixOn) => ({
    config,
    checkDb: async () => true,
    checkRedis: async () => true,
    repo: createPostgresRepository(pool),
    adminRepo: createPostgresAdminRepository(pool),
    chatStore: createChatStore(pool, { isMatrixOn }),
    mailer,
    ...(await matrixServer?.stores({ relayDist, pool, safety: config.messenger.safety })),
  });
  const listen = async (config, isMatrixOn) => {
    const server = await buildServer(await relayParts(config, isMatrixOn));
    await server.listen({ host: MATRIX ? '0.0.0.0' : '127.0.0.1', port: PORT.relay });
    return server;
  };
  let app = await listen(config, MATRIX);
  cleanups.push(() => app.close());
  /** Restarts the relay with Matrix switched off, as a way back would. */
  const turnMatrixOff = async () => {
    app.server.closeAllConnections();
    await app.close();
    app = await listen({ ...config, chat: { ...config.chat, transport: 'relay' } }, false);
  };
  const synapse = await matrixServer?.start(PORT.relay);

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
    if (synapse) console.log(docker('logs', '--tail', '40', synapse));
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
          .replace(/^Error decrypting event .*DecryptionError/, 'DecryptionError')
          .slice(0, 250),
      ),
    );
    page.on(
      'request',
      (r) => r.url().includes('/call') && trace.push(`${r.method()} ${r.url().split('/v1/')[1]}`),
    );
    page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
    let isSynced = !MATRIX;
    page.on('response', (r) => {
      if (r.url().includes('/_matrix/client/v3/sync') && r.ok()) isSynced = true;
      if (r.url().includes('/_matrix/') && !r.ok()) {
        trace.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
      }
    });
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
    await until(`Matrix for ${name}`, () => isSynced);
    return { name, page, context };
  }
  /** Signed in again elsewhere, and approved: here by the database, in life from the first one. */
  async function newBrowser(name) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => problems.push(`${name}, new browser: ${e.message}`));
    const trace = [];
    users.push({ name: `${name}-new`, page, trace });
    page.on('console', (m) => trace.push(m.text().slice(0, 250)));
    const email = `${name}@example.test`;
    const sent = mailer.sent.length;
    await page.goto(`${web}/login`);
    await page.locator('#df-auth-email').fill(email);
    await page.locator('#df-auth-email').press('Enter');
    let code;
    await until(`another code for ${name}`, () => {
      code = mailer.sent.slice(sent).findLast((m) => m.to === email && m.code)?.code;
      return code;
    });
    await page.locator('#df-auth-otp-code').fill(code);
    await page
      .locator('#df-auth-otp-code')
      .press('Enter')
      .catch(() => {});
    const check = page.getByRole('button', { name: 'Check approval status' });
    await expect(check).toBeVisible();
    await owner.query("UPDATE devices SET approval_status = 'approved'");
    await check.click();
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
  if (NATIVE || NATIVE_RELAY) {
    // Prebuild with cargo test --no-run in apps/messenger-native before starting the stack.
    const a = await openChat(alice);
    const third = await user('casey');
    const fourth = await user('robin');
    const c = await openChat(third);
    const r = await openChat(fourth);
    const taylor = await user('taylor');
    const path = join(work, 'desktop-approval');
    const t = await openChat(taylor);
    if (NATIVE) {
      await t.getByRole('button', { name: 'Recovery key', exact: true }).click({ timeout: 30000 });
      const sheet = taylor.page.getByRole('dialog', { name: 'Recovery key' });
      await sheet.getByRole('button', { name: 'Make a recovery key' }).click({ timeout: 25000 });
      writeFileSync(`${path}.recovery`, await sheet.locator('code').innerText(), { mode: 0o600 });
      await sheet.getByRole('button', { name: 'I saved it' }).click();
      await t
        .getByRole('button', { name: /^Message alice,/ })
        .first()
        .click();
      const before = t.getByRole('textbox', { name: 'Message' });
      await before.fill('Before desktop login');
      await before.press('Enter');
      await expect(t.locator('.df-chat-messages')).toContainText('Before desktop login');
      await expect(t.getByText('Encrypted', { exact: false }).first()).toBeVisible({
        timeout: 30000,
      });
      step('encrypted history created before the desktop signed in');
    }
    if (NATIVE_RELAY) {
      await t
        .getByRole('button', { name: /^Message alice,/ })
        .first()
        .click();
    }
    await t.getByLabel('Files to send').setInputFiles({
      name: 'web-image.png',
      mimeType: 'image/png',
      buffer: readFileSync(join(ROOT, 'apps/messenger-native/assets/linux/32.png')),
    });
    await t.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(
      t.locator('.df-chat-messages').locator('img[alt="web-image.png"]').first(),
    ).toBeVisible({ timeout: 30000 });
    step('same user sent an image from the web before signing in on desktop');
    const virtual = process.argv.includes('--virtual-screen');
    const args = [
      'test',
      '--locked',
      NATIVE ? 'encrypted_desktop' : 'relay_desktop',
      '--',
      '--ignored',
      '--nocapture',
    ];
    // Give only the test process a new, isolated X server. No desktop from the host is captured.
    const native = spawn(
      virtual ? 'xvfb-run' : 'cargo',
      virtual
        ? [
            '-a',
            '-s',
            '-screen 0 960x600x24 -nolisten tcp',
            'bash',
            '-ec',
            'unset WAYLAND_DISPLAY; export XDG_SESSION_TYPE=x11 DAYFLOW_TEST_SCREEN=xvfb; xsetroot -solid green; exec cargo "$@"',
            '--',
            ...args,
          ]
        : args,
      {
        cwd: join(ROOT, 'apps/messenger-native'),
        env: {
          ...process.env,
          DAYFLOW_TEST_URL_FILE: path,
          DAYFLOW_TEST_KEYRING: undefined,
          CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUNNER: process.argv.includes('--private-keyring')
            ? './test-keyring-runner.sh'
            : undefined,
          DAYFLOW_TEST_SCREEN: undefined,
          DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent',
          XDG_DATA_HOME: join(work, 'data'),
        },
        stdio: 'inherit',
      },
    );
    cleanups.push(() => native.kill());
    await until('desktop sign-in request', () => readFileSync(path, 'utf8'));
    const approval = await taylor.context.newPage();
    await approval.goto(readFileSync(path, 'utf8'));
    await approval.getByRole('button', { name: 'Continue to Messenger' }).click();
    await expect(approval.locator('body')).toContainText('Return to DayFlow Messenger');
    step('approved browser returned control to the desktop');
    if (NATIVE_RELAY) {
      await a
        .getByRole('button', { name: /^taylor/ })
        .first()
        .click({ timeout: 30000 });
      await expect(a.locator('.df-chat-messages')).toContainText('Relay test from native', {
        timeout: 30000,
      });
      const composer = a.getByRole('textbox', { name: 'Message' });
      await composer.fill('Relay response');
      await composer.press('Enter');
      await until('ready to ring', () => readFileSync(`${path}.ring`, 'utf8'));
      await a.getByRole('button', { name: 'Voice call', exact: true }).click();
      await expect(a.locator('.df-chat-messages').getByText('Voice call declined')).toBeVisible({
        timeout: 20000,
      });
      await expect(inCall(alice)).toBeHidden();
      await a.getByRole('button', { name: 'Video call', exact: true }).click();
      await expect.poll(() => playing(alice), { timeout: 20000 }).toBe(2);
      await expect.poll(() => hearing(alice), { timeout: 20000 }).toBeGreaterThan(0);
      writeFileSync(`${path}.answered`, 'received');
      await third.page
        .getByRole('dialog', { name: 'Incoming video call' })
        .getByRole('button', { name: 'Answer with video' })
        .click({ timeout: 20000 });
      await expect.poll(() => playing(third), { timeout: 20000 }).toBe(3);
      await expect.poll(() => playing(alice), { timeout: 20000 }).toBe(3);
      await inCall(third).getByRole('button', { name: 'Leave call' }).click();
      writeFileSync(`${path}.conference`, 'received');
      step('native directory invitation and three simultaneous video feeds');
      await expect(inCall(alice)).toBeHidden({ timeout: 20000 });
      step('native incoming voice decline and video answer, two-way media and hang-up');
      await until('desktop pagination', () => native.exitCode !== null);
      expect(native.exitCode).toBe(0);
      step('relay-only send and receive, paging, file transfer and reaction toggles');
      return;
    }
    const ask = taylor.page.getByRole('dialog', { name: 'Approve a browser' });
    await ask.getByRole('button', { name: 'Continue' }).click({ timeout: 35000 });
    await expect(ask.getByRole('listitem')).toHaveCount(7, { timeout: 25000 });
    await until('native comparison', () => readFileSync(`${path}.compare`, 'utf8'));
    const words = await ask.locator('li span:last-child').allInnerTexts();
    expect(words.join('  ·  ').toLowerCase()).toBe(
      readFileSync(`${path}.compare`, 'utf8').toLowerCase(),
    );
    await ask.getByRole('button', { name: 'They match' }).click();
    writeFileSync(`${path}.confirm`, 'match');
    step('same seven verification symbols on web and desktop');
    await a
      .getByRole('button', { name: /^taylor/ })
      .first()
      .click({ timeout: 45000 });
    await expect(a.locator('.df-chat-messages')).toContainText('Hello from Linux', {
      timeout: 35000,
    });
    const composer = a.getByRole('textbox', { name: 'Message' });
    await composer.fill('See you at six');
    await composer.press('Enter');
    const timeline = a.locator('.df-chat-messages');
    const original = timeline.locator('.df-chat-msg', { hasText: 'Hello from Linux' });
    await original.getByRole('button', { name: 'Add a reaction' }).click();
    await original.getByRole('button', { name: 'React with ❤️' }).click();
    await expect(timeline.getByRole('button', { name: '👍 1' })).toBeVisible({ timeout: 20000 });
    const download = alice.page.waitForEvent('download');
    await timeline.getByRole('button', { name: /^Download native\.txt/ }).click();
    expect(readFileSync(await (await download).path(), 'utf8')).toBe('from the desktop');
    await a.getByLabel('Files to send').setInputFiles({
      name: 'reply.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('from the browser'),
    });
    await a.getByRole('button', { name: 'Send' }).click();
    step('native reactions and encrypted attachment interop');
    await alice.page.bringToFront();
    await alice.page
      .getByRole('dialog', { name: 'Incoming video call' })
      .getByRole('button', { name: 'Answer with video' })
      .click({ timeout: 30000 });
    await expect
      .poll(() => playing(alice), { message: 'two moving video streams', timeout: 20000 })
      .toBe(2);
    await expect.poll(() => hearing(alice), { timeout: 20000 }).toBeGreaterThan(0);
    await expect
      .poll(() => showing(alice), { message: 'two visible green test patterns', timeout: 20000 })
      .toBe(2);
    step('native LiveKit audio and video received by browser');
    writeFileSync(`${path}.received`, 'received');
    if (virtual) {
      const share = alice.page.locator('.df-chat-tile.is-screen video');
      await expect(share).toBeVisible({ timeout: 30000 });
      await expect
        .poll(() => share.evaluate((v) => v.videoWidth > 0 && v.currentTime > 0.4 && !v.paused), {
          timeout: 20000,
        })
        .toBe(true);
      writeFileSync(`${path}.screen`, 'received');
      step('native Xvfb screen share played in browser');
    }
    await c
      .getByRole('button', { name: /Trail team/ })
      .first()
      .click({ timeout: 40000 });
    await expect(c.locator('.df-chat-messages')).toContainText('Group hello', { timeout: 30000 });
    await r
      .getByRole('button', { name: /Trail team/ })
      .first()
      .click({ timeout: 40000 });
    await expect(r.locator('.df-chat-messages')).toContainText('Everyone is here', {
      timeout: 30000,
    });
    step('direct chat converted to a separate group and new member added');
    await until('native encrypted reply', () => native.exitCode !== null);
    expect(native.exitCode).toBe(0);
    step('encrypted messages from desktop to web and back');
    const other = await newBrowser('taylor');
    const another = await openChat(other);
    await another
      .getByRole('button', { name: /^alice/ })
      .first()
      .click({ timeout: 30000 });
    await another.getByRole('button', { name: 'Read earlier messages' }).click({ timeout: 30000 });
    const unlock = other.page.getByRole('dialog', { name: 'Recovery key' });
    await unlock.getByLabel('Recovery key').fill(readFileSync(`${path}.recovery`, 'utf8'));
    await unlock.getByRole('button', { name: 'Open messages' }).click();
    await expect(unlock).toContainText('You have a recovery key', { timeout: 30000 });
    await unlock.getByRole('button', { name: 'Close', exact: true }).last().click();
    await another
      .getByRole('button', { name: 'Earlier messages', exact: true })
      .click({ timeout: 30000 });
    await expect(another.locator('.df-chat-messages')).toContainText('Hello from Linux', {
      timeout: 30000,
    });
    step('desktop replacement key restored earlier history in a new browser');
    return;
  }
  const bob = await user('bob');
  const carol = await user('carol', { width: 390, height: 780 });
  step('three new accounts signed in');
  if (ENCRYPTED) {
    const scene = {
      users: [alice, bob, carol],
      openChat,
      newBrowser,
      files: join(work, 'files'),
      web,
      docker,
      run,
      owner,
      step,
      problems,
    };
    await encryptedScenario(scene);
    expect(problems).toEqual([]);
    return;
  }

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

  const box = a.getByRole('textbox', { name: 'Message' });
  const say = async (text) => {
    await box.fill(text);
    await box.press('Enter');
    await expect(a.locator('.df-chat-messages').getByText(text, { exact: true })).toBeVisible();
  };
  const list = (window) => window.locator('.df-chat-messages');
  const withChat = async (who, name) => {
    const window = await openChat(who);
    const back = window.getByRole('button', { name: 'Back to conversations' });
    if (await back.isVisible()) await back.click();
    await window.getByRole('button', { name }).first().click();
    return window;
  };

  await withChat(alice, /^bob/);
  const mine = list(a).locator('.df-chat-msg', { hasText: 'Hello Bob' });
  await expect(mine.getByRole('button', { name: '👍 1' })).toBeVisible();
  await list(again)
    .locator('.df-chat-msg', { hasText: 'Hello Bob' })
    .getByRole('button', { name: '👍 1' })
    .click();
  await expect(mine.getByRole('button', { name: '👍 1' })).toBeHidden();
  step('a reaction is taken back, and goes on the other side too');

  await box.fill('no card for https://example.com/quiet please');
  await a.getByRole('button', { name: 'Remove link preview' }).click();
  await box.press('Enter');
  const quiet = list(again).locator('.df-chat-msg', { hasText: 'no card for' });
  await expect(quiet).toBeVisible();
  await expect(quiet.locator('.df-chat-link')).toHaveCount(0);
  step('a link sent without its preview stays without one');

  for (let i = 1; i <= 55; i++) await say(`filler ${i}`);
  await bob.page.reload();
  const fresh = await withChat(bob, /^alice/);
  await expect(list(fresh).getByText('filler 55', { exact: true })).toBeVisible();
  await expect(list(fresh).getByText('Hello Bob')).toBeHidden();
  await fresh.getByRole('button', { name: 'Earlier messages' }).click();
  await expect(list(fresh).getByText('Hello Bob')).toBeVisible();
  await expect(list(fresh).getByText('filler 1', { exact: true })).toBeVisible();
  step('earlier messages load, in one history with the files and call notes');

  const dave = await user('dave');
  await expect(a.getByRole('button', { name: /^Message dave/ })).toBeVisible();
  await dave.page.goto('about:blank');
  await a.getByRole('button', { name: /^Message dave/ }).click();
  await expect(a.getByRole('heading', { name: 'dave' })).toBeVisible();
  await say('While you were away');
  await dave.page.goto(web);
  await expect(dave.page.locator('.df-ws-messenger-badge')).toHaveText('1', { timeout: 20_000 });
  const d = await withChat(dave, /^alice/);
  await expect(list(d).getByText('While you were away')).toBeVisible();
  step('a new chat with someone who was away is waiting, and counted as unread');

  const tab = await bob.context.newPage();
  tab.on('pageerror', (e) => problems.push(`bob, second tab: ${e.message}`));
  await tab.goto(web);
  const second = await withChat({ page: tab }, /^alice/);
  await withChat(alice, /^bob/);
  await expect(list(second).getByText('filler 55', { exact: true })).toBeVisible();
  await say('to both tabs');
  await expect(list(second).getByText('to both tabs')).toBeVisible();
  await expect(list(fresh).getByText('to both tabs')).toBeVisible();
  await tab.close();
  step('two tabs of one person both receive');

  await withChat(alice, /^Everyone/);
  await a.getByRole('button', { name: 'Conf / Invite' }).click();
  await sheet.locator('label', { hasText: 'dave' }).click();
  await sheet.getByRole('button', { name: 'Post invite card' }).click();
  await expect(sheet).toBeHidden();
  await say('welcome dave');
  const group = await withChat(dave, /^Everyone/);
  await expect(list(group).getByText('welcome dave')).toBeVisible();
  await expect(list(group).getByText('Hello all')).toBeVisible();
  step('someone added to a group reads it, what was said before included');

  /** The Matrix room of the group. */
  let everyone;
  if (MATRIX) {
    const onRelay = await owner.query(
      "SELECT count(*)::int AS n FROM chat_messages WHERE kind = 'text'",
    );
    expect(onRelay.rows[0].n, 'words that went over the relay').toBe(0);
    const rooms = await owner.query(
      'SELECT count(*)::int AS n FROM chat_rooms WHERE matrix_room_id IS NOT NULL',
    );
    expect(rooms.rows[0].n).toBe(3);
    step('every message went over Matrix');

    everyone = (
      await owner.query("SELECT matrix_room_id AS id FROM chat_rooms WHERE title = 'Everyone'")
    ).rows[0].id;
    // With a real member's own Matrix token, around the app.
    const chats = await owner.query(
      `SELECT r.matrix_room_id AS id FROM chat_rooms r JOIN chat_members m ON m.room_id = r.id
         JOIN chat_people() p ON p.id = m.account_id
        WHERE NOT r.is_group GROUP BY r.id HAVING array_agg(p.name ORDER BY p.name) = $1`,
      [['alice', 'bob']],
    );
    const outsider = await dave.page.evaluate(
      () =>
        JSON.parse(
          localStorage[Object.keys(localStorage).find((k) => k.startsWith('df.chat.matrix.'))],
        ).userId,
    );
    const status = await alice.page.evaluate(
      async ([room, userId]) => {
        const key = Object.keys(localStorage).find((k) => k.startsWith('df.chat.matrix.'));
        const { homeserverUrl, accessToken } = JSON.parse(localStorage[key]);
        const res = await fetch(
          `${homeserverUrl}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/invite`,
          {
            method: 'POST',
            headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
            body: JSON.stringify({ user_id: userId }),
          },
        );
        return res.status;
      },
      [chats.rows[0].id, outsider],
    );
    expect(status, 'inviting an outsider into a chat').toBe(403);
    step('a member cannot let an outsider into a chat by going around the app');

    const banner = 'Some messages may not be arriving';
    await dave.page.route(`${proxy.url}/**`, (route) => route.abort());
    await dave.page.reload();
    const cut = await withChat(dave, /^Everyone/);
    await expect(cut.getByText(banner)).toBeVisible();
    await cut.locator('textarea').fill('sent without Matrix');
    await cut.locator('textarea').press('Enter');
    await expect(list(cut).getByText('sent without Matrix', { exact: true })).toBeVisible();
    await dave.page.unroute(`${proxy.url}/**`);
    step('with the homeserver out of reach, the person is told and can still send');

    await owner.query(
      "UPDATE chat_rooms SET matrix_room_id = '!gone:localhost' WHERE title = 'Everyone'",
    );
    await dave.page.reload();
    const broken = await withChat(dave, /^Everyone/);
    await broken.locator('textarea').fill('sent past a broken room');
    await broken.locator('textarea').press('Enter');
    await expect(list(broken).getByText('sent past a broken room', { exact: true })).toBeVisible();
    const viaRelay = await owner.query(
      "SELECT count(*)::int AS n FROM chat_messages WHERE body = 'sent past a broken room'",
    );
    expect(viaRelay.rows[0].n).toBe(1);
    await owner.query("UPDATE chat_rooms SET matrix_room_id = $1 WHERE title = 'Everyone'", [
      everyone,
    ]);
    step('a chat whose Matrix room is broken still sends');
  }
  // As after a switch-over: what was written on the relay before stays, among the new.
  await owner.query(
    `INSERT INTO chat_messages (room_id, sender_id, kind, body)
     SELECT r.id, p.id, 'text', 'written on the relay'
       FROM chat_rooms r, chat_people() p WHERE r.title = 'Everyone' AND p.name = 'alice'`,
  );
  await dave.page.reload();
  const kept = await withChat(dave, /^Everyone/);
  const older = list(kept).locator('.df-chat-msg', { hasText: 'written on the relay' });
  await older.getByRole('button', { name: 'Add a reaction' }).click();
  await older.getByRole('button', { name: 'React with 🎉' }).click();
  await expect(older.getByRole('button', { name: '🎉 1' })).toBeVisible();
  step('history kept on the relay shows among the rest and takes reactions');

  if (MATRIX) {
    // As deploy/synapse/README.md says to do it.
    const copy = () =>
      JSON.parse(
        execFileSync('node', [join(ROOT, 'services/relay/dist/chat/copy-back.js')], {
          env: {
            ...process.env,
            DATABASE_URL: `postgres://dayflow_app:${appPass}@127.0.0.1:${PORT.pg}/dayflow`,
          },
          input: execFileSync(
            'docker',
            ['exec', '-i', `${run}-synapse-pg`, 'psql', '-U', 'synapse', '-d', 'synapse', '-At'],
            { input: readFileSync(join(ROOT, 'deploy/synapse/copy-back.sql')), encoding: 'utf8' },
          ),
          encoding: 'utf8',
        }),
      );
    const onMatrix = list(await withChat(dave, /^Everyone/)).locator('.df-chat-msg', {
      hasText: 'welcome dave',
    });
    await onMatrix.getByRole('button', { name: 'Add a reaction' }).click();
    await onMatrix.getByRole('button', { name: 'React with 🎉' }).click();
    await expect(onMatrix.getByRole('button', { name: '🎉 1' })).toBeVisible();
    // A character Postgres cannot hold, as anyone could send it around the app.
    const odd = await alice.page.evaluate(async (room) => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('df.chat.matrix.'));
      const { homeserverUrl, accessToken } = JSON.parse(localStorage[key]);
      const res = await fetch(
        `${homeserverUrl}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.room.message/odd`,
        {
          method: 'PUT',
          headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ msgtype: 'm.text', body: 'odd\u0000one' }),
        },
      );
      return res.status;
    }, everyone);
    expect(odd).toBe(200);
    const first = copy();
    expect(first.messages).toBeGreaterThan(55);
    expect(first.reactions).toBeGreaterThan(0);
    expect(first.skipped).toBe(0);
    expect(copy(), 'a second run').toMatchObject({ messages: 0, reactions: 0 });
    await dave.page.reload();
    const still = await withChat(dave, /^Everyone/);
    await expect(list(still).getByText('welcome dave')).toHaveCount(1);
    step('what was copied back does not show twice while Matrix is on');

    await turnMatrixOff();
    const late = await alice.page.evaluate(async (room) => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('df.chat.matrix.'));
      const { homeserverUrl, accessToken } = JSON.parse(localStorage[key]);
      const res = await fetch(
        `${homeserverUrl}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.room.message/late`,
        {
          method: 'PUT',
          headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ msgtype: 'm.text', body: 'late' }),
        },
      );
      return res.status;
    }, everyone);
    expect(late, 'a tab left open writing to Matrix').toBe(403);
    await dave.page.reload();
    const back = await withChat(dave, /^Everyone/);
    for (const text of ['Hello all', 'welcome dave', 'oddone', 'written on the relay']) {
      await expect(list(back).getByText(text, { exact: true })).toHaveCount(1);
    }
    const shown = await list(back).innerText();
    expect(shown.indexOf('Hello all')).toBeLessThan(shown.indexOf('Video call'));
    expect(shown.indexOf('welcome dave')).toBeLessThan(shown.indexOf('written on the relay'));
    await expect(back.locator('.df-chat-unread')).toHaveCount(0);
    await expect(
      list(back)
        .locator('.df-chat-msg', { hasText: 'welcome dave' })
        .getByRole('button', { name: '🎉 1' }),
    ).toBeVisible();
    step('with Matrix off again, everything written over it is still there, in order');

    expect(
      [...proxy.refused].filter((path) => !/\/(voip\/turnServer|rtc\/transports)$/.test(path)),
      'paths that the production proxy would refuse',
    ).toEqual([]);
    step('the production proxy lets through all that the messenger needs');
  }

  expect(problems).toEqual([]);
  console.log(`\nThe messenger works end to end over ${MATRIX ? 'Matrix' : 'the relay'}.`);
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
