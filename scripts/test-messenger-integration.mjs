#!/usr/bin/env node
/**
 * scripts/test-messenger-integration.mjs — tests the messenger against a real Synapse.
 *
 *   pnpm test:messenger:integration [vitest arguments]
 *
 * With arguments, for example one file, it skips the module's Python tests.
 *
 * Opt-in: not part of `check` or `ci`. It starts its own Compose project with its own ports and
 * volumes, and removes them at the end, also after a failure or an interrupt. The project name is
 * one of six, because `down -v` with any other name could delete real data. The first run needs the
 * network and some minutes, to build the relay's image.
 *
 * Several runs at once: give each its own DAYFLOW_TEST_SLOT, 0 to 5 (scripts/test-slot.mjs). The
 * slot shifts every port and marks the project, so no run sees or removes what another started.
 */

import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { constants, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { generateMessengerEnv } from './messenger-keys.mjs';
import { slotName, slotPort, testSlotOrExit } from './test-slot.mjs';

const SLOT = testSlotOrExit();
const PROJECT = slotName(SLOT, 'dayflow-messenger-test');
const PYTHON_CONTAINER = `${PROJECT}-python`;
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const COMPOSE_FILES = [
  path.join(ROOT, 'deploy/docker/docker-compose.yml'),
  path.join(ROOT, 'deploy/docker/docker-compose.messenger-test.yml'),
];
const SERVICES = [
  ...[
    'postgres',
    'synapse-postgres',
    'synapse',
    'policy-stub',
    'matrix-proxy',
    'mail-sink',
    'livekit',
  ],
];
/** On 127.0.0.1, as slot 0 has them. */
const PORT = Object.fromEntries(
  Object.entries({
    mail: 28025,
    page: 28173,
    postgres: 28432,
    synapse: 28008,
    stub: 28080,
    matrixProxy: 28081,
    relayProxy: 28082,
    relay: 28787,
    livekit: 28880,
    livekitTcp: 28881,
    livekitUdp: 28882,
  }).map(([name, port]) => [name, slotPort(SLOT, port)]),
);
const local = (port) => `http://127.0.0.1:${port}`;
/** By name, not by address: WebAuthn accepts no IP address. */
const PAGE_ORIGIN = `http://localhost:${PORT.page}`;
const PAGE_CONFIG = path.join(ROOT, 'packages/messenger/live/vite.config.ts');
const KILL_AFTER_MS = 15_000;

// Compose prefers these over the env file, so a setting from the caller's shell could redirect a
// command or change what is tested. That drops the slot too: what depends on it is passed by name.
const childEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^(COMPOSE|DAYFLOW|SYNAPSE|POSTGRES|MESSENGER_IT|TEST_DATABASE)_/.test(name),
  ),
);

class StepError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

let interruptedBy = null;
let stopCurrentStep = () => {};

/**
 * Runs one command to its end. Each gets its own process group: Ctrl-C then reaches only this
 * script, which stops the whole group and still cleans up.
 */
function run(
  command,
  args,
  { env = childEnv, input = null, capture = false, quiet = false, cleanup = false } = {},
) {
  if (interruptedBy && !cleanup) throw new StepError(`stopped by ${interruptedBy}`, 1);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: ROOT,
      env,
      detached: true,
      stdio: [
        input === null ? 'ignore' : 'pipe',
        capture ? 'pipe' : 'inherit',
        quiet ? 'ignore' : 'inherit',
      ],
    });
    const chunks = [];
    let killTimer;
    const signalGroup = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        // already gone
      }
    };
    if (!cleanup) {
      stopCurrentStep = () => {
        signalGroup('SIGTERM');
        killTimer = setTimeout(signalGroup, KILL_AFTER_MS, 'SIGKILL');
      };
    }
    child.stdout?.on('data', (chunk) => chunks.push(chunk));
    child.stdin?.on('error', () => {}); // the exit code tells the story
    child.stdin?.end(input);
    const settle = () => {
      clearTimeout(killTimer);
      if (!cleanup) stopCurrentStep = () => {};
    };
    child.on('error', (error) => {
      settle();
      reject(new StepError(`${command} could not run: ${error.code}`, 1));
    });
    child.on('close', (code) => {
      settle();
      if (code === 0) resolve(Buffer.concat(chunks).toString('utf8'));
      else reject(new StepError(`${command} ${args.at(0) ?? ''} failed`, code ?? 1));
    });
  });
}

