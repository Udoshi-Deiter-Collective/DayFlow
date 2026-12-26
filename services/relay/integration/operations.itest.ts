import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';
import { createLiveRelay, eventually } from './relay-harness.js';
import { as, createRoom, join, patiently, V3, write } from './rooms.js';
import {
  compose,
  createRoomBody,
  login,
  MATRIX_PROXY_URL,
  matrix,
  PROJECT,
  restartProxy,
  setPolicy,
  synapseHealthy,
  text,
} from './support.js';

/**
 * The operator's scripts, run against the test's own project (DF-173): a backup, the loss of all
 * of Synapse's data, a timed restore, and the kill switch. Nothing here is real data.
 */

const SCRIPTS = path.resolve(import.meta.dirname, '../../../scripts');
const run = promisify(execFile);
const script = (name: string, args: readonly string[], env: Record<string, string> = {}) =>
  run(path.join(SCRIPTS, name), [...args], {
    env: { ...process.env, DAYFLOW_PROJECT: PROJECT, ...env },
  });

const answers = async (): Promise<boolean> =>
  matrix('GET', '/_matrix/client/versions').then(
    (res) => res.status === 200,
    () => false,
  );

const relaySql = async (query: string): Promise<string> =>
  (
    await compose(
      ...['exec', '-T', 'postgres', 'sh', '-c'],
      `psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -Atc "${query}"`,
    )
  ).trim();

beforeAll(async () => {
  // Creates the tables. Then the relay as shipped, which the scripts stop and start.
  const live = await createLiveRelay();
  await live.close();
  await compose('up', '-d', '--wait', 'relay');
  await synapseHealthy();
  await setPolicy('allow');
});

describe('backup and restore', () => {
  it('brings back sessions, messages and files after they were lost', async () => {
    const [one, other] = [await login(), await login()];
    const made = await patiently(() => createRoom(one, createRoomBody('direct', [other.userId])));
    const roomId = text(made.json['room_id']);
    expect((await patiently(() => join(other, roomId))).status).toBe(200);
    const sent = await patiently(() => write(one, roomId));
    const eventId = text(sent.json['event_id']);
    const uploaded = await fetch(`${MATRIX_PROXY_URL}/_matrix/media/v3/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${one.token}`, 'content-type': 'application/octet-stream' },
      body: 'bytes to bring back',
    });
    const { content_uri: uri } = (await uploaded.json()) as { content_uri: string };

    await relaySql('CREATE TABLE drill_marker AS SELECT 1 AS n');
    const root = await mkdtemp(path.join(tmpdir(), 'dayflow-drill-'));
    try {
      const folder = (await script('messenger-backup.sh', [root])).stdout.trim();

      // The loss: every message and every file.
      await compose(
        ...['exec', '-T', 'synapse-postgres', 'psql', '-U', 'synapse', '-d', 'synapse'],
        ...['-v', 'ON_ERROR_STOP=1', '-c', 'TRUNCATE events, event_json, access_tokens CASCADE'],
      );
      await compose('exec', '-T', 'synapse', 'sh', '-c', 'rm -r /data/media_store');
      await relaySql('DROP TABLE drill_marker');

      // Refused without naming the project again.
      await expect(script('messenger-restore.sh', [folder])).rejects.toMatchObject({ code: 2 });
      const startedAt = performance.now();
      await script('messenger-restore.sh', [folder, '--replace', PROJECT]);
      await restartProxy();
      await eventually(answers, { timeoutMs: 120_000 });
      console.log(`restore drill: ${Math.round((performance.now() - startedAt) / 100) / 10} s`);

      const event = `${V3}/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`;
      expect((await as(other, 'GET', event)).json['content']).toHaveProperty('ciphertext');
      const file = await fetch(
        `${MATRIX_PROXY_URL}/_matrix/client/v1/media/download/${uri.slice('mxc://'.length)}`,
        { headers: { authorization: `Bearer ${other.token}` } },
      );
      expect(await file.text()).toBe('bytes to bring back');
      expect(await relaySql('SELECT n FROM drill_marker')).toBe('1');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports health without content', async () => {
    const { stdout } = await script('messenger-health.sh', []).catch(
      (error: { stdout: string }) => error,
    );
    expect(stdout).toContain('synapse: running');
    expect(stdout).toContain('"pendingErasures"');
    expect(stdout).not.toMatch(/@u[0-9a-f]{32}/);
  });
});

describe('the kill switch', () => {
  it('only tells without --go, and stops Synapse with it', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dayflow-off-'));
    const envFile = path.join(root, 'env');
    await writeFile(envFile, 'DAYFLOW_MESSENGER_ENABLED=1\nOTHER=kept\n');
    const env = { DAYFLOW_RELAY_RESTART: 'true' };
    try {
      await script('messenger-off.sh', ['--env-file', envFile], env);
      expect(await answers()).toBe(true);
      await script('messenger-off.sh', ['--env-file', envFile, '--go'], env);
      expect(await answers()).toBe(false);
      expect(await readFile(envFile, 'utf8')).toBe('DAYFLOW_MESSENGER_ENABLED=0\nOTHER=kept\n');
    } finally {
      await compose('start', 'synapse-postgres', 'synapse');
      await restartProxy();
      await eventually(answers, { timeoutMs: 120_000 });
      await rm(root, { recursive: true, force: true });
    }
  });
});
