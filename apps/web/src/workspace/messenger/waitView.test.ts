import { describe, expect, it } from 'vitest';
import { type ConsequenceFacts, consequences } from './consequences';
import type { Choice, IdentityFacts, Wait } from './identityCheck';
import {
  canGoWeaker,
  endsSilently,
  strongerWay,
  type WaitFacts,
  waitFact,
  waitView,
} from './waitView';

const MARKS = { storageKeyId: null, identityKey: null, backupVersion: null };
const COMPLETE = { kind: 'complete', thisDevice: 'lacks_keys', marks: MARKS } as const;
const BROKEN = { kind: 'no_usable_setup', holdsKeys: false, marks: MARKS } as const;
const said = (more: Partial<ConsequenceFacts> = {}) =>
  consequences({
    used: false,
    origin: 'other',
    real: COMPLETE,
    oldStoreHere: false,
    refusedAfterI1: false,
    ...more,
  });

const WAIT: Wait = {
  id: 'w1',
  state: 'waiting',
  method: 'email',
  lost: [],
  step: { at: 1, of: 1 },
  endsAt: 10,
  usableUntil: 20,
  earliestAt: 10,
  startedHere: true,
  used: false,
  reason: null,
};
const when = (at: number): string => `<${at}>`;
const view = (wait: Partial<Wait> = {}, more: Partial<WaitFacts> = {}) =>
  waitView({
    wait: { ...WAIT, ...wait },
    said: said({ used: wait.used ?? false }),
    choice: null,
    starts: { left: 2, oneFrom: null, twoFrom: null },
    canGoWeaker: false,
    when,
    ...more,
  });
const labels = (shown: ReturnType<typeof view>): readonly string[] =>
  shown.actions.map(({ label }) => label);
const all = (shown: ReturnType<typeof view>): string => shown.text.join(' ');
const PASSKEY_NOW: Choice = { kind: 'now', method: 'passkey' };
const TOTP_NOW: Choice = { kind: 'now', method: 'totp' };

describe('W1 while it waits', () => {
  it('names the end, what is needed then, and that nothing has to stay open', () => {
    const shown = view();
    expect(shown.heading).toBe('You can start again after <10>');
    expect(shown.text).toEqual([
      'Nothing has been deleted. We sent an email about this. You don’t have to keep DayFlow open.',
      'Come back after that time and before <20>. You will need a code sent to your email.',
      'If you find your recovery key, use it now. You don’t have to wait.',
      'If you stop, you have to begin again with a new wait.',
    ]);
    expect(shown.actions).toEqual([
      { does: 'close', label: 'Close', style: 'primary' },
      { does: 'enter_key', label: 'Enter my key' },
      { does: 'stop', label: 'Stop waiting', style: 'danger' },
    ]);
  });

  it('names the app for a wait that is for it, and the passkey as what works at once', () => {
    const shown = view({ method: 'totp', lost: ['passkey'] }, { choice: PASSKEY_NOW });
    expect(all(shown)).toContain('You will need your authenticator app.');
    expect(all(shown)).toContain('If you find your recovery key or your passkey, use it now.');
    expect(labels(shown)).toEqual([
      'Close',
      'Enter my key',
      'Use my passkey after all',
      'Stop waiting',
    ]);
  });

  it('names the lost app for a wait by email', () => {
    const shown = view({ lost: ['totp'] }, { choice: TOTP_NOW });
    expect(all(shown)).toContain('your recovery key or your authenticator app');
    expect(labels(shown)).toContain('Use my authenticator app after all');
  });

  it('offers a stronger way only if the relay says that it counts now', () => {
    expect(labels(view({ lost: ['passkey'] }, { choice: null }))).not.toContain(
      'Use my passkey after all',
    );
    // The same way as the wait's own is not stronger.
    expect(strongerWay({ ...WAIT, method: 'totp' }, TOTP_NOW)).toBeNull();
    expect(strongerWay({ ...WAIT, method: 'totp' }, PASSKEY_NOW)).toBe('passkey');
    expect(strongerWay(WAIT, { kind: 'after_wait', method: 'email', why: 'lost' })).toBeNull();
  });

  it('where no key works, says nothing of a key', () => {
    const shown = view({}, { said: said({ real: BROKEN }) });
    expect(all(shown)).not.toContain('recovery key');
    expect(all(shown)).toContain('The wait itself deletes nothing.');
    expect(labels(shown)).toEqual(['Close', 'Stop waiting']);
    const lost = view({ lost: ['passkey'] }, { said: said({ real: BROKEN }) });
    expect(all(lost)).toContain('If you find your passkey, use it now. You don’t have to wait.');
  });

  it('says from when a new start is free, if too few are left', () => {
    const none = { left: 0, oneFrom: 77, twoFrom: 99 };
    expect(all(view({}, { starts: none }))).toContain(
      'If you stop, you may not be able to start again until <77>.',
    );
    // Without the relay's word, nothing is said about stopping.
    expect(all(view({}, { starts: null }))).not.toContain('If you stop');
    expect(all(view({}, { starts: { left: 0, oneFrom: null, twoFrom: null } }))).not.toContain(
      'If you stop',
    );
  });

  it('a wrong clock changes nothing: a time long past is still a wait, without a way on', () => {
    const shown = view({ endsAt: -86_400_000, usableUntil: -1 });
    expect(shown.state).toBe('waiting');
    expect(labels(shown)).not.toContain('Go on');
  });

  it('on a device that did not start it, stopping comes first', () => {
    const shown = view({ startedHere: false, lost: ['passkey'] }, { choice: PASSKEY_NOW });
    expect(shown.text[0]).toBe(
      'This was not started in this sign-in. If that wasn’t you, stop it now.',
    );
    expect(shown.actions).toEqual([
      { does: 'stop', label: 'Stop it', style: 'primary' },
      { does: 'close', label: 'Close' },
      { does: 'enter_key', label: 'Enter my key' },
      { does: 'use_stronger', label: 'Use my passkey after all' },
    ]);
  });
});

