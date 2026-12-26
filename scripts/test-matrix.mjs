#!/usr/bin/env node
/**
 * The Matrix server side of chat, live: a throwaway Synapse with the policy module, and a relay on a
 * throwaway Postgres, with the open directory and plaintext mode on. Three people who have set
 * nothing up do what the messenger needs. Needs Docker and a built relay (`pnpm build`).
 *
 * It uses its own containers, network and ports, and never the `dayflow` Compose project.
 */
import { execFileSync } from 'node:child_process';
import { createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const relayDist = (path) => import(join(ROOT, 'services/relay/dist', path));
const PORT = { pg: 25433, relay: 28790, synapse: 28018 };
const SYNAPSE =
  'matrixdotorg/synapse:v1.167.1@sha256:7349ce7195d8154b9aa1ba683cbae695d94b8eae172819bd3b372b94f2eb0550';
const run = `dayflow-matrix-e2e-${process.pid}`;
const cleanups = [];
const docker = (args, options) => execFileSync('docker', args, { encoding: 'utf8', ...options });
const step = (text) => console.log(`ok - ${text}`);
const secret = () => randomBytes(32).toString('base64url');
const HS = `http://127.0.0.1:${PORT.synapse}`;
const RELAY = `http://127.0.0.1:${PORT.relay}`;

function expect(actual, expected, what) {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}

/** `env` values go by name, so that no secret shows in the list of processes. */
function container(name, args, env = {}) {
  docker(['run', '-d', '--name', name, ...Object.keys(env).flatMap((k) => ['-e', k]), ...args], {
    env: { ...process.env, ...env },
  });
  cleanups.push(() => docker(['rm', '-f', '-v', name]));
}

async function until(what, check) {
  for (let i = 0; i < 180; i++) {
    try {
      if (await check()) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function call(base, method, path, { token, body, type, raw } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': type ?? 'application/json' }),
    },
    ...(body === undefined ? {} : { body: type ? body : JSON.stringify(body) }),
  });
  if (raw) return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) };
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {} };
}