const composeWith =
  (envFile) =>
  (args, options = {}) =>
    run(
      'docker',
      [
        'compose',
        ...['-p', PROJECT],
        ...COMPOSE_FILES.flatMap((file) => ['-f', file]),
        ...['--env-file', envFile],
        ...['--profile', 'messenger'],
        ...args,
      ],
      options,
    );

function assertPortFree(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () =>
      reject(
        new StepError(
          `Port ${port} on 127.0.0.1 is in use; slot ${SLOT} of the tests needs it. ` +
            'Another run may hold this slot: choose another with DAYFLOW_TEST_SLOT (0 to 5)',
          1,
        ),
      ),
    );
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}

/** What the relay itself needs, besides the messenger. */
function relayEnv() {
  const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  return {
    DAYFLOW_MASTER_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_TOKEN_HMAC_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
  };
}

async function writeSettings(folder) {
  const settings = {
    ...generateMessengerEnv(),
    ...relayEnv(),
    // The proxy, as browsers will see it: a path that it refuses must fail here too.
    DAYFLOW_MATRIX_PUBLIC_URL: local(PORT.matrixProxy),
    DAYFLOW_MATRIX_INTERNAL_URL: local(PORT.synapse),
    DAYFLOW_SYNAPSE_PORT: String(PORT.synapse),
    // What docker-compose.messenger-test.yml publishes, and the origin that its relay accepts.
    MESSENGER_IT_POSTGRES_PORT: String(PORT.postgres),
    MESSENGER_IT_RELAY_PORT: String(PORT.relay),
    MESSENGER_IT_MAIL_PORT: String(PORT.mail),
    MESSENGER_IT_STUB_PORT: String(PORT.stub),
    MESSENGER_IT_MATRIX_PROXY_PORT: String(PORT.matrixProxy),
    MESSENGER_IT_RELAY_PROXY_PORT: String(PORT.relayProxy),
    MESSENGER_IT_PAGE_ORIGIN: PAGE_ORIGIN,
    DAYFLOW_LIVEKIT_URL: `ws://127.0.0.1:${PORT.livekit}`,
    DAYFLOW_LIVEKIT_PORT: String(PORT.livekit),
    DAYFLOW_LIVEKIT_TCP_PORT: String(PORT.livekitTcp),
    DAYFLOW_LIVEKIT_UDP_PORT: String(PORT.livekitUdp),
    SYNAPSE_POLICY_URL: 'http://policy-stub:8080/v1/internal/messenger/policy',
    // Alerts: the stub has no such path, which is enough to see that Synapse reaches it.
    DAYFLOW_MATRIX_PUSH_GATEWAY_URL: 'http://policy-stub:8080/_matrix/push/v1/notify',
    DAYFLOW_WEBPUSH_SUBJECT: 'mailto:ops@example.test',
    DAYFLOW_WEBPUSH_PRIVATE_KEY: Buffer.from(
      generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
        type: 'pkcs8',
        format: 'pem',
      }),
    ).toString('base64'),
    POSTGRES_PASSWORD: randomBytes(32).toString('base64url'),
    POSTGRES_APP_PASSWORD: randomBytes(32).toString('base64url'),
    MESSENGER_IT_HTTPD_CONF: path.join(folder, 'httpd.conf'),
  };
  const envFile = path.join(folder, 'messenger.env');
  const lines = Object.entries(settings).map(([name, value]) => `${name}=${value}\n`);
  await writeFile(envFile, lines.join(''), { mode: 0o600 });
  return { envFile, settings };
}

/** The lines between the markers in a shipped example. The tests must run those, not a copy. */
async function readRules(file, name) {
  const lines = (await readFile(path.join(ROOT, 'deploy/apache', file), 'utf8')).split('\n');
  const find = (marker) => {
    const hits = lines.flatMap((line, index) => (line.trim() === marker ? [index] : []));
    if (hits.length !== 1) throw new StepError(`${file} must hold "${marker}" exactly once`, 1);
    return hits[0];
  };
  const [begin, end] = [find(`# BEGIN ${name}`), find(`# END ${name}`)];
  if (end <= begin + 1) throw new StepError(`${file} has no rules for ${name}`, 1);
  return lines.slice(begin + 1, end).join('\n');
}

