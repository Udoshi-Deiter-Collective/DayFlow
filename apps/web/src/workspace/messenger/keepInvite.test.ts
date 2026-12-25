import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => void vi.unstubAllGlobals());

it('takes the secret out of the address at once, also when a link is opened in the same tab', async () => {
  const seen: string[] = [];
  const location = { hash: '#invite=first', pathname: '/messages', search: '?a=1' };
  let held: string | null = null;
  let onHash = (): void => undefined;
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', {
    replaceState: (_state: unknown, _title: string, url: string) => {
      seen.push(`address ${url}`);
      location.hash = '';
    },
  });
  vi.stubGlobal('sessionStorage', {
    getItem: () => held,
    setItem: (key: string, value: string) => {
      held = value;
      seen.push(`${key} ${value}`);
    },
  });
  vi.stubGlobal('addEventListener', (_name: string, listener: () => void) => {
    onHash = listener;
  });
  await import('./keepInvite');
  // A sign-in through Google comes back to the start page.
  location.hash = '#welcome?oauth=ok';
  onHash();
  location.hash = '#invite=second';
  onHash();
  location.hash = '#saved';
  onHash();
  held = null;
  location.hash = '#welcome?oauth=ok';
  onHash();
  expect(seen).toEqual([
    'address /messages?a=1',
    'dayflow-invite first',
    'address /messages#welcome?oauth=ok',
    'address /messages?a=1',
    'dayflow-invite second',
  ]);
});
