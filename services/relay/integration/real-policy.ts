import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { afterAll, beforeAll } from 'vitest';
import { runMigrations } from '../src/db/migrate.js';
import { createDbPool } from '../src/db/pool.js';
import { compose, composeWith, required, restartProxy } from './support.js';

const CONTAINER = 'dayflow-messenger-test-policy-relay';
const URL = 'http://relay:8787';

/**
 * As `index.ts` starts it, but without its workers. Those of the relay in the test process do the
 * work, and a second set on the same queue would take jobs away from it.
 */
const START = `
const dist = '/app/services/relay/dist/';
const relay = await import(dist + 'index.js');
const { createPostgresMessengerStore } = await import(dist + 'messenger/postgres-store.js');
const { createPostgresSafetyStore } = await import(dist + 'messenger/postgres-safety-store.js');
const { createPostgresReportStore } = await import(dist + 'messenger/report-store.js');
const { createPostgresResetStore } = await import(dist + 'messenger/postgres-reset-store.js');
const config = relay.loadConfig(process.env);
const pool = relay.createDbPool(config.databaseUrl);
const app = await relay.buildServer({
  config,
  checkDb: () => relay.checkDbHealth(pool),
  checkRedis: async () => true,
  repo: relay.createPostgresRepository(pool),
  adminRepo: relay.createPostgresAdminRepository(pool),
  messengerStore: createPostgresMessengerStore(pool),
  safetyStore: createPostgresSafetyStore(pool, config.messenger.safety),
  reportStore: createPostgresReportStore(pool, config.messenger.safety),
  resetStore: createPostgresResetStore(pool),
  enableMessengerWorker: false,
});
await app.listen({ host: config.bind, port: config.port });
`;

/** Asked from where the module asks. */
const answers = (): Promise<boolean> =>
  compose(
    ...['exec', '-T', 'synapse', 'python', '-c'],
    `import urllib.request; urllib.request.urlopen("${URL}/v1/health", timeout=2)`,
  ).then(
    () => true,
    () => false,
  );

/** Succeeds also when there is no such container. */
export const stopPolicy = async (): Promise<void> => {
  await promisify(execFile)('docker', ['rm', '-f', CONTAINER]);
};

export async function startPolicy(): Promise<void> {
  if (await answers()) return;
  await stopPolicy();
  await compose(
    ...['run', '-d', '--rm', '--no-deps', '--use-aliases', '--name', CONTAINER],
    ...['relay', 'node', '--input-type=module', '-e', START],
  );
  const deadline = Date.now() + 60_000;
  while (!(await answers())) {
    if (Date.now() > deadline) throw new Error('The relay that answers the policy did not start');
    await sleep(250);
  }
}

/**
 * For a whole file: Synapse asks the relay's own image, on the database of `createLiveRelay`,
 * instead of the stub. Afterwards it asks the stub again.
 */
export function useRealPolicy(): void {
  beforeAll(async () => {
    const owner = createDbPool(required('TEST_DATABASE_MIGRATE_URL'));
    await runMigrations(owner).finally(() => owner.end());
    await composeWith(
      { SYNAPSE_POLICY_URL: `${URL}/v1/internal/messenger/policy` },
      ...['up', '-d', '--no-deps', '--wait', 'synapse'],
    );
    await startPolicy();
  });
  afterAll(async () => {
    await stopPolicy();
    await compose('up', '-d', '--no-deps', '--wait', 'synapse');
    // Synapse has another address now.
    await restartProxy();
  });
}
