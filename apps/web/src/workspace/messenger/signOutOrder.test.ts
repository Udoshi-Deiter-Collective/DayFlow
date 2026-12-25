import { expect, it } from 'vitest';
import {
  resumeSignOut,
  runSignOut,
  type SignInAnswer,
  type SignOutResult,
  type SignOutSteps,
} from './signOutOrder';

type Step = 'mark' | 'mark certain' | 'unmark' | 'pause' | 'go on' | 'end' | 'ask' | 'wipe';

/** The browser, the relay and what is left after each step. `failing` steps reject. */
function world(options: {
  /** `lost`: it worked, but no answer came. */
  readonly logout?: 'works' | 'refused' | 'lost' | 'never arrived';
  readonly answers?: boolean;
  readonly failing?: readonly Step[];
}) {
  const { logout = 'works', answers = true, failing = [] } = options;
  const did: Step[] = [];
  const state = { mark: null as 'open' | 'certain' | null, hasMessages: true, isLive: true };
  const step = (name: Step, act: () => void): Promise<void> => {
    did.push(name);
    if (failing.includes(name)) return Promise.reject(new Error(name));
    act();
    return Promise.resolve();
  };
  const steps: SignOutSteps = {
    mark: (isCertain) =>
      step(isCertain ? 'mark certain' : 'mark', () => {
        state.mark = isCertain ? 'certain' : 'open';
      }),
    unmark: () =>
      step('unmark', () => {
        state.mark = null;
      }),
    pauseSending: (isPaused) => void did.push(isPaused ? 'pause' : 'go on'),
    end: async (whenEnded) => {
      did.push('end');
      if (logout === 'works' || logout === 'lost') state.isLive = false;
      if (logout !== 'works') return false;
      await whenEnded();
      return true;
    },
    ask: async (): Promise<SignInAnswer> => {
      did.push('ask');
      if (!answers) return 'no_answer';
      return state.isLive ? 'live' : 'ended';
    },
    wipe: () =>
      step('wipe', () => {
        state.hasMessages = false;
      }),
  };
  return { did, state, steps };
}
const kept = { hasMessages: true };
const gone = { hasMessages: false, mark: null, isLive: false };

it('deletes only after the sign-out has worked', async () => {
  const { did, state, steps } = world({});
  expect(await runSignOut(steps)).toBe('done');
  expect(did).toEqual(['mark', 'pause', 'end', 'mark certain', 'wipe', 'unmark']);
  expect(state).toEqual(gone);
});

it.each<[string, Parameters<typeof world>[0], SignOutResult, object]>([
  ['refused', { logout: 'refused' }, 'failed', { ...kept, mark: null, isLive: true }],
  ['never arrived', { logout: 'never arrived' }, 'failed', { ...kept, mark: null, isLive: true }],
  ['lost answer', { logout: 'lost' }, 'done', gone],
  ['no answer at all', { logout: 'lost', answers: false }, 'failed', { ...kept, mark: 'open' }],
  ['a copy left', { failing: ['wipe'] }, 'copy_left', { ...kept, mark: 'certain', isLive: false }],
  ['the mark stays', { failing: ['unmark'] }, 'copy_left', { hasMessages: false, mark: 'certain' }],
  ['no second mark', { failing: ['mark certain'] }, 'done', gone],
])('%s', async (_name, options, result, state) => {
  const run = world(options);
  expect(await runSignOut(run.steps)).toBe(result);
  expect(run.state).toMatchObject(state);
  // Whoever is still signed in can write again.
  expect(run.did.includes('go on')).toBe(run.state.isLive);
});

it('changes nothing if not even the mark can be written', async () => {
  const { did, steps } = world({ failing: ['mark'] });
  await expect(runSignOut(steps)).rejects.toThrow();
  expect(did).toEqual(['mark']);
});

it('counts a question that fails as no answer', async () => {
  const { state, steps } = world({});
  const ask = () => Promise.reject(new Error('broken'));
  expect(await resumeSignOut({ ...steps, ask })).toBe('failed');
  expect(state.hasMessages).toBe(true);
});
