#!/usr/bin/env node
/**
 * scripts/messenger-keys.mjs — prints a complete set of messenger settings for a new installation.
 *
 * The output holds secrets. Append it to a private file and never to a terminal log:
 *   (umask 077; node scripts/messenger-keys.mjs >> .env)
 *
 * Run it once per installation. New SYNAPSE_* secrets do not match an existing Synapse database.
 */

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const secret = () => randomBytes(32).toString('base64url');
const base64Pem = (key, type) =>
  Buffer.from(key.export({ type, format: 'pem' }), 'utf8').toString('base64');

export function generateMessengerEnv() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    DAYFLOW_MATRIX_SERVER_NAME: 'localhost',
    DAYFLOW_MATRIX_PUBLIC_URL: 'http://127.0.0.1:8008',
    DAYFLOW_MATRIX_INTERNAL_URL: 'http://127.0.0.1:8008',
    DAYFLOW_MATRIX_JWT_PRIVATE_KEY: base64Pem(privateKey, 'pkcs8'),
    DAYFLOW_MATRIX_POLICY_SECRET: secret(),
    SYNAPSE_DB_PASSWORD: secret(),
    // Synapse only checks signatures, so it never sees the private key.
    SYNAPSE_JWT_PUBLIC_KEY: base64Pem(publicKey, 'spki'),
    SYNAPSE_MACAROON_SECRET: secret(),
    SYNAPSE_FORM_SECRET: secret(),
    DAYFLOW_LIVEKIT_API_KEY: `df${randomBytes(9).toString('hex')}`,
    DAYFLOW_LIVEKIT_API_SECRET: secret(),
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [name, value] of Object.entries(generateMessengerEnv())) {
    process.stdout.write(`${name}=${value}\n`);
  }
}
