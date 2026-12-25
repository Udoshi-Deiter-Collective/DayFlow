import { expect, it } from 'vitest';

const FILES = import.meta.glob<string>(['../../**/*.{ts,tsx}', '!../../**/*.test.*'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const CALL =
  /\b(?:void|await|=>) signOut\(|authApi\.(?:logout|scheduleAccountDeletion|revokeDevice)\(/g;

it('every place that ends the sign-in or the account asks before', () => {
  const count = (text: string, what: RegExp): number => text.match(what)?.length ?? 0;
  const callers = Object.entries(FILES)
    .map(([path, text]) => [path, count(text, CALL), count(text, /asksBeforeSignOut\(/g)] as const)
    .filter(([, calls]) => calls > 0);
  // A new place has to call `asksBeforeSignOut` first. "Revoke" of another device needs no question.
  expect(callers.sort()).toEqual([
    ['../WorkspaceApp.tsx', 1, 1],
    ['../auth/AccountSecurityDialog.tsx', 4, 3],
    // "Sign out" and "Cancel sign-in" share one function.
    ['../auth/AuthShowcase.tsx', 1, 1],
    ['../state/authStore.tsx', 1, 0],
    // The question itself.
    ['./SignOutGuard.tsx', 4, 0],
    // D3 asks, and D1 offers it for another device only.
    ['./devicesPlace.ts', 1, 0],
  ]);
});