async function renderHttpdConf() {
  const matrixRules = await readRules('matrix.dayflow.my.conf.example', 'dayflow-matrix-rules');
  const relayRules = await readRules('relay-internal-block.conf.example', 'dayflow-relay-internal');
  const modules = [
    ...['mpm_event', 'unixd', 'authz_core', 'headers', 'log_config', 'rewrite'],
    ...['proxy', 'proxy_http'],
  ];
  return `ServerRoot "/usr/local/apache2"
ServerName localhost
Listen 8081
Listen 8082
${modules.map((name) => `LoadModule ${name}_module modules/mod_${name}.so`).join('\n')}
User www-data
Group www-data
ErrorLog /proc/self/fd/2
Define DAYFLOW_SYNAPSE_UPSTREAM "http://synapse:8008"
Define APACHE_LOG_DIR "/usr/local/apache2/logs"

<VirtualHost *:8081>
${matrixRules}
</VirtualHost>

<VirtualHost *:8082>
${relayRules}
    # As in the live host. Without reuse, because a test restarts the stub, which may move it.
    ProxyPass "/v1/" "http://policy-stub:8080/v1/" connectiontimeout=5 timeout=60 disablereuse=on
</VirtualHost>
`;
}

async function runPythonTests() {
  const compose = await readFile(COMPOSE_FILES[0], 'utf8');
  const image = compose.match(/image: (matrixdotorg\/synapse:\S+@sha256:[0-9a-f]{64})/)?.[1];
  if (!image) throw new StepError('No pinned Synapse image in docker-compose.yml', 1);
  for (const folder of ['tests', 'dayflow_policy/tests']) {
    await run('docker', [
      ...['run', '--rm', '--init', '--name', PYTHON_CONTAINER, '--network', 'none'],
      ...['-e', 'PYTHONDONTWRITEBYTECODE=1'],
      ...['-v', `${path.join(ROOT, 'deploy/synapse')}:/src:ro`, '-w', '/src'],
      ...['--entrypoint', 'python', image],
      ...['-m', 'unittest', 'discover', '-s', folder, '-t', '.'],
    ]);
  }
}

/** Two people in two browsers need a browser. Installing one is the caller's decision. */
async function assertBrowser() {
  await access(chromium.executablePath()).catch(() => {
    throw new StepError('Chromium is missing. Run: pnpm exec playwright install chromium', 1);
  });
}

/**
 * Each run builds into a folder of its own. So the lock that Vite puts on a project protects
 * nothing here, and would only stop a run in another slot that builds at the same moment.
 */
const BUILD = ['vite', 'build', '--logLevel', 'warn', '--bypass-lock'];

/** Built, not served by the dev server, so that the wasm loads as in production. */
async function buildPage(folder) {
  const outDir = path.join(folder, 'page');
  await run('pnpm', ['exec', ...BUILD, '--config', PAGE_CONFIG, '--outDir', outDir], {
    env: childEnv,
  });
  return outDir;
}

/** The web app, for the files that need it: `browser-app*.itest.ts` and `browser-canary.itest.ts`. */
async function buildApp(folder) {
  const files = process.argv.slice(2).filter((argument) => argument.includes('.itest'));
  if (files.length > 0 && !files.some((file) => /browser-(app|canary)/.test(file))) return '';
  const outDir = path.join(folder, 'app');
  await run('pnpm', ['--filter', '@dayflow/web', 'exec', ...BUILD, '--outDir', outDir], {
    env: childEnv,
  });
  return outDir;
}

/** People's codes are read from this sink, so it must never be the one of production. */
async function assertOwnMailSink(compose) {
  const id = (await compose(['ps', '-q', 'mail-sink'], { capture: true })).trim();
  const label = '{{index .Config.Labels "com.docker.compose.project"}}';
  const project = await run('docker', ['inspect', '--format', label, id], { capture: true });
  if (project.trim() !== PROJECT)
    throw new StepError('The mail sink is not the one of the tests', 1);
}

