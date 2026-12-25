#!/usr/bin/env node
/**
 * scripts/test-relay-database.mjs — runs all relay tests, with a real Postgres 17.
 *
 *   pnpm test:relay:database [vitest arguments]
 *
 * Without a database, vitest skips the tests in `*.pg.test.ts`. This starts a throwaway one in
 * Docker, creates its roles as a real installation does, and removes it at the end. A skipped test
 * is a failure here, or this gate could become empty without anyone noticing.
 */

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const IMAGE =
  'postgres:17-alpine@sha256:af0fdbc877fc571fd90e131fc083cd84b6ab35e2123a34192592c016cffb8428';
const CONTAINER = 'dayflow-relay-test-postgres';
const PORT = 28460;
const START_ATTEMPTS = 120;

const [ownerPassword, appPassword] = [0, 1].map(() => randomBytes(24).toString('base64url'));
const urlFor = (user, password) => `postgres://${user}:${password}@127.0.0.1:${PORT}/dayflow`;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', ...options });
  if (result.error) throw new Error(`${command} could not run: ${result.error.message}`);
  return result.status ?? 1;
}

function docker(args, options) {
  if (run('docker', args, options) !== 0) throw new Error(`docker ${args[0]} failed`);
}

function createPostgres() {
  docker(
    [
      ...['run', '-d', '--rm', '--name', CONTAINER, '-p', `127.0.0.1:${PORT}:5432`],
      ...['--tmpfs', '/var/lib/postgresql/data'],
      ...['-e', 'POSTGRES_USER=dayflow', '-e', 'POSTGRES_DB=dayflow'],
      // Without values, so that they do not appear in the list of processes.
      ...['-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_APP_PASSWORD', IMAGE],
    ],
    {
      env: {
        ...process.env,
        POSTGRES_PASSWORD: ownerPassword,
        POSTGRES_APP_PASSWORD: appPassword,
      },
    },
  );
}

async function preparePostgres() {
  // Over TCP: while the image sets itself up, it answers only on its socket.
  const isReady = () =>
    run('docker', ['exec', CONTAINER, 'pg_isready', '-q', '-h', '127.0.0.1', '-U', 'dayflow']) ===
    0;
  for (let attempt = 0; !isReady(); attempt += 1) {
    if (attempt === START_ATTEMPTS) throw new Error('Postgres did not start in time');
    await sleep(500);
  }
  docker(['exec', '-i', CONTAINER, 'sh', '-s'], {
    input: readFileSync(path.join(ROOT, 'deploy/docker/postgres-init/01-roles.sh')),
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

function runTests(folder) {
  const report = path.join(folder, 'report.json');
  const status = run(
    'pnpm',
    [
      ...['exec', 'vitest', 'run', '--project', 'relay'],
      ...['--reporter=default', '--reporter=json', `--outputFile.json=${report}`],
      ...process.argv.slice(2),
    ],
    {
      env: {
        ...process.env,
        TEST_DATABASE_MIGRATE_URL: urlFor('dayflow', ownerPassword),
        TEST_DATABASE_APP_URL: urlFor('dayflow_app', appPassword),
      },
    },
  );
  if (status !== 0) return status;
  const { numPassedTests, numTotalTests } = JSON.parse(readFileSync(report, 'utf8'));
  if (numTotalTests > 0 && numPassedTests === numTotalTests) return 0;
  console.error(`\nOnly ${numPassedTests} of ${numTotalTests} tests ran.`);
  return 1;
}

// While a command runs, a signal waits for its end. The clean-up below then still happens.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {});

const folder = mkdtempSync(path.join(tmpdir(), 'dayflow-relay-database-'));
let isOurs = false;
try {
  createPostgres();
  isOurs = true;
  await preparePostgres();
  process.exitCode = runTests(folder);
} catch (error) {
  console.error(`\nRelay database tests: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
  // Not after a failed start: the name may then belong to another run.
  if (isOurs) run('docker', ['rm', '-f', CONTAINER], { stdio: 'ignore' });
}