describe('W1 with two steps', () => {
  const two = { step: { at: 1, of: 2 }, method: 'totp', lost: ['passkey', 'totp'] } as const;

  it('step 1 waits, and names the earliest time of all', () => {
    const shown = view({ ...two, earliestAt: 30 });
    expect(shown.heading).toBe('Step 1 of 2: wait until <10>');
    expect(shown.text.slice(0, 2)).toEqual([
      'Nothing has been deleted. We sent an email about this. You don’t have to keep DayFlow open.',
      'Come back after that time and before <20> to start the second wait. It doesn’t start by itself. The earliest you can start again is <30>.',
    ]);
    expect(all(shown)).not.toContain('24 hours');
  });

  it('step 1 is done: the second wait, or the app after all', () => {
    const shown = view({ ...two, state: 'ready' });
    expect(shown.heading).toBe('Step 1 of 2 is done');
    expect(shown.text[0]).toBe(
      'Nothing has been deleted yet. Until <20> you can start the second wait. It takes about 24 hours. If you found your authenticator app, you can go on with it now.',
    );
    expect(shown.actions).toEqual([
      { does: 'cant_use_app', label: 'I can’t use my authenticator app', style: 'primary' },
      { does: 'go_on', label: 'Use my authenticator app' },
      { does: 'enter_key', label: 'Enter my key' },
      { does: 'close', label: 'Not now' },
      { does: 'stop', label: 'Stop, change nothing', style: 'danger' },
    ]);
  });

  it('step 1 is done and was already used', () => {
    const shown = view({ ...two, state: 'ready', used: true });
    expect(shown.text[0]).toMatch(
      /^Starting again was already tried\. Your earlier messages may be gone for good\. Until <20>/,
    );
    expect(all(shown)).not.toContain('Nothing has been deleted');
  });

  it('step 2 waits, and stopping leads back to the first wait', () => {
    const second = { step: { at: 2, of: 2 }, method: 'email', lost: ['passkey', 'totp'] } as const;
    const shown = view(second);
    expect(shown.heading).toBe('Step 2 of 2: wait until <10>');
    expect(all(shown)).toContain('If you stop, you begin again with the first wait.');
    const few = view(second, { starts: { left: 1, oneFrom: null, twoFrom: 99 } });
    expect(all(few)).toContain('If you stop, you may not be able to start again until <99>.');
    expect(view({ ...second, state: 'ready' }).heading).toBe('You can start again now');
  });
});

