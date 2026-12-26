/**
 * A throwaway Synapse with the policy module, and the relay settings and stores that go with it, for
 * the end-to-end tests. Its containers carry the name of the run, never the `dayflow` project's.
 */
import { createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { join } from 'node:path';

const SYNAPSE =
  'matrixdotorg/synapse:v1.167.1@sha256:7349ce7195d8154b9aa1ba683cbae695d94b8eae172819bd3b372b94f2eb0550';
const secret = () => randomBytes(32).toString('base64url');
const b64 = (text) => Buffer.from(text).toString('base64');

/**
 * The path rules of the production proxy, read from its Apache file: the last section that matches
 * a path decides, and nothing matching means refused.
 */
export function publicProxy({ root, target, port }) {
  const rules = [
    ...readFileSync(join(root, 'deploy/apache/matrix.dayflow.my.conf.example'), 'utf8').matchAll(
      /<LocationMatch "([^"]+)">\s*Require all (granted|denied)/g,
    ),
  ].map(([, pattern, verdict]) => ({
    pattern: new RegExp(pattern),
    isOpen: verdict === 'granted',
  }));
  if (rules.length === 0) throw new Error('No path rules found in the proxy file');
  const refused = new Set();
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://proxy').pathname);
    if (!rules.findLast(({ pattern }) => pattern.test(path))?.isOpen) {
      refused.add(path);
      res.writeHead(403).end();
      return;
    }
    const onward = request(
      `${target}${req.url}`,
      { method: req.method, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      },
    );
    onward.on('error', () => res.destroy());
    res.on('close', () => onward.destroy());
    req.pipe(onward);
  });
  return {
    refused,
    url: `http://127.0.0.1:${port}`,
    listen: () => new Promise((done) => server.listen(port, '127.0.0.1', done)),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** `relay` is the settings for loadConfig; `start` runs Synapse once the relay listens. */
export function matrixStack({ root, run, synapsePort, publicUrl, container, docker, until }) {
  const url = `http://127.0.0.1:${synapsePort}`;
  const databasePassword = secret();
  const policySecret = secret();
  const key = generateKeyPairSync('ed25519').privateKey;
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
    { POSTGRES_PASSWORD: databasePassword },
  );

  return {
    url,
    policySecret,
    relay: {
      DAYFLOW_MESSENGER_ENABLED: '1',
      DAYFLOW_MESSENGER_ACCOUNTS: 'everyone',
      DAYFLOW_MATRIX_SERVER_NAME: 'localhost',
      DAYFLOW_MATRIX_PUBLIC_URL: publicUrl ?? url,
      DAYFLOW_MATRIX_INTERNAL_URL: url,
      DAYFLOW_MATRIX_JWT_PRIVATE_KEY: b64(key.export({ type: 'pkcs8', format: 'pem' })),
      DAYFLOW_MATRIX_POLICY_SECRET: policySecret,
      DAYFLOW_MATRIX_OPEN_DIRECTORY: '1',
      DAYFLOW_MATRIX_PLAINTEXT: '1',
    },

    /** The stores of the messenger, for buildServer. */
    async stores({ relayDist, pool, safety }) {
      const messenger = (name) => relayDist(`messenger/${name}.js`);
      return {
        messengerStore: (await messenger('postgres-store')).createPostgresMessengerStore(pool),
        safetyStore: (await messenger('postgres-safety-store')).createPostgresSafetyStore(
          pool,
          safety,
        ),
        reportStore: (await messenger('report-store')).createPostgresReportStore(pool, safety),
        resetStore: (await messenger('postgres-reset-store')).createPostgresResetStore(pool),
        pushStore: (await messenger('push-store')).createPostgresPushStore(pool),
        lifecycleStore: (await messenger('lifecycle-store')).createPostgresLifecycleStore(pool),
        openDirectory: (await messenger('open-directory')).createPostgresOpenDirectory(pool),
        enableMessengerWorker: true,
      };
    },

    /** Returns the name of the Synapse container. */
    async start(relayPort) {
      // Both on Docker's default bridge, whose containers may reach the host also behind a
      // firewall. It has no names, and Synapse's HTTP client does not read /etc/hosts, so:
      // addresses.
      const inspect = (field) =>
        docker([
          'inspect',
          `${run}-synapse-pg`,
          '-f',
          `{{.NetworkSettings.Networks.bridge.${field}}}`,
        ]).trim();
      const synapse = `${run}-synapse`;
      container(
        synapse,
        [
          '--add-host',
          `synapse-postgres:${inspect('IPAddress')}`,
          '-p',
          `127.0.0.1:${synapsePort}:8008`,
          '-v',
          `${join(root, 'deploy/synapse')}:/opt/dayflow-src:ro`,
          '--entrypoint',
          'python',
          SYNAPSE,
          '/opt/dayflow-src/entrypoint.py',
        ],
        {
          DAYFLOW_MATRIX_SERVER_NAME: 'localhost',
          DAYFLOW_MATRIX_PUBLIC_URL: publicUrl ?? url,
          DAYFLOW_MATRIX_POLICY_SECRET: policySecret,
          DAYFLOW_MATRIX_PLAINTEXT: '1',
          SYNAPSE_POLICY_URL: `http://${inspect('Gateway')}:${relayPort}/v1/internal/messenger/policy`,
          SYNAPSE_DB_PASSWORD: databasePassword,
          SYNAPSE_JWT_PUBLIC_KEY: b64(createPublicKey(key).export({ type: 'spki', format: 'pem' })),
          SYNAPSE_MACAROON_SECRET: secret(),
          SYNAPSE_FORM_SECRET: secret(),
        },
      );
      await until('Synapse', async () => (await fetch(`${url}/health`)).ok);
      return synapse;
    },
  };
}
