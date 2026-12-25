import { beforeEach, expect, it, vi } from 'vitest';
import { forgetInvite, heldInvite, inviteLink, readInvite, spelledCode } from './inviteLink';

const TOKEN = `${'aB3_-'.repeat(8)}xyz`;
const held = new Map<string, string>();
beforeEach(() => {
  held.clear();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  });
  vi.stubGlobal('location', { origin: 'https://x.test', pathname: '/messages' });
});

it('reads a pasted link and a typed code', () => {
  expect(readInvite(` ${inviteLink(TOKEN)}\n`)).toBe(TOKEN);
  expect(readInvite(TOKEN)).toBe(TOKEN);
  expect(readInvite(`Here it is: ${inviteLink(TOKEN)}`)).toBe(TOKEN);
  for (const typed of ['7K2QF-M9XR4', '7k2qf m9xr4', ' 7k2q fm9x r4 ', '7K2QFM9XR4']) {
    expect(readInvite(typed)).toBe('7K2QFM9XR4');
  }
  expect(readInvite('oil00-00000')).toBe('0110000000');
  for (const wrong of ['', 'hello', '7K2QF-M9XRU', `${TOKEN}x`])
    expect(readInvite(wrong)).toBeNull();
});

it('keeps the secret behind the #', () => {
  expect(new URL(inviteLink(TOKEN)).pathname).toBe('/messages');
  expect(new URL(inviteLink(TOKEN)).hash).toBe(`#invite=${TOKEN}`);
});

it('gives the invite of a tab only to the first account that saw it', () => {
  expect(heldInvite('a')).toBeNull();
  held.set('dayflow-invite', 'one');
  expect(heldInvite('a')).toBe('one');
  expect(heldInvite('a')).toBe('one');
  expect(heldInvite('b')).toBeNull();
  expect(held.size).toBe(0);
  // Another link, opened after the first account has left.
  held.set('dayflow-invite', 'one');
  heldInvite('a');
  held.set('dayflow-invite', 'two');
  expect(heldInvite('b')).toBe('two');
  forgetInvite();
  expect(held.size).toBe(0);
});

it('spells a code', () => {
  expect(spelledCode('7K2QF-M9XR4')).toBe('7 K 2 Q F, M 9 X R 4');
});