describe('W1 when the wait is ready', () => {
  it('says what follows, and what is gone only after it', () => {
    const shown = view({ state: 'ready' });
    expect(shown.heading).toBe('You can start again now');
    expect(shown.text).toEqual([
      'The wait is over. Nothing has been deleted yet. You can go on until <20>.',
      'You save a new recovery key first. Then you confirm that it’s you with a code sent to your email. Only after that are your earlier messages gone for good.',
      'If you stop, you have to begin again with a new wait.',
    ]);
    expect(shown.actions).toEqual([
      { does: 'go_on', label: 'Go on', style: 'primary' },
      { does: 'enter_key', label: 'Enter my key' },
      { does: 'close', label: 'Not now' },
      { does: 'stop', label: 'Stop, change nothing', style: 'danger' },
    ]);
  });

  it('with an old store here, the loss is only possible', () => {
    const shown = view({ state: 'ready' }, { said: said({ oldStoreHere: true }) });
    expect(all(shown)).toContain('Only after that may your earlier messages be gone for good.');
  });

  it('after I1 nothing can be lost, so no warning stands there', () => {
    const shown = view({ state: 'ready' }, { said: said({ origin: 'I1', real: BROKEN }) });
    expect(all(shown)).not.toContain('gone for good');
    expect(labels(shown)).toEqual(['Go on', 'Not now', 'Stop, change nothing']);
  });

  it('a wait for the app lets the person report it lost, if a way follows', () => {
    const app = { state: 'ready', method: 'totp', lost: ['passkey'] } as const;
    expect(labels(view(app, { canGoWeaker: true }))).toEqual([
      'Go on',
      'I can’t use my authenticator app',
      'Enter my key',
      'Not now',
      'Stop, change nothing',
    ]);
    expect(labels(view(app))).not.toContain('I can’t use my authenticator app');
    // Not while it still runs: the second wait can only follow a finished one.
    expect(labels(view({ ...app, state: 'waiting' }, { canGoWeaker: true }))).not.toContain(
      'I can’t use my authenticator app',
    );
  });

  it('on a device that did not start it, "Stop it" is the main button', () => {
    const shown = view({ state: 'ready', startedHere: false });
    expect(shown.text[0]).toMatch(/^This was not started in this sign-in\./);
    expect(labels(shown)).toEqual(['Stop it', 'Go on', 'Enter my key', 'Not now']);
    expect(shown.actions.filter(({ style }) => style !== undefined)).toEqual([
      { does: 'stop', label: 'Stop it', style: 'primary' },
    ]);
  });
});

describe('W1 ready, already used', () => {
  const used = { state: 'ready', used: true } as const;
  const usedSaid = (more: Partial<ConsequenceFacts>) => said({ used: true, ...more });

  it('a complete setup now: the key is offered, with what going on would cost', () => {
    const shown = view(used, { said: usedSaid({ real: COMPLETE }) });
    expect(shown.heading).toBe('You can finish starting again');
    expect(shown.text).toEqual([
      'Starting again was already tried. Your earlier messages may be gone for good. You can finish until <20>.',
      'You save a new recovery key first. Then you confirm that it’s you with a code sent to your email.',
      'There is a complete setup on the server. If you have its newest recovery key, use it. If you go on, the messages it opens are gone for good.',
    ]);
    expect(labels(shown)).toEqual(['Go on', 'Enter my key', 'Not now', 'Stop']);
  });

  it.each([
    ['no usable setup', usedSaid({ real: BROKEN })],
    ['no answer', usedSaid({ real: null })],
    // The complete setup may be the other person's.
    ['after A2, with a complete setup', usedSaid({ origin: 'A2', real: COMPLETE })],
  ])('%s: no key is offered', (_name, given) => {
    const shown = view(used, { said: given });
    expect(labels(shown)).toEqual(['Go on', 'Not now', 'Stop']);
    expect(all(shown)).not.toContain('complete setup');
    expect(all(shown)).not.toContain('Nothing');
  });
});

