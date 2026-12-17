import { randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Generate a 26-character Crockford Base32 ULID (48-bit ms timestamp + 80-bit CSPRNG). */
export function newUlid(nowMs: number = Date.now()): string {
  let ts = Math.max(0, Math.floor(nowMs));
  const timeChars = new Array<string>(10);
  for (let i = 9; i >= 0; i -= 1) {
    timeChars[i] = CROCKFORD[ts % 32] ?? '0';
    ts = Math.floor(ts / 32);
  }

  const rand = randomBytes(10); // 80 bits = 16 Crockford 5-bit symbols
  const randChars = new Array<string>(16);
  let bitBuffer = 0;
  let bitsInBuffer = 0;
  let outIdx = 0;
  for (const byte of rand) {
    bitBuffer = (bitBuffer << 8) | byte;
    bitsInBuffer += 8;
    while (bitsInBuffer >= 5 && outIdx < 16) {
      bitsInBuffer -= 5;
      randChars[outIdx] = CROCKFORD[(bitBuffer >> bitsInBuffer) & 0x1f] ?? '0';
      outIdx += 1;
    }
  }
  return `${timeChars.join('')}${randChars.join('')}`;
}