async function ok(base, method, path, options) {
  const res = await call(base, method, path, options);
  if (res.status < 200 || res.status > 299) {
    throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

async function main() {
  const [ownerPass, appPass, synapsePass] = [secret(), secret(), secret()];
  container(
    `${run}-pg`,
    [
      '-p',
      `127.0.0.1:${PORT.pg}:5432`,
      '--tmpfs',
      '/var/lib/postgresql/data',
      '-e',
      'POSTGRES_USER=dayflow',
      '-e',
      'POSTGRES_DB=dayflow',
      'postgres:17-alpine',
    ],
    { POSTGRES_PASSWORD: ownerPass, POSTGRES_APP_PASSWORD: appPass },
  );
  container(
    `${run}-synapse-pg`,
    [
      '--tmpfs',
      '/var/lib/postgresql/data',
      '-e',
      'POSTGRES_USER=synapse',
      '-e',
      'POSTGRES_DB=synapse',
      '-e',
      'POSTGRES_INITDB_ARGS=--encoding=UTF8 --locale=C',
      'postgres:17-alpine',
    ],
    { POSTGRES_PASSWORD: synapsePass },
  );

  const { createDbPool } = await relayDist('db/pool.js');
  const { runMigrations } = await relayDist('db/migrate.js');
  const owner = createDbPool(`postgres://dayflow:${ownerPass}@127.0.0.1:${PORT.pg}/dayflow`);
  const pool = createDbPool(`postgres://dayflow_app:${appPass}@127.0.0.1:${PORT.pg}/dayflow`);
  cleanups.push(async () => Promise.all([owner.end(), pool.end()]));
  await until('Postgres', async () => (await owner.query('SELECT 1')).rowCount === 1);
  docker(['exec', '-i', `${run}-pg`, 'sh', '-s'], {
    input: readFileSync(join(ROOT, 'deploy/docker/postgres-init/01-roles.sh')),
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  await runMigrations(owner);

  const pem = (key) => key.export({ type: 'pkcs8', format: 'pem' });
  const b64 = (text) => Buffer.from(text).toString('base64');
  const matrixKey = generateKeyPairSync('ed25519').privateKey;
  const policySecret = secret();
  const { loadConfig } = await relayDist('config.js');
  const config = loadConfig({
    // Synapse's container reaches the relay through the Docker gateway, not through loopback.
    DAYFLOW_RELAY_BIND: '0.0.0.0',
    DAYFLOW_RELAY_PORT: String(PORT.relay),
    DAYFLOW_PUBLIC_URL: RELAY,
    DAYFLOW_WEB_ORIGIN: RELAY,
    DAYFLOW_ALLOW_ORIGINS: RELAY,
    DAYFLOW_TRUST_PROXY: '0',
    LOG_LEVEL: 'error',
    DATABASE_URL: 'postgres://unused:unused@127.0.0.1:1/unused',
    REDIS_URL: 'redis://127.0.0.1:1',
    SMTP_URL: 'smtp://127.0.0.1:1',
    SMTP_FROM: 'DayFlow <no-reply@dayflow.local>',
    DAYFLOW_MASTER_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_TOKEN_HMAC_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_JWT_PRIVATE_KEY: b64(pem(generateKeyPairSync('ed25519').privateKey)),
    DAYFLOW_MESSENGER_ENABLED: '1',
    DAYFLOW_MESSENGER_ACCOUNTS: 'everyone',
    DAYFLOW_MATRIX_SERVER_NAME: 'localhost',
    DAYFLOW_MATRIX_PUBLIC_URL: HS,
    DAYFLOW_MATRIX_INTERNAL_URL: HS,
    DAYFLOW_MATRIX_JWT_PRIVATE_KEY: b64(pem(matrixKey)),
    DAYFLOW_MATRIX_POLICY_SECRET: policySecret,
    DAYFLOW_MATRIX_OPEN_DIRECTORY: '1',
    DAYFLOW_MATRIX_PLAINTEXT: '1',
  });

  const { buildServer } = await relayDist('server.js');
  const { createPostgresRepository } = await relayDist('db/repository.js');
  const { createPostgresAdminRepository } = await relayDist('db/admin-repository.js');
  const { createChatStore } = await relayDist('chat/store.js');
  const { createMemoryMailer } = await relayDist('mail/mailer.js');
  const messenger = (name) => relayDist(`messenger/${name}.js`);
  const mailer = createMemoryMailer();
  const { safety } = config.messenger;
  const app = await buildServer({
    config,
    checkDb: async () => true,
    checkRedis: async () => true,
    repo: createPostgresRepository(pool),
    adminRepo: createPostgresAdminRepository(pool),
    chatStore: createChatStore(pool),
    messengerStore: (await messenger('postgres-store')).createPostgresMessengerStore(pool),
    safetyStore: (await messenger('postgres-safety-store')).createPostgresSafetyStore(pool, safety),
    reportStore: (await messenger('report-store')).createPostgresReportStore(pool, safety),
    resetStore: (await messenger('postgres-reset-store')).createPostgresResetStore(pool),
    pushStore: (await messenger('push-store')).createPostgresPushStore(pool),
    lifecycleStore: (await messenger('lifecycle-store')).createPostgresLifecycleStore(pool),
    openDirectory: (await messenger('open-directory')).createPostgresOpenDirectory(pool),
    enableMessengerWorker: true,
    mailer,
  });
  await app.listen({ host: '0.0.0.0', port: PORT.relay });
  cleanups.push(() => app.close());

  // Both on Docker's default bridge, whose containers may reach the host also behind a firewall.
  // It has no names, and Synapse's HTTP client does not read /etc/hosts, so: addresses.
  const inspect = (name, field) =>
    docker(['inspect', name, '-f', `{{.NetworkSettings.Networks.bridge.${field}}}`]).trim();
  const databaseAddress = inspect(`${run}-synapse-pg`, 'IPAddress');
  const gateway = inspect(`${run}-synapse-pg`, 'Gateway');
  const synapse = `${run}-synapse`;
  container(
    synapse,
    [
      '--add-host',
      `synapse-postgres:${databaseAddress}`,
      '-p',
      `127.0.0.1:${PORT.synapse}:8008`,
      '-v',
      `${join(ROOT, 'deploy/synapse')}:/opt/dayflow-src:ro`,
      '--entrypoint',
      'python',
      SYNAPSE,
      '/opt/dayflow-src/entrypoint.py',
    ],
    {
      DAYFLOW_MATRIX_SERVER_NAME: 'localhost',
      DAYFLOW_MATRIX_PUBLIC_URL: HS,
      DAYFLOW_MATRIX_POLICY_SECRET: policySecret,
      DAYFLOW_MATRIX_PLAINTEXT: '1',
      SYNAPSE_POLICY_URL: `http://${gateway}:${PORT.relay}/v1/internal/messenger/policy`,
      SYNAPSE_DB_PASSWORD: synapsePass,
      SYNAPSE_JWT_PUBLIC_KEY: b64(
        createPublicKey(matrixKey).export({ type: 'spki', format: 'pem' }),
      ),
      SYNAPSE_MACAROON_SECRET: secret(),
      SYNAPSE_FORM_SECRET: secret(),
    },
  );
  diagnose = () => console.log(docker(['logs', '--tail', '40', synapse]));
  await until('Synapse', async () => (await fetch(`${HS}/health`)).ok);

  const signIn = async (name) => {
    const email = `${name}@example.test`;
    const { challengeId } = await ok(RELAY, 'POST', '/v1/auth/email/start', { body: { email } });
    const code = mailer.sent.findLast((m) => m.to === email && m.code).code;
    const { accessToken, account } = await ok(RELAY, 'POST', '/v1/auth/email/verify', {
      body: { challengeId, code },
    });
    return { name, accessToken, accountId: account.id };
  };
  const ann = await signIn('ann');
  const ben = await signIn('ben');
  const cat = await signIn('cat');

  const { people } = await ok(RELAY, 'GET', '/v1/messenger/directory', { token: ann.accessToken });
  const idOf = (who) => people.find((p) => p.id === who.accountId)?.userId;
  expect([ann, ben, cat].filter(idOf).length, 3, 'people in the directory');
  step('everyone has a Matrix ID, with nothing set up');

  const matrix = async (who) => {
    const session = await ok(RELAY, 'POST', '/v1/messenger/session', { token: who.accessToken });
    expect(session.userId, idOf(who), 'the listed ID');
    const token = session.accessToken;
    return {
      userId: session.userId,
      token,
      call: (method, path, options) => call(HS, method, path, { token, ...options }),
      ok: (method, path, options) => ok(HS, method, path, { token, ...options }),
    };
  };
  const C = '/_matrix/client/v3';
  const enc = encodeURIComponent;
  const roomRequest = (kind, invitees) => ({
    preset: 'private_chat',
    is_direct: kind === 'direct',
    invite: invitees,
    creation_content: { 'my.dayflow.room_kind': kind },
    initial_state: [
      { type: 'm.room.guest_access', state_key: '', content: { guest_access: 'forbidden' } },
    ],
  });
  let txn = 0;
  const send = (who, room, type, content) =>
    who.call('PUT', `${C}/rooms/${enc(room)}/send/${type}/t${++txn}`, { body: content });
  const sent = async (...args) => {
    const res = await send(...args);
    expect(res.status, 200, `send ${args[2]} ${JSON.stringify(res.body)}`);
    return res.body.event_id;
  };
  const history = async (who, room) =>
    (await who.ok('GET', `${C}/rooms/${enc(room)}/messages?dir=b&limit=50`)).chunk;
  const bodies = async (who, room) =>
    (await history(who, room))
      .filter((e) => e.type === 'm.room.message' && e.content.body)
      .map((e) => e.content.body)
      .reverse();

  const a = await matrix(ann);
  const direct = (
    await a.ok('POST', `${C}/createRoom`, {
      body: roomRequest('direct', [idOf(ben)]),
    })
  ).room_id;
  const hello = await sent(a, direct, 'm.room.message', { msgtype: 'm.text', body: 'Hello Ben' });
  step('a chat is opened with someone who has never used Matrix, and a message sent');

  const b = await matrix(ben);
  await b.ok('POST', `${C}/rooms/${enc(direct)}/join`, { body: {} });
  expect(await bodies(b, direct), ['Hello Ben'], 'history for the invited person');
  await sent(b, direct, 'm.room.message', { msgtype: 'm.text', body: 'Hi Ann' });
  expect(await bodies(a, direct), ['Hello Ben', 'Hi Ann'], 'messages both ways');
  step('the other person joins, reads what was sent before, and answers');

  const reaction = await sent(b, direct, 'm.reaction', {
    'm.relates_to': { rel_type: 'm.annotation', event_id: hello, key: '👍' },
  });
  const redact = (who, room, event) =>
    who.call('PUT', `${C}/rooms/${enc(room)}/redact/${enc(event)}/t${++txn}`, { body: {} });
  expect((await redact(a, direct, reaction)).status, 403, 'taking back another’s reaction');
  expect((await redact(b, direct, reaction)).status, 200, 'taking back one’s own reaction');
  step('a reaction is added, and only its owner takes it back');

  const file = randomBytes(30 * 1024 * 1024);
  const { content_uri: uri } = await a.ok('POST', '/_matrix/media/v3/upload?filename=report.bin', {
    body: file,
    type: 'application/octet-stream',
  });
  await sent(a, direct, 'm.room.message', {
    msgtype: 'm.file',
    body: 'report.bin',
    url: uri,
    info: { mimetype: 'application/octet-stream', size: file.length },
  });
  const [server, mediaId] = uri.slice('mxc://'.length).split('/');
  const got = await b.call('GET', `/_matrix/client/v1/media/download/${server}/${mediaId}`, {
    raw: true,
  });
  expect([got.status, got.bytes.equals(file)], [200, true], 'the file');
  step('a 30 MB file arrives byte for byte');

  const group = (
    await a.ok('POST', `${C}/createRoom`, {
      body: roomRequest('group', [idOf(ben), idOf(cat)]),
    })
  ).room_id;
  const c = await matrix(cat);
  for (const who of [b, c]) await who.ok('POST', `${C}/rooms/${enc(group)}/join`, { body: {} });
  await sent(c, group, 'm.room.message', { msgtype: 'm.text', body: 'Hello all' });
  expect(await bodies(a, group), ['Hello all'], 'the group');
  step('a group of three talks');

  expect((await c.call('GET', `${C}/rooms/${enc(direct)}/messages?dir=b`)).status, 403, 'outsider');
  const refused = async (type, content) => (await send(a, direct, type, content)).status;
  expect(
    await refused('m.room.message', { msgtype: 'm.text', body: 'x', formatted_body: '<b>x</b>' }),
    403,
    'formatted text',
  );
  expect(await refused('m.sticker', { body: 'x' }), 403, 'another event type');
  step('an outsider reads nothing, and other kinds of content are refused');

  // What a person types in a minute of quick chat, which Synapse's own limits must allow.
  for (let i = 0; i < 30; i++) {
    await sent(a, direct, 'm.room.message', { msgtype: 'm.text', body: `quick ${i}` });
  }
  step('thirty messages in a row are accepted');
  // What the relay does when an account is deleted.
  await ok(HS, 'POST', '/_synapse/dayflow/erase', {
    token: policySecret,
    body: { userId: a.userId },
  });
  const left = (await history(b, direct)).filter(
    (e) => e.sender === a.userId && ['m.room.message', 'm.reaction'].includes(e.type),
  );
  expect(
    left.filter((e) => Object.keys(e.content).length > 0).length,
    0,
    'readable messages left after erasure',
  );
  step('erasing an account takes its readable messages back');
  console.log('\nThe Matrix server side works end to end.');
}

let code = 0;
let diagnose = () => {};
try {
  await main();
} catch (error) {
  console.error(`not ok - ${error.message}`);
  try {
    diagnose();
  } catch {}
  code = 1;
} finally {
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch {}
  }
  process.exit(code);
}
