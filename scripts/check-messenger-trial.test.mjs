/** node --test scripts/check-messenger-trial.test.mjs — the check against a pretended server. */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTrial } from './check-messenger-trial.mjs';

const TOKENS = { listed: 'secret-listed', unlisted: 'secret-unlisted' };
const NOW = Date.UTC(2026, 11, 25);

const answer = (url, { token } = {}) => {
  const { host, pathname } = new URL(url);
  if (pathname === '/v1/messenger/status') {
    if (token === undefined) return { status: 401, body: null };
    return { status: 200, body: { available: token === TOKENS.listed } };
  }
  if (pathname === '/messages') return { status: 200, body: null };
  const isOpen = host === 'matrix.example.test' && pathname === '/_matrix/client/versions';
  return { status: isOpen ? 200 : 403, body: null };
};
const good = {
  now: () => NOW,
  addresses: async () => ['192.0.2.1'],
  certificateEnd: async () => NOW + 80 * 86_400_000,
  request: async (url, options) => answer(url, options),
  inContainer: async (_container, [command]) => (command === 'printenv' ? 'example.test' : '401'),
};
const run = (ports = {}, tokens = TOKENS) =>
  checkTrial({ domain: 'example.test', container: 'c', tokens }, { ...good, ...ports });
const failed = (results) => results.filter((r) => r.state === 'failed').map((r) => r.name);

test('all is well', async () => {
  const results = await run();
  assert.ok(results.length > 15);
  assert.deepEqual(new Set(results.map((r) => r.state)), new Set(['ok']));
});

test('without tokens the accounts are skipped, not passed', async () => {
  const results = await run({}, {});
  assert.equal(results.filter((r) => r.state === 'skipped').length, 2);
  assert.deepEqual(failed(results), []);
});

for (const [name, ports, expected] of [
  ['a wrong address', { addresses: async (h) => [h] }, /has the address/],
  ['an old certificate', { certificateEnd: async () => NOW + 86_400_000 }, /certificate/],
  [
    'an untrusted certificate',
    { certificateEnd: () => Promise.reject(Object.assign(new Error(), { code: 'SELF_SIGNED' })) },
    /certificate/,
  ],
  [
    'an open admin path, even if Synapse itself refuses it',
    {
      request: async (url, options) =>
        url.includes('/_synapse/admin/') ? { status: 401, body: null } : answer(url, options),
    },
    /_synapse\/admin/,
  ],
  [
    'an open internal path',
    {
      request: async (url, options) =>
        url.includes('/v1/internal/') ? { status: 401, body: null } : answer(url, options),
    },
    /v1\/internal/,
  ],
  [
    'another server name',
    { inContainer: async (_c, [command]) => (command === 'printenv' ? 'localhost' : '401') },
    /server name/,
  ],
  [
    'no way to the relay',
    {
      inContainer: async (_c, [command]) =>
        command === 'printenv' ? 'example.test' : 'unreachable',
    },
    /reaches the relay/,
  ],
  [
    'a messenger that is open to everyone',
    {
      request: async (url, options) =>
        options?.token ? { status: 200, body: { available: true } } : answer(url, options),
    },
    /not listed/,
  ],
]) {
  test(`finds ${name}`, async () => {
    const results = await run(ports);
    assert.equal(failed(results).length, 1);
    assert.match(failed(results)[0], expected);
    assert.doesNotMatch(JSON.stringify(results), /secret-/);
  });
}

test('everything down: every check fails by itself, and nothing is thrown', async () => {
  const down = () => Promise.reject(new Error('Command failed: docker exec secret-x'));
  const results = await run({
    addresses: down,
    certificateEnd: down,
    request: down,
    inContainer: down,
  });
  assert.equal(failed(results).length, results.length);
  assert.doesNotMatch(JSON.stringify(results), /secret-/);
});
