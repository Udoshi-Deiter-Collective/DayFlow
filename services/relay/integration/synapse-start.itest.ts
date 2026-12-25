import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { synapseSql } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { compose, login, PROJECT, restartProxy, synapseHealthy } from './support.js';

/**
 * The module reads two of Synapse's own tables. If an upgrade changes a column it reads, Synapse
 * must not start: a module that reads nothing would answer "never set up" for everybody.
 */

const CONTAINER = `${PROJECT}-synapse-start`;
const docker = (...args: readonly string[]) => promisify(execFile)('docker', [...args]);

/** Starts Synapse as shipped, beside the stopped one, and answers with how it ended and its log. */
async function startOnce(): Promise<{ readonly exitCode: number; readonly log: string }> {
  await compose(...['run', '-d', '--no-deps', '--name', CONTAINER, 'synapse']);
  try {
    let state = '';
    await eventually(
      async () => {
        const format = '{{.State.Status}} {{.State.ExitCode}}';
        state = (await docker('inspect', '--format', format, CONTAINER)).stdout.trim();
        return state.startsWith('exited');
      },
      { timeoutMs: 90_000, everyMs: 500 },
    );
    const { stdout, stderr } = await docker('logs', CONTAINER);
    return { exitCode: Number(state.split(' ')[1]), log: stdout + stderr };
  } finally {
    await docker('rm', '-f', CONTAINER).catch(() => undefined);
  }
}

it.each([
  ['account_data', 'account_data_type'],
  ['e2e_room_keys_versions', 'user_id'],
])(
  'Synapse does not start when %s has no column %s',
  async (table, column) => {
    const before = await login();
    // Never two at once: they share one database.
    await compose('stop', 'synapse');
    try {
      await synapseSql(`ALTER TABLE ${table} RENAME COLUMN ${column} TO renamed_by_an_upgrade`);
      try {
        const { exitCode, log } = await startOnce();
        expect(exitCode).not.toBe(0);
        // The module's own refusal, not a failure of Synapse for another reason.
        expect(log).toContain("dayflow_policy: Synapse's tables are not as expected");
      } finally {
        await synapseSql(`ALTER TABLE ${table} RENAME COLUMN renamed_by_an_upgrade TO ${column}`);
      }
    } finally {
      await compose('start', 'synapse');
      await synapseHealthy();
      await restartProxy();
    }
    // With the columns back it starts, on the same data.
    expect((await login(before.localpart)).userId).toBe(before.userId);
  },
  300_000,
);
