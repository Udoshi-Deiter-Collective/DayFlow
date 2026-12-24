import { randomBytes } from 'node:crypto';
import { hmacDigest } from '../crypto/envelope.js';
import { generateOpaqueToken } from '../crypto/tokens.js';

/** Crockford's base32: no I, L, O or U, so that a code survives being read out. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 10;
const LINK_BYTES = 32;

const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const CODE_AS_TYPED = /^[0-9A-Za-z\s-]+$/;
const CODE = new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`);

export const newLinkToken = (): string => generateOpaqueToken(LINK_BYTES);

/** 50 random bits, as XXXXX-XXXXX. */
export function newCode(): string {
  // 32 divides 256, so the remainder favors no character.
  const code = [...randomBytes(CODE_LENGTH)]
    .map((byte) => ALPHABET[byte % ALPHABET.length])
    .join('');
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

/** The one spelling of a link token or code, or null if it cannot be either. */
export function readInviteToken(raw: string): string | null {
  const token = raw.trim();
  if (LINK_TOKEN.test(token)) return token;
  if (!CODE_AS_TYPED.test(token)) return null;
  const code = token.replace(/[\s-]/g, '').toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0');
  return CODE.test(code) ? code : null;
}

/** What the database holds instead of the token. Expects the spelling of `readInviteToken`. */
export const inviteTokenHmac = (key: Buffer, token: string): string =>
  hmacDigest(key, `messenger-invite:${token}`);
