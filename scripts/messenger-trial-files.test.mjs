/** node --test scripts/messenger-trial-files.test.mjs — the commands of TRIAL.md, on temporary folders. */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const read = (file) => readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');
const trial = read('deploy/synapse/TRIAL.md');
const blocks = [...trial.matchAll(/^ *```bash\n([\s\S]*?)^ *```$/gm)].map(([, code]) => code);
const [preamble] = blocks;

const home = mkdtempSync(path.join(tmpdir(), 'dayflow-trial-'));
const checkout = path.join(home, 'Github/UDC/DayFlow');
mkdirSync(checkout, { recursive: true });
after(() => rmSync(home, { recursive: true, force: true }));

const bash = (code) =>
  execFileSync('bash', ['-c', code], { env: { HOME: home, PATH: process.env.PATH } }).toString();

test('every block is valid shell', () => {
  assert.ok(blocks.length > 10);
  for (const block of blocks) execFileSync('bash', ['-n'], { input: block });
});

test('sudo always asks through askpass', () => {
  assert.equal(trial.match(/\bsudo(?! -A )/g), null);
});

test('settings are added whether or not the last line has an end', () => {
  const env = path.join(checkout, '.env');
  for (const before of ['SECRET=abc', 'SECRET=abc\n']) {
    writeFileSync(env, before);
    bash(`${preamble}\nsetting A=1 B=2; setting A=0`);
    assert.equal(readFileSync(env, 'utf8'), 'SECRET=abc\nA=1\nB=2\nA=0\n');
  }
});

test('a later day uses the same backup folder', () => {
  const folder = (code) => bash(code).trim().split('\n').at(-1);
  const first = folder(`${preamble}\necho "$BACKUP"`);
  const later = folder(`date() { echo 2030-01-01; }\n${preamble}\necho "$BACKUP"`);
  assert.match(first, /dayflow-messenger-\d{4}-\d\d-\d\d$/);
  assert.equal(later, first);
});

test('only the network of the messenger reaches the relay', () => {
  const overlay = read('deploy/docker/docker-compose.messenger-host-relay.yml');
  const [, subnet] = /- subnet: (\S+)/.exec(overlay);
  const socket = read('deploy/systemd/dayflow-messenger-policy.socket');
  assert.deepEqual(socket.match(/^IPAddressAllow=.*$/gm), [`IPAddressAllow=${subnet}`]);
  const rules = new Set(trial.match(/proto tcp from \S+/g));
  assert.deepEqual([...rules], [`proto tcp from ${subnet}`]);
});
