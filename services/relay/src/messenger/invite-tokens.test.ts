import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { inviteTokenHmac, newCode, newLinkToken, readInviteToken } from './invite-tokens.js';

describe('invite tokens', () => {
  it('for links are 32 random bytes', () => {
    const tokens = Array.from({ length: 100 }, newLinkToken);
    expect(new Set(tokens).size).toBe(100);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
      expect(readInviteToken(token)).toBe(token);
    }
  });

  it('for codes use every character about equally often', () => {
    const codes = Array.from({ length: 6400 }, newCode);
    for (const code of codes) {
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    }
    const counts = new Map<string, number>();
    for (const c of codes.join('').replaceAll('-', '')) counts.set(c, (counts.get(c) ?? 0) + 1);
    expect(counts.size).toBe(32);
    // 2000 are expected of each, with a standard deviation of 44.
    for (const count of counts.values()) expect(Math.abs(count - 2000)).toBeLessThan(400);
  });

  it.each([
    'A1B0C-DEFGH',
    'a1b0cdefgh',
    ' a1b0c defgh\n',
    'A-1-B-0-C-D-E-F-G-H',
    'aIbOc-dEfGh',
    'alboc-defgh',
  ])('read the code %j however it is typed', (typed) => {
    expect(readInviteToken(typed)).toBe('A1B0CDEFGH');
  });

  it.each([
    ['nothing', ''],
    ['blanks', '  '],
    ['separators', '-----'],
    ['a short code', 'A1B0C-DEFG'],
    ['a long code', 'A1B0C-DEFGHJ'],
    ['a letter that no code has', 'U1B0C-DEFGH'],
    ['a letter that only looks right in capitals', 'ſ1B0C-DEFGH'],
    ['a short link token', 'a'.repeat(42)],
    ['a long link token', 'a'.repeat(44)],
    ['a link token in plain base64', `${'a'.repeat(42)}+`],
    ['a very long text', 'a'.repeat(60_000)],
    ['a null character', 'A1B0C\0DEFGH'],
  ])('refuse %s', (_name, raw) => {
    expect(readInviteToken(raw)).toBeNull();
  });

  it('are stored under a key, apart from other uses of that key', () => {
    const key = randomBytes(32);
    const token = newLinkToken();
    const digest = inviteTokenHmac(key, token);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(inviteTokenHmac(key, token)).toBe(digest);
    expect(inviteTokenHmac(randomBytes(32), token)).not.toBe(digest);
    expect(inviteTokenHmac(key, newLinkToken())).not.toBe(digest);
  });
});
