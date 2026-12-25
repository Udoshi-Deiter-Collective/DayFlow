import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';

export function makeValidTestEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    DAYFLOW_RELAY_BIND: '127.0.0.1',
    DAYFLOW_RELAY_PORT: '8787',
    DAYFLOW_PUBLIC_URL: 'http://127.0.0.1:8787',
    DAYFLOW_WEB_ORIGIN: 'http://127.0.0.1:5173',
    DAYFLOW_ALLOW_ORIGINS: 'http://127.0.0.1:5173,http://127.0.0.1:4173',
    DAYFLOW_TRUST_PROXY: '0',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgres://dayflow_app:app-secret-pass@127.0.0.1:5432/dayflow',
    REDIS_URL: 'redis://127.0.0.1:6379',
    SMTP_URL: 'smtp://127.0.0.1:1025',
    SMTP_FROM: 'DayFlow <no-reply@dayflow.local>',
    DAYFLOW_MASTER_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_TOKEN_HMAC_KEY: randomBytes(32).toString('base64'),
    DAYFLOW_JWT_PRIVATE_KEY: Buffer.from(pem, 'utf8').toString('base64'),
    ...overrides,
  };
}

/** `makeValidTestEnv` with the messenger switched on and completely configured. */
export function makeMessengerTestEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return makeValidTestEnv({
    DAYFLOW_MESSENGER_ENABLED: '1',
    DAYFLOW_MESSENGER_ACCOUNTS: 'everyone',
    DAYFLOW_MATRIX_SERVER_NAME: 'localhost',
    DAYFLOW_MATRIX_PUBLIC_URL: 'http://127.0.0.1:8008',
    DAYFLOW_MATRIX_INTERNAL_URL: 'http://127.0.0.1:8008',
    DAYFLOW_MATRIX_JWT_PRIVATE_KEY: Buffer.from(pem, 'utf8').toString('base64'),
    DAYFLOW_MATRIX_POLICY_SECRET: randomBytes(32).toString('base64url'),
    ...overrides,
  });
}

/** Minimal CBOR encoder for generating real ES256 WebAuthn registration & assertion payloads in tests. */
function cborUint(major: number, n: number): Buffer {
  const m = major << 5;
  if (n < 24) return Buffer.from([m | n]);
  if (n < 256) return Buffer.from([m | 24, n]);
  if (n < 65536) {
    const b = Buffer.alloc(3);
    b[0] = m | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  throw new Error('CBOR uint too large for test helper');
}

function cborInt(n: number): Buffer {
  return n >= 0 ? cborUint(0, n) : cborUint(1, -1 - n);
}

function cborBytes(buf: Buffer): Buffer {
  return Buffer.concat([cborUint(2, buf.length), buf]);
}

function cborText(str: string): Buffer {
  const buf = Buffer.from(str, 'utf8');
  return Buffer.concat([cborUint(3, buf.length), buf]);
}

function cborMap(entries: readonly (readonly [Buffer, Buffer])[]): Buffer {
  return Buffer.concat([cborUint(5, entries.length), ...entries.flat()]);
}

export function createVirtualPasskeyAuthenticator(rpId: string, origin: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x ?? '', 'base64url');
  const y = Buffer.from(jwk.y ?? '', 'base64url');
  const credId = randomBytes(16);
  const credIdB64Url = credId.toString('base64url');
  const rpIdHash = createHash('sha256').update(rpId, 'utf8').digest();

  // COSE EC2 P-256 key map: { 1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y }
  const cosePublicKey = cborMap([
    [cborInt(1), cborInt(2)],
    [cborInt(3), cborInt(-7)],
    [cborInt(-1), cborInt(1)],
    [cborInt(-2), cborBytes(x)],
    [cborInt(-3), cborBytes(y)],
  ]);

  return {
    credIdB64Url,

    createRegistrationResponse(challenge: string, initialCounter = 1) {
      const clientDataJSON = Buffer.from(
        JSON.stringify({ type: 'webauthn.create', challenge, origin, crossOrigin: false }),
        'utf8',
      );
      const flags = Buffer.from([0x45]); // UP (0x01) | UV (0x04) | AT (0x40)
      const signCount = Buffer.alloc(4);
      signCount.writeUInt32BE(initialCounter, 0);
      const aaguid = Buffer.alloc(16, 0);
      const credIdLen = Buffer.alloc(2);
      credIdLen.writeUInt16BE(credId.length, 0);
      const authData = Buffer.concat([
        rpIdHash,
        flags,
        signCount,
        aaguid,
        credIdLen,
        credId,
        cosePublicKey,
      ]);
      const attestationObject = cborMap([
        [cborText('fmt'), cborText('none')],
        [cborText('attStmt'), cborMap([])],
        [cborText('authData'), cborBytes(authData)],
      ]);

      return {
        id: credIdB64Url,
        rawId: credIdB64Url,
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          attestationObject: attestationObject.toString('base64url'),
          transports: ['internal'],
        },
        clientExtensionResults: {},
      };
    },

    createAuthenticationResponse(challenge: string, signCountValue: number, userVerified = true) {
      const clientDataJSON = Buffer.from(
        JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }),
        'utf8',
      );
      const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
      const flags = Buffer.from([userVerified ? 0x05 : 0x01]); // UP (0x01) | UV (0x04)
      const signCount = Buffer.alloc(4);
      signCount.writeUInt32BE(signCountValue, 0);
      const authenticatorData = Buffer.concat([rpIdHash, flags, signCount]);
      const signer = createSign('SHA256');
      signer.update(Buffer.concat([authenticatorData, clientDataHash]));
      const signature = signer.sign(privateKey);

      return {
        id: credIdB64Url,
        rawId: credIdB64Url,
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          authenticatorData: authenticatorData.toString('base64url'),
          signature: signature.toString('base64url'),
        },
        clientExtensionResults: {},
      };
    },
  };
}
