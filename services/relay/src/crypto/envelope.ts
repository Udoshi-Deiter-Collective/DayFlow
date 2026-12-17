import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const ENVELOPE_VERSION = 0x01;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DEK_BYTES = 32;

function assertKeyLength(key: Buffer, label: string): void {
  if (key.length < 32) {
    throw new Error(`${label} must be at least 32 bytes`);
  }
}

function key32(key: Buffer): Buffer {
  return key.length === 32 ? key : key.subarray(0, 32);
}

/** Generate a fresh 256-bit per-account Data Encryption Key (DEK). */
export function generateDek(): Buffer {
  return randomBytes(DEK_BYTES);
}

/** Wrap a per-account DEK using WIDGETHUB_MASTER_KEY with AES-256-GCM. */
export function wrapDek(masterKey: Buffer, dek: Buffer, accountId: string): Buffer {
  assertKeyLength(masterKey, 'masterKey');
  assertKeyLength(dek, 'dek');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key32(masterKey), iv);
  cipher.setAAD(Buffer.from(`dek:${accountId}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(dek), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([ENVELOPE_VERSION]), iv, tag, encrypted]);
}

/** Unwrap a per-account DEK using WIDGETHUB_MASTER_KEY. Fails on tampering or wrong accountId. */
export function unwrapDek(masterKey: Buffer, wrapped: Buffer, accountId: string): Buffer {
  assertKeyLength(masterKey, 'masterKey');
  const headerLen = 1 + IV_BYTES + TAG_BYTES;
  if (wrapped.length <= headerLen || wrapped[0] !== ENVELOPE_VERSION) {
    throw new Error('Invalid wrapped DEK envelope');
  }
  const iv = wrapped.subarray(1, 1 + IV_BYTES);
  const tag = wrapped.subarray(1 + IV_BYTES, headerLen);
  const ciphertext = wrapped.subarray(headerLen);
  const decipher = createDecipheriv('aes-256-gcm', key32(masterKey), iv);
  decipher.setAAD(Buffer.from(`dek:${accountId}`, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/** Encrypt sensitive per-account secret material (e.g. TOTP seed) bound to accountId + purpose. */
export function encryptSecret(
  dek: Buffer,
  plaintext: Buffer,
  accountId: string,
  purpose: string,
): Buffer {
  assertKeyLength(dek, 'dek');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key32(dek), iv);
  cipher.setAAD(Buffer.from(`${purpose}:${accountId}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([ENVELOPE_VERSION]), iv, tag, encrypted]);
}

export function decryptSecret(
  dek: Buffer,
  envelope: Buffer,
  accountId: string,
  purpose: string,
): Buffer {
  assertKeyLength(dek, 'dek');
  const headerLen = 1 + IV_BYTES + TAG_BYTES;
  if (envelope.length <= headerLen || envelope[0] !== ENVELOPE_VERSION) {
    throw new Error('Invalid encrypted secret envelope');
  }
  const iv = envelope.subarray(1, 1 + IV_BYTES);
  const tag = envelope.subarray(1 + IV_BYTES, headerLen);
  const ciphertext = envelope.subarray(headerLen);
  const decipher = createDecipheriv('aes-256-gcm', key32(dek), iv);
  decipher.setAAD(Buffer.from(`${purpose}:${accountId}`, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/** Keyed HMAC-SHA256 digest for storing refresh tokens, OTPs, and recovery codes safely. */
export function hmacDigest(hmacKey: Buffer, value: string): string {
  assertKeyLength(hmacKey, 'hmacKey');
  return createHmac('sha256', hmacKey).update(value, 'utf8').digest('hex');
}

/** Constant-time comparison for hex digests. */
export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}
