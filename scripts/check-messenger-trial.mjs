#!/usr/bin/env node
/**
 * scripts/check-messenger-trial.mjs — looks whether everything for the messenger's trial is in place
 * (deploy/synapse/TRIAL.md). It reads and changes nothing, and prints no secret.
 *
 *   node scripts/check-messenger-trial.mjs [--domain dayflow.my] [--container dayflow-synapse-1]
 *
 * With the access tokens of two signed-in accounts it also checks the list of accounts:
 *   DAYFLOW_TRIAL_TOKEN_LISTED, DAYFLOW_TRIAL_TOKEN_UNLISTED
 */

import { execFile } from 'node:child_process';
import { resolve4 } from 'node:dns/promises';
import { realpathSync } from 'node:fs';
import { connect } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const TIMEOUT_MS = 10_000;
const DAYS_LEFT = 14;
const DAY_MS = 86_400_000;

/** Must be refused by Apache itself: any other answer means that the request came through. */
const CLOSED_MATRIX_PATHS = [
  '/_matrix/client/v3/login',
  '/_matrix/client/v3/register',
  '/_matrix/federation/v1/version',
  '/_matrix/key/v2/server',
  '/_synapse/admin/v1/server_version',
  '/_synapse/dayflow/shared_rooms',
  '/_synapse/dayflow/group_people',
];

/** Runs in Synapse's container. Without the secret, a working way ends with 401 at the relay. */
const ASK_POLICY = `
import os, urllib.error, urllib.request
request = urllib.request.Request(os.environ["SYNAPSE_POLICY_URL"], b"{}", {"Content-Type": "application/json"})
try:
    print(urllib.request.urlopen(request, timeout=5).status)
except urllib.error.HTTPError as error:
    print(error.code)
except OSError:
    print("unreachable")
`;

const realPorts = {
  now: Date.now,
  addresses: (host) => resolve4(host),
  /** Rejects if the certificate is not trusted or is for another name. */
  certificateEnd: (host) =>
    new Promise((resolve, reject) => {
      const socket = connect({ host, port: 443, servername: host, timeout: TIMEOUT_MS }, () => {
        resolve(Date.parse(socket.getPeerCertificate().valid_to));
        socket.end();
      });
      socket.on('timeout', () => socket.destroy(new Error('no answer')));
      socket.on('error', reject);
    }),
  request: async (url, { method = 'GET', token } = {}) => {
    const headers = token === undefined ? {} : { authorization: `Bearer ${token}` };
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const response = await fetch(url, { method, headers, signal, redirect: 'manual' });
    return { status: response.status, body: await response.json().catch(() => null) };
  },
  inContainer: async (container, command) =>
    (await promisify(execFile)('docker', ['exec', container, ...command])).stdout.trim(),
};

/** Each check answers with null if all is well, or with what is wrong. */
export async function checkTrial({ domain, container, tokens }, ports = realPorts) {
  const matrix = `matrix.${domain}`;
  const www = `www.${domain}`;
  const statusOf = async (url, options) => (await ports.request(url, options)).status;
  const expectStatus = async (expected, url, options) => {
    const status = await statusOf(url, options);
    return status === expected ? null : `answered ${status} instead of ${expected}`;
  };
  const available = async (token, expected) => {
    const { status, body } = await ports.request(`https://${www}/v1/messenger/status`, { token });
    if (status !== 200) return `answered ${status}; is the token still valid?`;
    return body?.available === expected ? null : `available is ${body?.available}`;
  };

  const checks = [
    [
      `${matrix} has the address of ${www}`,
      async () => {
        const [a, b] = await Promise.all([ports.addresses(matrix), ports.addresses(www)]);
        return a.some((address) => b.includes(address)) ? null : 'another address';
      },
    ],
    [
      `certificate of ${matrix}`,
      async () => {
        const days = Math.floor(((await ports.certificateEnd(matrix)) - ports.now()) / DAY_MS);
        return days >= DAYS_LEFT ? null : `ends in ${days} days`;
      },
    ],
    [
      'Synapse answers the public',
      () => expectStatus(200, `https://${matrix}/_matrix/client/versions`),
    ],
    ...CLOSED_MATRIX_PATHS.map((path) => [
      `closed: ${matrix}${path}`,
      () => expectStatus(403, `https://${matrix}${path}`),
    ]),
    [
      `closed: ${www}/v1/internal/`,
      () => expectStatus(403, `https://${www}/v1/internal/messenger/policy`, { method: 'POST' }),
    ],
    ['the site opens /messages', () => expectStatus(200, `https://${www}/messages`)],
    ['the relay answers the public', () => expectStatus(401, `https://${www}/v1/messenger/status`)],
    [
      `server name is ${domain}`,
      async () => {
        const name = await ports.inContainer(container, ['printenv', 'DAYFLOW_MATRIX_SERVER_NAME']);
        return name === domain ? null : `it is ${name}. STOP: it cannot be changed later`;
      },
    ],
    [
      'Synapse reaches the relay for its questions',
      async () => {
        const answer = await ports.inContainer(container, ['python', '-c', ASK_POLICY]);
        if (answer === '401') return null;
        return answer === '404' ? 'the messenger is off in the relay' : `answer: ${answer}`;
      },
    ],
    [
      'a listed account has the messenger',
      tokens.listed ? () => available(tokens.listed, true) : null,
    ],
    [
      'an account that is not listed does not',
      tokens.unlisted ? () => available(tokens.unlisted, false) : null,
    ],
  ];

  const results = [];
  for (const [name, check] of checks) {
    if (check === null) {
      results.push({ name, state: 'skipped', problem: 'no token given' });
      continue;
    }
    // Messages of a failed `docker exec` would repeat the whole command, so only the code is kept.
    const problem = await check().catch((error) => error.cause?.code ?? error.code ?? 'no answer');
    results.push({ name, state: problem === null ? 'ok' : 'failed', problem });
  }
  return results;
}

async function main() {
  const { values } = parseArgs({
    options: {
      domain: { type: 'string', default: 'dayflow.my' },
      container: { type: 'string', default: 'dayflow-synapse-1' },
    },
  });
  const tokens = {
    listed: process.env.DAYFLOW_TRIAL_TOKEN_LISTED,
    unlisted: process.env.DAYFLOW_TRIAL_TOKEN_UNLISTED,
  };
  const results = await checkTrial({ ...values, tokens });
  for (const { name, state, problem } of results) {
    console.log(`${state.padEnd(7)} ${name}${problem === null ? '' : ` (${problem})`}`);
  }
  if (results.some(({ state }) => state === 'failed')) process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
