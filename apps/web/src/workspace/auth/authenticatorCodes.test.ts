import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import {
  checkEntry,
  closingTime,
  ENTRY_PROBLEMS,
  groupKey,
  qrCode,
  recoveryFile,
} from './authenticatorCodes';

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const CODES = ['ABCD-2345', '2345-6789', 'WXYZ-9876'];
const uriFor = (email: string): string =>
  `otpauth://totp/${encodeURIComponent(`DayFlow:${email}`)}?secret=${SECRET}&issuer=DayFlow&algorithm=SHA1&digits=6&period=30`;

/** Draw the path as the browser does, four pixels for each module, and read it. */
const read = ({ size, path }: ReturnType<typeof qrCode>): string | undefined => {
  const scale = 4;
  const width = size * scale;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  for (const [, x, y, length] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let py = Number(y) * scale; py < (Number(y) + 1) * scale; py += 1) {
      const row = py * width;
      for (let px = Number(x) * scale; px < (Number(x) + Number(length)) * scale; px += 1) {
        pixels.fill(0, (row + px) * 4, (row + px) * 4 + 3);
      }
    }
  }
  return jsQR(pixels, width, width)?.data;
};

describe('qrCode', () => {
  it.each(['a@b.co', 'owner@example.com', `${'long.name+tag'.repeat(5)}@mail.example.org`])(
    'holds exactly the address from the relay for %s',
    (email) => {
      expect(read(qrCode(uriFor(email)))).toBe(uriFor(email));
    },
  );

  it('keeps four empty modules on every side', () => {
    const { size, path } = qrCode(uriFor('owner@example.com'));
    const runs = [...path.matchAll(/M(\d+) (\d+)h(\d+)/g)].map((m) => m.slice(1).map(Number));
    expect(Math.min(...runs.map(([x = 0]) => x))).toBe(4);
    expect(Math.min(...runs.map(([, y = 0]) => y))).toBe(4);
    expect(Math.max(...runs.map(([x = 0, , length = 0]) => x + length))).toBe(size - 4);
  });
});

describe('checkEntry', () => {
  const check = (entry: string) => checkEntry(entry, { secret: SECRET, recoveryCodes: CODES });

  it.each(['123456', ' 123 456 ', '123-456', '234567'])('accepts the code %j', (entry) => {
    expect(check(entry)).toEqual({ code: entry.replace(/\D/g, '') });
  });
  it.each(['ABCD-2345', 'abcd2345', '2345-6789', 'QRST-5678'])(
    'sees the recovery code %j, also one from the app in use now',
    (entry) => expect(check(entry)).toEqual({ problem: ENTRY_PROBLEMS.recoveryCode }),
  );
  it.each([SECRET, groupKey(SECRET), SECRET.toLowerCase(), 'JBSW Y3DP', uriFor('a@b.co')])(
    'sees the setup key in %j',
    (entry) => expect(check(entry)).toEqual({ problem: ENTRY_PROBLEMS.setupKey }),
  );
  it.each(['', '12345', '1234567', 'hello', '12345a'])('asks for six digits after %j', (entry) => {
    expect(check(entry)).toEqual({ problem: ENTRY_PROBLEMS.notSixDigits });
  });
});

it('shows the key in groups of four', () => {
  expect(groupKey('JBSWY3DPEH')).toBe('JBSW Y3DP EH');
});

it('takes 15 minutes when the relay does not say how long a setup stays open', () => {
  expect(closingTime({}, 1000)).toBe(901_000);
  expect(closingTime({ expiresInSeconds: 60 }, 1000)).toBe(61_000);
});

it('puts no account and no setup key into the file with recovery codes', () => {
  const text = recoveryFile(CODES);
  for (const code of CODES) expect(text).toContain(code);
  expect(text).not.toMatch(/@|otpauth|secret/i);
});

it('uses no technical name in a message', () => {
  expect(Object.values(ENTRY_PROBLEMS).join(' ')).not.toMatch(/totp/i);
});