function runLiveTests({ envFile, settings }, pageFolder, appFolder) {
  const database = (user, password) =>
    `postgres://${user}:${password}@127.0.0.1:${PORT.postgres}/dayflow`;
  return run(
    'pnpm',
    [
      ...['exec', 'vitest', 'run', '--config', 'services/relay/vitest.integration.config.ts'],
      ...process.argv.slice(2),
    ],
    {
      env: {
        ...childEnv,
        TEST_DATABASE_MIGRATE_URL: database('dayflow', settings.POSTGRES_PASSWORD),
        TEST_DATABASE_APP_URL: database('dayflow_app', settings.POSTGRES_APP_PASSWORD),
        MESSENGER_IT_SYNAPSE_URL: local(PORT.synapse),
        MESSENGER_IT_STUB_URL: local(PORT.stub),
        MESSENGER_IT_MATRIX_PROXY_URL: local(PORT.matrixProxy),
        MESSENGER_IT_RELAY_PROXY_URL: local(PORT.relayProxy),
        MESSENGER_IT_ENV_FILE: envFile,
        // The tests address their containers under this name, and no others.
        MESSENGER_IT_PROJECT: PROJECT,
        DAYFLOW_MATRIX_JWT_PRIVATE_KEY: settings.DAYFLOW_MATRIX_JWT_PRIVATE_KEY,
        DAYFLOW_MATRIX_POLICY_SECRET: settings.DAYFLOW_MATRIX_POLICY_SECRET,
        DAYFLOW_JWT_PRIVATE_KEY: settings.DAYFLOW_JWT_PRIVATE_KEY,
        MESSENGER_IT_BUILT_RELAY_URL: local(PORT.relay),
        MESSENGER_IT_MAIL_URL: local(PORT.mail),
        MESSENGER_IT_PAGE_ORIGIN: PAGE_ORIGIN,
        MESSENGER_IT_PAGE_DIR: pageFolder,
        MESSENGER_IT_APP_DIR: appFolder,
      },
    },
  );
}

async function removeEverything(compose) {
  // `docker rm -f` complains but succeeds when there is no such container.
  const options = { cleanup: true, capture: true, quiet: true };
  await run('docker', ['rm', '-f', PYTHON_CONTAINER], options);
  // `--rmi local` removes only the relay image, which has no name of its own.
  await compose(['down', '-v', '--rmi', 'local', '--remove-orphans'], { cleanup: true });
}

async function main() {
  const folder = await mkdtemp(path.join(tmpdir(), `${PROJECT}-`));
  let compose = null;
  let exitCode = 0;
  try {
    await assertBrowser();
    const context = await writeSettings(folder);
    compose = composeWith(context.envFile);
    await removeEverything(compose); // leftovers of a run that was killed
    for (const port of Object.values(PORT)) await assertPortFree(port);

    await writeFile(context.settings.MESSENGER_IT_HTTPD_CONF, await renderHttpdConf());
    const pageFolder = await buildPage(folder);
    const appFolder = await buildApp(folder);
    await compose(['up', '-d', '--wait', ...SERVICES]);
    await assertOwnMailSink(compose);
    await compose(['exec', '-T', 'postgres', 'sh', '-s'], {
      input: await readFile(path.join(ROOT, 'deploy/docker/postgres-init/01-roles.sh')),
      capture: true,
    });
    if (process.argv.length === 2) await runPythonTests();
    // Only built here: a test starts it, once the tables exist.
    await compose(['build', '--quiet', 'relay']);
    await runLiveTests(context, pageFolder, appFolder);
  } catch (error) {
    exitCode = error instanceof StepError ? error.code : 1;
    console.error(`\nMessenger integration: ${error instanceof Error ? error.message : error}`);
    if (compose && !interruptedBy) {
      await compose(['logs', '--no-color', '--tail', '100', 'synapse', 'matrix-proxy'], {
        cleanup: true,
      }).catch(() => {});
    }
  } finally {
    try {
      if (compose) await removeEverything(compose);
    } catch {
      console.error(`Cleanup failed. Remove the Compose project ${PROJECT} by hand.`);
      exitCode ||= 1;
    }
    await rm(folder, { recursive: true, force: true });
  }
  return interruptedBy ? 128 + constants.signals[interruptedBy] : exitCode;
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (interruptedBy) return; // cleanup is already under way
    interruptedBy = signal;
    console.error(`\n${signal}: stopping and cleaning up`);
    stopCurrentStep();
  });
}
process.exitCode = await main();