describe('W1 when the wait is over', () => {
  const over = { state: 'over' } as const;

  it.each([
    [
      'stopped',
      'Someone stopped it, on a signed-in device or with the link in the email. Nothing was changed. If that wasn’t you: Change the password of your email. Then sign out every device you don’t know, and remove every passkey or authenticator app you don’t know.',
    ],
    [
      'factor_changed',
      'A passkey, an authenticator app or the email address of this account was added, removed or changed. For safety, that ends the wait. Nothing was changed in your messages.',
    ],
    ['expired', 'The time to use it ended on <20>.'],
    ['other', 'Nothing was changed.'],
  ] as const)('%s', (reason, text) => {
    const shown = view({ ...over, reason });
    expect(shown.heading).toBe('The wait has ended');
    expect(shown.text).toEqual([text]);
    expect(shown.actions).toEqual([
      { does: 'look_for_key', label: 'Look for my key', style: 'primary' },
      { does: 'start_again', label: 'Start again' },
      { does: 'close', label: 'Close' },
    ]);
  });

  const TRIED = 'Starting again was already tried. Your earlier messages may be gone for good.';
  it.each([
    [
      'stopped',
      `Someone stopped it, on a signed-in device or with the link in the email. ${TRIED} If that wasn’t you: Change the password of your email. Then sign out every device you don’t know, and remove every passkey or authenticator app you don’t know.`,
    ],
    [
      'factor_changed',
      `A passkey, an authenticator app or the email address of this account was added, removed or changed. For safety, that ends the wait. ${TRIED}`,
    ],
    ['expired', `The time to use it ended on <20>. ${TRIED}`],
    ['other', TRIED],
  ] as const)('%s, already used: never "nothing was changed"', (reason, text) => {
    const shown = view({ ...over, reason, used: true });
    expect(shown.text).toEqual([text]);
    expect(all(shown)).not.toContain('Nothing was changed');
  });

  it('where no key works, "Start again" is the main button', () => {
    const shown = view({ ...over, reason: 'stopped' }, { said: said({ real: BROKEN }) });
    expect(shown.actions).toEqual([
      { does: 'start_again', label: 'Start again', style: 'primary' },
      { does: 'close', label: 'Close' },
    ]);
  });

  it.each([
    ['stronger_used', true],
    ['continued', true],
    ['stopped', false],
    ['other', false],
  ] as const)('%s has no screen: %s', (reason, silent) => {
    expect(endsSilently({ ...WAIT, state: 'over', reason })).toBe(silent);
  });
  it('a wait that runs never ends silently', () => {
    expect(endsSilently({ ...WAIT, reason: 'continued' })).toBe(false);
  });
});

describe('before anybody knows whether the wait has begun', () => {
  it('offers to check again, and nothing else', () => {
    const shown = waitView({
      wait: 'starting',
      said: said(),
      choice: PASSKEY_NOW,
      starts: null,
      canGoWeaker: true,
      when,
    });
    expect(shown.state).toBe('starting');
    expect(labels(shown)).toEqual(['Check again', 'Close']);
  });
});

describe('whether a second wait can follow the app', () => {
  const EMAIL_NEXT: Choice = { kind: 'after_wait', method: 'email', why: 'lost' };
  const facts = (afterLoss: IdentityFacts['afterLoss']): IdentityFacts => ({
    choice: PASSKEY_NOW,
    maskedEmail: null,
    afterLoss,
    firstSetupRefused: false,
    starts: null,
    wait: null,
  });
  const app: Wait = { ...WAIT, method: 'totp', lost: ['passkey'] };

  it('only if the relay lists a wait for exactly that loss', () => {
    expect(canGoWeaker(facts([{ lost: ['passkey', 'totp'], choice: EMAIL_NEXT }]), app)).toBe(true);
    expect(canGoWeaker(facts([{ lost: ['totp'], choice: EMAIL_NEXT }]), app)).toBe(false);
    expect(canGoWeaker(facts([{ lost: ['passkey', 'totp'], choice: { kind: 'none' } }]), app)).toBe(
      false,
    );
    expect(canGoWeaker(null, app)).toBe(false);
    expect(canGoWeaker(facts([{ lost: ['totp'], choice: EMAIL_NEXT }]), { ...app, lost: [] })).toBe(
      true,
    );
  });
});

describe('what routing learns of a wait', () => {
  const answer = (wait: IdentityFacts['wait']): IdentityFacts => ({
    choice: PASSKEY_NOW,
    maskedEmail: null,
    afterLoss: [],
    firstSetupRefused: false,
    starts: null,
    wait,
  });

  it('without an answer nobody knows', () => {
    expect(waitFact(null)).toBe('unknown');
  });
  it('no wait is no wait', () => {
    expect(waitFact(answer(null))).toBeNull();
  });
  it.each(['waiting', 'ready'] as const)('a wait that is %s counts on every device', (state) => {
    expect(waitFact(answer({ ...WAIT, state, startedHere: false }))).toEqual({
      state,
      startedHere: false,
    });
  });
  it('one that may still begin opens W1 here', () => {
    expect(waitFact(answer('starting'))).toEqual({ state: 'waiting', startedHere: true });
  });
  it('its end is shown only in the browser that started it', () => {
    const over = { ...WAIT, state: 'over', reason: 'stopped' } as const;
    expect(waitFact(answer(over))).toEqual({ state: 'over', startedHere: true });
    expect(waitFact(answer({ ...over, startedHere: false }))).toBeNull();
  });
  it.each(['stronger_used', 'continued'] as const)('an end by "%s" has no screen', (reason) => {
    expect(waitFact(answer({ ...WAIT, state: 'over', reason }))).toBeNull();
  });
});
