import { describe, expect, it } from 'vitest';
import type { Choice, IdentityFacts, Wait } from './identityCheck';
import { type AskWait, openWait, type WaitEvent, type WaitState, waitFlow } from './waitFlow';

const NONE: Choice = { kind: 'none' };
const EMAIL_NEXT: Choice = { kind: 'after_wait', method: 'email', why: 'lost' };
const facts = (more: Partial<IdentityFacts> = {}): IdentityFacts => ({
  choice: NONE,
  maskedEmail: 'p•••@example.test',
  afterLoss: [],
  firstSetupRefused: false,
  starts: { left: 3, oneFrom: null, twoFrom: null },
  wait: null,
  ...more,
});
const WAIT: Wait = {
  id: 'w1',
  state: 'waiting',
  method: 'email',
  lost: [],
  step: { at: 1, of: 1 },
  endsAt: 2,
  usableUntil: 3,
  earliestAt: 2,
  startedHere: true,
  used: false,
  reason: null,
};
const ONLY_EMAIL = { why: 'only_email', lost: [], method: 'email' } as const;
const ask = (more: Partial<AskWait> = {}): AskWait => ({
  ...(openWait(facts(), ONLY_EMAIL) as AskWait),
  ...more,
});
const after = (state: WaitState, ...events: readonly WaitEvent[]): WaitState =>
  events.reduce(waitFlow, state);

describe('W0 as it opens', () => {
  it('asks for the proof that the relay names', () => {
    expect(openWait(facts(), ONLY_EMAIL)).toMatchObject({
      kind: 'ask',
      why: 'only_email',
      method: 'email',
      steps: 1,
      maskedEmail: 'p•••@example.test',
      canReportLost: false,
      problem: null,
      needsNewProof: false,
    });
  });

  it.each([
    [['passkey'], false, 1],
    [['totp'], false, 1],
    [['passkey', 'totp'], false, 2],
    // The second wait is one step, though two ways are lost.
    [['passkey', 'totp'], true, 1],
  ] as const)('%j lost, second %s: %d step(s)', (lost, isSecond, steps) => {
    const plan = { why: 'lost', lost, method: 'email', isSecond } as const;
    expect(openWait(facts(), plan)).toMatchObject({ kind: 'ask', steps, isSecond });
  });

  it('offers "I can’t use this any more" only for an app with a way after it', () => {
    const plan = { why: 'lost', lost: ['passkey'], method: 'totp' } as const;
    const next = { afterLoss: [{ lost: ['passkey', 'totp'] as const, choice: EMAIL_NEXT }] };
    expect(openWait(facts(next), plan)).toMatchObject({ canReportLost: true });
    expect(openWait(facts(), plan)).toMatchObject({ canReportLost: false });
    const tooNew = { afterLoss: [{ lost: ['passkey', 'totp'] as const, choice: NONE }] };
    expect(openWait(facts(tooNew), plan)).toMatchObject({ canReportLost: false });
    expect(openWait(facts(next), { ...plan, method: 'email' })).toMatchObject({
      canReportLost: false,
    });
  });

  it.each([
    [{ left: 0, oneFrom: 10, twoFrom: 20 }, [], false, 'none_left', 10],
    [{ left: 1, oneFrom: null, twoFrom: 20 }, ['passkey', 'totp'], false, 'two_needed', 20],
    [{ left: 0, oneFrom: 10, twoFrom: 20 }, ['passkey', 'totp'], false, 'two_needed', 20],
    [{ left: 0, oneFrom: 10, twoFrom: 20 }, ['passkey', 'totp'], true, 'second_none_left', 10],
  ] as const)('with %j free, %j lost: %s from %d', (starts, lost, isSecond, reason, possibleAt) => {
    const plan = { why: 'lost', lost, method: 'email', isSecond, usableUntil: 7 } as const;
    expect(openWait(facts({ starts }), plan)).toEqual({
      kind: 'no_start',
      reason,
      possibleAt,
      usableUntil: 7,
    });
  });

  it('asks when the relay did not say how many starts are free', () => {
    expect(openWait(facts({ starts: null }), ONLY_EMAIL).kind).toBe('ask');
  });
});

describe('the answers to "Start the wait"', () => {
  it('a wrong code keeps the check', () => {
    const state = after(
      ask(),
      { type: 'submitted' },
      { type: 'answered', result: { kind: 'wrong_code' } },
    );
    expect(state).toMatchObject({
      problem: 'wrong_code',
      problems: 1,
      emptied: 0,
      needsNewProof: false,
      isWorking: false,
    });
  });

  it.each([
    ['email', 'email_failed'],
    ['refused', 'refused'],
  ] as const)('"has not begun" because of %s uses the proof up', (reason, problem) => {
    const result = { kind: 'not_started', reason, possibleAt: null } as const;
    const state = after(ask(), { type: 'submitted' }, { type: 'answered', result });
    expect(state).toMatchObject({ problem, emptied: 1, needsNewProof: true, isWorking: false });
    expect(after(state, { type: 'new_proof' })).toMatchObject({ needsNewProof: false, problem });
  });

  it('too many waits shows from when one can start', () => {
    const result = { kind: 'not_started', reason: 'limit', possibleAt: 30 } as const;
    expect(after(ask(), { type: 'answered', result })).toEqual({
      kind: 'no_start',
      reason: 'none_left',
      possibleAt: 30,
      usableUntil: null,
    });
    expect(after(ask({ steps: 2 }), { type: 'answered', result })).toMatchObject({
      reason: 'two_needed',
    });
  });

  it('no clear answer never says that the wait has not begun', () => {
    const state = after(
      ask(),
      { type: 'submitted' },
      { type: 'answered', result: { kind: 'unclear' } },
    );
    expect(state).toMatchObject({ problem: 'unclear', emptied: 0, needsNewProof: false });
    for (const found of [null, facts({ wait: 'starting' })]) {
      expect(
        after(state, { type: 'check_again' }, { type: 'checked', facts: found }),
      ).toMatchObject({
        problem: 'unclear',
        isChecking: false,
        problems: 2,
      });
    }
  });

  it.each([[facts()], [facts({ wait: { ...WAIT, state: 'over' } })]])(
    '"Check again" that finds none says so, and asks for a new proof',
    (found) => {
      const unclear = ask({ problem: 'unclear', problems: 1 });
      const state = after(unclear, { type: 'check_again' }, { type: 'checked', facts: found });
      expect(state).toMatchObject({ problem: 'not_begun', emptied: 1, needsNewProof: true });
    },
  );

  it('"Check again" belongs to the unclear state only', () => {
    const state = ask();
    expect(after(state, { type: 'check_again' })).toBe(state);
    expect(after(state, { type: 'checked', facts: facts() })).toBe(state);
  });

  it('a second press while it works, and anything on the other version, change nothing', () => {
    const working = after(ask(), { type: 'submitted' });
    expect(after(working, { type: 'submitted' })).toBe(working);
    const none = openWait(facts({ starts: { left: 0, oneFrom: 1, twoFrom: 2 } }), ONLY_EMAIL);
    expect(after(none, { type: 'submitted' })).toBe(none);
  });
});
