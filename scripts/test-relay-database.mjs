#!/usr/bin/env node
/**
 * scripts/test-relay-database.mjs — runs all relay tests, with a real Postgres 17 and Redis 7.
 *
 *   pnpm test:relay:database [vitest arguments]
 *
 * Without them, vitest skips the tests that need one. This starts throwaway ones in Docker, creates
 * the roles of the database as a real installation does, and removes both at the end. A skipped test
 * is a failure here, or this gate could become empty without anyone noticing.
 *
 * Several runs at once: give each its own DAYFLOW_TEST_SLOT, 0 to 5 (scripts/test-slot.mjs).
 */

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { slotName, slotPort, testSlotOrExit } from './test-slot.mjs';

const SLOT = testSlotOrExit();
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const IMAGE =
  'postgres:17-alpine@sha256:af0fdbc877fc571fd90e131fc083cd84b6ab35e2123a34192592c016cffb8428';
const CONTAINER = slotName(SLOT, 'dayflow-relay-test-postgres');
const PORT = slotPort(SLOT, 28460);
const REDIS_IMAGE =
  'redis:7-alpine@sha256:6ab0b6e7381779332f97b8ca76193e45b0756f38d4c0dcda72dbb3c32061ab99';
const REDIS_CONTAINER = slotName(SLOT, 'dayflow-relay-test-redis');
const REDIS_PORT = slotPort(SLOT, 28461);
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

function createRedis() {
  docker([
    ...['run', '-d', '--rm', '--name', REDIS_CONTAINER, '-p', `127.0.0.1:${REDIS_PORT}:6379`],
    ...[REDIS_IMAGE, 'redis-server', '--save', '', '--appendonly', 'no'],
  ]);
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
        TEST_REDIS_URL: `redis://127.0.0.1:${REDIS_PORT}/0`,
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
const ours = [];
try {
  createPostgres();
  ours.push(CONTAINER);
  createRedis();
  ours.push(REDIS_CONTAINER);
  await preparePostgres();
  process.exitCode = runTests(folder);
} catch (error) {
  console.error(`\nRelay database tests: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
  // Not after a failed start: the name may then belong to another run.
  for (const name of ours) run('docker', ['rm', '-f', name], { stdio: 'ignore' });
}
