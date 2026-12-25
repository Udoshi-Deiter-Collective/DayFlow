import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => void vi.unstubAllGlobals());

it('takes the secret out of the address at once, also when a link is opened in the same tab', async () => {
  const seen: string[] = [];
  const location = { hash: '#invite=first', pathname: '/messages', search: '?a=1' };
  let onHash = (): void => undefined;
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', {
    replaceState: (_state: unknown, _title: string, url: string) => {
      seen.push(`address ${url}`);
      location.hash = '';
    },
  });
  vi.stubGlobal('sessionStorage', {
    setItem: (key: string, value: string) => void seen.push(`${key} ${value}`),
  });
  vi.stubGlobal('addEventListener', (_name: string, listener: () => void) => {
    onHash = listener;
  });
  await import('./keepInvite');
  location.hash = '#invite=second';
  onHash();
  location.hash = '#saved';
  onHash();
  expect(seen).toEqual([
    'address /messages?a=1',
    'dayflow-invite first',
    'address /messages?a=1',
    'dayflow-invite second',
  ]);
});
