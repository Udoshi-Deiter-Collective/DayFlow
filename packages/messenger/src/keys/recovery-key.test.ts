import { encodeRecoveryKey } from 'matrix-js-sdk/lib/crypto-api/recovery-key.js';
import { describe, expect, it } from 'vitest';
import { confirmedKey, prepareKey, readKeyText } from './recovery-key.js';

const bytes = Uint8Array.from({ length: 32 }, (_, i) => i * 7);
const text = encodeRecoveryKey(bytes) ?? '';
const prepare = () =>
  prepareKey({
    createRecoveryKeyFromPassphrase: async () => ({ privateKey: bytes, encodedPrivateKey: text }),
  });

describe('a new recovery key', () => {
  it('has 12 groups of 4, and the last two confirm it', async () => {
    const draft = await prepare();
    const groups = draft.text.split(' ');
    expect(groups.map((g) => g.length)).toEqual(Array(12).fill(4));
    const end = groups.slice(-2);
    expect(confirmedKey(draft.prepared)).toBeNull();
    expect(draft.confirms(groups.slice(0, 2).join(''))).toBe(false);
    expect(draft.confirms(end.join('').toLowerCase())).toBe(false);
    expect(confirmedKey(draft.prepared)).toBeNull();
    expect(draft.confirms(end.join(''))).toBe(true);
    expect(draft.confirms(` ${end.join(' ')}\n`)).toBe(true);
    expect(confirmedKey(draft.prepared)).toEqual(bytes);
  });

  it('is not in anything that prints the prepared key', async () => {
    const { prepared } = await prepare();
    const printed = `${JSON.stringify({ prepared })} ${prepared} ${Object.values(prepared)}`;
    for (const group of text.split(' ')) expect(printed).not.toContain(group);
    expect(confirmedKey({ kind: 'prepared_key' })).toBeNull();
  });
});

describe('a typed recovery key', () => {
  it('may have any spaces', () => {
    const typed = `\n ${text.replace(/ /g, '')}  `;
    expect(readKeyText(typed)).toEqual({ kind: 'key', bytes });
    expect(readKeyText(text.replace(/ /g, '\n'))).toEqual({ kind: 'key', bytes });
  });

  it.each([
    ['too short', text.slice(0, -1), { kind: 'length', found: 47 }],
    ['empty', '', { kind: 'length', found: 0 }],
    ['one other character', text.replace(/.$/, text.endsWith('a') ? 'b' : 'a'), { kind: 'typo' }],
    ['a character that no key has', text.replace(/.$/, '0'), { kind: 'typo' }],
    ['the sync code', 'ABCDE FGHJK LMNPQ RSTUV WXYZ2 34567', { kind: 'sync_code' }],
    ['the sync code with lines', 'ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2-34567', { kind: 'sync_code' }],
  ])('%s', (_name, typed, problem) => {
    expect(readKeyText(typed)).toEqual({ kind: 'problem', problem });
  });
});
