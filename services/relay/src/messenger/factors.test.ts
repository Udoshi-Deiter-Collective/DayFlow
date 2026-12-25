import { readdirSync, readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type FactorFacts,
  type MethodChoice,
  methodAfterLoss,
  methodFor,
  methodForFirstSetup,
  SETTLED_MS,
} from './factors.js';

const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
/** The session began 40 hours ago, unless a case says otherwise. */
const SESSION = NOW - 40 * HOUR;
const LAST_YEAR = NOW - 365 * 24 * HOUR;

/** The states a factor can be in. `late` is older than 24 hours, but younger than the session. */
type State = 'absent' | 'settled' | 'new' | 'late' | 'lost';
const STATES: readonly State[] = ['absent', 'settled', 'new', 'late', 'lost'];
const TIME_OF: Readonly<Record<Exclude<State, 'absent' | 'lost'>, number>> = {
  settled: LAST_YEAR,
  new: NOW - 2 * HOUR,
  late: NOW - 30 * HOUR,
};
const LOST_AT = NOW - 3 * HOUR;

const facts = (changes: Partial<FactorFacts> = {}): FactorFacts => ({
  now: NOW,
  sessionStartedAt: SESSION,
  passkeys: [],
  totpVerifiedAt: null,
  emailSince: null,
  lostFactors: [],
  ...changes,
});
const passkey = (createdAt: number, id = 'pk') => ({ id, createdAt });
const timeOf = (state: State): number | null =>
  state === 'absent' || state === 'lost' ? null : TIME_OF[state];

/** An account with each factor in one state. A lost email does not exist: an address only changes. */
const account = (pk: State, totp: State, email: Exclude<State, 'lost'>): FactorFacts => {
  const pkAt = timeOf(pk);
  return facts({
    passkeys: pkAt === null ? [] : [passkey(pkAt)],
    totpVerifiedAt: timeOf(totp),
    emailSince: email === 'settled' ? 0 : timeOf(email),
    lostFactors: [
      ...(pk === 'lost' ? [{ method: 'passkey' as const, at: LOST_AT }] : []),
      ...(totp === 'lost' ? [{ method: 'totp' as const, at: LOST_AT }] : []),
    ],
  });
};

const SETTLING_NEW: MethodChoice = { kind: 'settling', until: TIME_OF.new + SETTLED_MS };
const SETTLING_LOST: MethodChoice = { kind: 'settling', until: LOST_AT + SETTLED_MS };

/** What one strong factor in a state means, if the choice stops there. */
const strongAnswer = (method: 'passkey' | 'totp', state: State): MethodChoice | null => {
  switch (state) {
    case 'absent':
      return null;
    case 'settled':
      return { kind: 'now', method, passkeyIds: method === 'passkey' ? ['pk'] : [] };
    case 'new':
      return SETTLING_NEW;
    case 'late':
      return { kind: 'sign_in_again', method };
    case 'lost':
      return SETTLING_LOST;
  }
};
const emailAnswer = (state: Exclude<State, 'lost'>): MethodChoice => {
  switch (state) {
    case 'absent':
      return { kind: 'none' };
    case 'settled':
      return { kind: 'after_wait', method: 'email', why: 'only_email' };
    case 'new':
      return SETTLING_NEW;
    case 'late':
      return { kind: 'sign_in_again', method: 'email' };
  }
};

describe('methodFor', () => {
  const EMAIL_STATES = STATES.filter((s) => s !== 'lost');
  const combinations = STATES.flatMap((pk) =>
    STATES.flatMap((totp) => EMAIL_STATES.map((email) => [pk, totp, email] as const)),
  );

  it.each(combinations)('passkey %s, authenticator %s, email %s', (pk, totp, email) => {
    // The first factor that is there or was just lost answers. Nothing below it is looked at.
    const expected =
      strongAnswer('passkey', pk) ?? strongAnswer('totp', totp) ?? emailAnswer(email);
    expect(methodFor(account(pk, totp, email))).toEqual(expected);
  });

  it('covers all 100 combinations', () => {
    expect(combinations).toHaveLength(100);
  });

  describe('at the boundaries, one millisecond on either side', () => {
    it('counts a passkey from exactly 24 hours on', () => {
      const at = (age: number) =>
        methodFor(facts({ sessionStartedAt: NOW, passkeys: [passkey(NOW - age)] }));
      expect(at(SETTLED_MS - 1)).toEqual({ kind: 'settling', until: NOW + 1 });
      expect(at(SETTLED_MS).kind).toBe('now');
      expect(at(SETTLED_MS + 1).kind).toBe('now');
    });

    it('counts a passkey only if it is older than the session', () => {
      const at = (createdAt: number) => methodFor(facts({ passkeys: [passkey(createdAt)] })).kind;
      expect(at(SESSION - 1)).toBe('now');
      expect(at(SESSION)).toBe('sign_in_again');
      expect(at(SESSION + 1)).toBe('sign_in_again');
    });

    it('lets a loss block for exactly 24 hours', () => {
      const at = (ago: number) =>
        methodFor(
          facts({
            totpVerifiedAt: LAST_YEAR,
            emailSince: 0,
            lostFactors: [{ method: 'passkey', at: NOW - ago }],
          }),
        );
      expect(at(SETTLED_MS - 1)).toEqual({ kind: 'settling', until: NOW + 1 });
      expect(at(SETTLED_MS)).toEqual({ kind: 'now', method: 'totp', passkeyIds: [] });
    });

    it('treats the authenticator and a changed address in the same way', () => {
      const totp = (verifiedAt: number, sessionStartedAt = NOW) =>
        methodFor(facts({ sessionStartedAt, totpVerifiedAt: verifiedAt })).kind;
      expect(totp(NOW - SETTLED_MS + 1)).toBe('settling');
      expect(totp(NOW - SETTLED_MS)).toBe('now');
      expect(totp(SESSION, SESSION)).toBe('sign_in_again');
      expect(totp(SESSION - 1, SESSION)).toBe('now');

      const email = (since: number, sessionStartedAt = NOW) =>
        methodFor(facts({ sessionStartedAt, emailSince: since })).kind;
      expect(email(NOW - SETTLED_MS + 1)).toBe('settling');
      expect(email(NOW - SETTLED_MS)).toBe('after_wait');
      expect(email(SESSION, SESSION)).toBe('sign_in_again');
      expect(email(SESSION - 1, SESSION)).toBe('after_wait');
    });
  });

  it('asks for a new sign-in for a passkey of 30 hours in a session of 40, and then takes it', () => {
    const old = facts({
      passkeys: [passkey(NOW - 30 * HOUR)],
      totpVerifiedAt: LAST_YEAR,
      emailSince: 0,
    });
    // Not the authenticator of last year, and not email.
    expect(methodFor(old)).toEqual({ kind: 'sign_in_again', method: 'passkey' });
    expect(methodFor({ ...old, sessionStartedAt: NOW - 60_000 })).toEqual({
      kind: 'now',
      method: 'passkey',
      passkeyIds: ['pk'],
    });
  });

  it('makes a passkey of 2 hours wait, also after a new sign-in', () => {
    const young = facts({
      passkeys: [passkey(NOW - 2 * HOUR)],
      totpVerifiedAt: LAST_YEAR,
      emailSince: 0,
    });
    const settling = { kind: 'settling', until: NOW + 22 * HOUR };
    expect(methodFor(young)).toEqual(settling);
    expect(methodFor({ ...young, sessionStartedAt: NOW - 60_000 })).toEqual(settling);
  });

  it('never asks for a new sign-in for a factor that is older than the sign-in', () => {
    for (const age of [25, 100, 10_000]) {
      const old = facts({ sessionStartedAt: NOW - HOUR, passkeys: [passkey(NOW - age * HOUR)] });
      expect(methodFor(old).kind).toBe('now');
    }
    // Nor for one that was removed: signing in again would not bring it back.
    const removed = facts({ lostFactors: [{ method: 'passkey', at: SESSION + HOUR }] });
    expect(methodFor(removed).kind).toBe('none');
  });

  it('limits the check to the settled one of two passkeys', () => {
    const two = facts({
      passkeys: [passkey(NOW - 2 * HOUR, 'fresh'), passkey(LAST_YEAR, 'settled')],
    });
    expect(methodFor(two)).toEqual({ kind: 'now', method: 'passkey', passkeyIds: ['settled'] });
  });

  it('waits for the oldest of several new passkeys', () => {
    const several = facts({
      passkeys: [passkey(NOW - 2 * HOUR, 'a'), passkey(NOW - 5 * HOUR, 'b')],
    });
    expect(methodFor(several)).toEqual({ kind: 'settling', until: NOW + 19 * HOUR });
  });

  it('waits out a loss before it asks for a new sign-in', () => {
    const both = facts({
      passkeys: [passkey(NOW - 30 * HOUR)],
      lostFactors: [{ method: 'passkey', at: NOW - HOUR }],
    });
    expect(methodFor(both)).toEqual({ kind: 'settling', until: NOW + 23 * HOUR });
    // A passkey that counts is not held back by the removal of another.
    const settled = { ...both, passkeys: [passkey(LAST_YEAR)] };
    expect(methodFor(settled).kind).toBe('now');
  });

  it('takes the later end when a factor was replaced', () => {
    // An authenticator replaced 3 hours ago: the new one is 3 hours old, and the old one is lost.
    const replaced = facts({
      totpVerifiedAt: NOW - 3 * HOUR,
      emailSince: 0,
      lostFactors: [{ method: 'totp', at: NOW - 3 * HOUR + 5 }],
    });
    expect(methodFor(replaced)).toEqual({ kind: 'settling', until: NOW + 21 * HOUR + 5 });
  });

  it('takes an abandoned first setup of an authenticator for nothing', () => {
    // The store reports no loss for it, and the unconfirmed authenticator has no time.
    const abandoned = facts({ emailSince: 0 });
    expect(methodFor(abandoned)).toEqual({
      kind: 'after_wait',
      method: 'email',
      why: 'only_email',
    });
  });

  it('answers none for a verified address of unknown age and for no address', () => {
    expect(methodFor(facts())).toEqual({ kind: 'none' });
  });

  const time = fc.integer({ min: NOW - 80 * HOUR, max: NOW + 2 * HOUR });
  const anyFacts = fc.record({
    now: fc.constant(NOW),
    sessionStartedAt: time,
    passkeys: fc.array(fc.record({ id: fc.string({ minLength: 1 }), createdAt: time }), {
      maxLength: 3,
    }),
    totpVerifiedAt: fc.option(time, { nil: null }),
    emailSince: fc.option(fc.oneof(time, fc.constant(0)), { nil: null }),
    lostFactors: fc.array(
      fc.record({ method: fc.constantFrom('passkey' as const, 'totp' as const), at: time }),
      { maxLength: 3 },
    ),
  });

  it('never accepts email at once, whatever the facts', () => {
    fc.assert(
      fc.property(anyFacts, (f) => {
        const choice = methodFor(f);
        if (choice.kind !== 'now') return true;
        return choice.method === 'passkey' || choice.method === 'totp';
      }),
      { numRuns: 2000 },
    );
  });

  it('accepts at once only what is older than the session and 24 hours', () => {
    fc.assert(
      fc.property(anyFacts, (f) => {
        const choice = methodFor(f);
        if (choice.kind !== 'now') return true;
        const counts = (at: number) => at < f.sessionStartedAt && f.now - at >= SETTLED_MS;
        if (choice.method === 'totp') return f.totpVerifiedAt !== null && counts(f.totpVerifiedAt);
        return (
          choice.passkeyIds.length > 0 &&
          choice.passkeyIds.every((id) =>
            f.passkeys.some((pk) => pk.id === id && counts(pk.createdAt)),
          )
        );
      }),
      { numRuns: 2000 },
    );
  });

  it('never steps down from a factor that is there or was lost within 24 hours', () => {
    fc.assert(
      fc.property(anyFacts, (f) => {
        const choice = methodFor(f);
        const isRecent = (method: 'passkey' | 'totp') =>
          f.lostFactors.some((l) => l.method === method && f.now - l.at < SETTLED_MS);
        const hasPasskey = f.passkeys.length > 0 || isRecent('passkey');
        const hasTotp = f.totpVerifiedAt !== null || isRecent('totp');
        const named = 'method' in choice ? choice.method : null;
        if (hasPasskey) return named === null || named === 'passkey';
        if (hasTotp) return named === null || named === 'totp';
        return named === null || named === 'email';
      }),
      { numRuns: 2000 },
    );
  });
});

describe('methodAfterLoss', () => {
  const WAIT_TOTP: MethodChoice = { kind: 'after_wait', method: 'totp', why: 'lost' };
  const WAIT_EMAIL: MethodChoice = { kind: 'after_wait', method: 'email', why: 'lost' };
  const withPasskey = (changes: Partial<FactorFacts> = {}) =>
    facts({ passkeys: [passkey(LAST_YEAR)], ...changes });

  it('goes from a lost passkey to the authenticator, after a wait', () => {
    const f = withPasskey({ totpVerifiedAt: LAST_YEAR, emailSince: 0 });
    expect(methodAfterLoss(f, ['passkey'])).toEqual(WAIT_TOTP);
  });

  it('stops at an authenticator that is too new, or newer than the sign-in', () => {
    const fresh = withPasskey({ totpVerifiedAt: NOW - 2 * HOUR, emailSince: 0 });
    expect(methodAfterLoss(fresh, ['passkey'])).toEqual({
      kind: 'settling',
      until: NOW + 22 * HOUR,
    });
    const late = withPasskey({ totpVerifiedAt: NOW - 30 * HOUR, emailSince: 0 });
    expect(methodAfterLoss(late, ['passkey'])).toEqual({ kind: 'sign_in_again', method: 'totp' });
    const justLost = withPasskey({
      emailSince: 0,
      lostFactors: [{ method: 'totp', at: NOW - HOUR }],
    });
    expect(methodAfterLoss(justLost, ['passkey'])).toEqual({
      kind: 'settling',
      until: NOW + 23 * HOUR,
    });
  });

  it('goes from a lost passkey to email if there is no authenticator', () => {
    expect(methodAfterLoss(withPasskey({ emailSince: 0 }), ['passkey'])).toEqual(WAIT_EMAIL);
    expect(methodAfterLoss(withPasskey({ emailSince: NOW - HOUR }), ['passkey'])).toEqual({
      kind: 'settling',
      until: NOW + 23 * HOUR,
    });
    expect(methodAfterLoss(withPasskey({ emailSince: NOW - 30 * HOUR }), ['passkey'])).toEqual({
      kind: 'sign_in_again',
      method: 'email',
    });
  });

  it('answers none if nothing is below', () => {
    expect(methodAfterLoss(withPasskey(), ['passkey'])).toEqual({ kind: 'none' });
    expect(methodAfterLoss(facts({ totpVerifiedAt: LAST_YEAR }), ['totp'])).toEqual({
      kind: 'none',
    });
  });

  it('goes from a lost authenticator, and from both, to email', () => {
    const totpOnly = facts({ totpVerifiedAt: LAST_YEAR, emailSince: 0 });
    expect(methodAfterLoss(totpOnly, ['totp'])).toEqual(WAIT_EMAIL);
    const both = withPasskey({ totpVerifiedAt: LAST_YEAR, emailSince: 0 });
    expect(methodAfterLoss(both, ['passkey', 'totp'])).toEqual(WAIT_EMAIL);
    // Also past an authenticator that would be too new: the person says it is gone.
    const freshTotp = withPasskey({ totpVerifiedAt: NOW - HOUR, emailSince: 0 });
    expect(methodAfterLoss(freshTotp, ['passkey', 'totp'])).toEqual(WAIT_EMAIL);
  });

  it('refuses a list that leaves a factor out, starts with the weaker one or names a stranger', () => {
    const both = withPasskey({ totpVerifiedAt: LAST_YEAR, emailSince: 0 });
    for (const lost of [[], ['totp'], ['totp', 'passkey'], ['passkey', 'passkey']] as const) {
      expect(methodAfterLoss(both, lost), lost.join()).toEqual({ kind: 'none' });
    }
    // No authenticator that could be lost.
    expect(methodAfterLoss(withPasskey({ emailSince: 0 }), ['passkey', 'totp'])).toEqual({
      kind: 'none',
    });
    const totpOnly = facts({ totpVerifiedAt: LAST_YEAR, emailSince: 0 });
    for (const lost of [[], ['passkey'], ['passkey', 'totp'], ['totp', 'totp']] as const) {
      expect(methodAfterLoss(totpOnly, lost), lost.join()).toEqual({ kind: 'none' });
    }
  });

  it('opens no way down while the strongest factor does not count now', () => {
    const cases = [
      facts({ passkeys: [passkey(NOW - 2 * HOUR)], totpVerifiedAt: LAST_YEAR, emailSince: 0 }),
      facts({ passkeys: [passkey(NOW - 30 * HOUR)], totpVerifiedAt: LAST_YEAR, emailSince: 0 }),
      facts({
        totpVerifiedAt: LAST_YEAR,
        emailSince: 0,
        lostFactors: [{ method: 'passkey', at: NOW - HOUR }],
      }),
      facts({ emailSince: 0 }),
      facts(),
    ];
    for (const f of cases) {
      for (const lost of [['passkey'], ['totp'], ['passkey', 'totp']] as const) {
        expect(methodAfterLoss(f, lost)).toEqual({ kind: 'none' });
      }
    }
  });
});

describe('methodForFirstSetup', () => {
  /** One minute old, and added during this session. */
  const JUST = NOW - 60_000;
  const session = { sessionStartedAt: NOW - HOUR };

  it('takes a passkey of one minute, where methodFor makes it wait', () => {
    const f = facts({ ...session, passkeys: [passkey(JUST)], emailSince: 0 });
    expect(methodForFirstSetup(f, [])).toEqual({ method: 'passkey', passkeyIds: ['pk'] });
    expect(methodFor(f)).toEqual({ kind: 'settling', until: JUST + SETTLED_MS });
  });

  it('takes an authenticator of one minute, and the passkey if both are there', () => {
    const totp = facts({ ...session, totpVerifiedAt: JUST, emailSince: 0 });
    expect(methodForFirstSetup(totp, [])).toEqual({ method: 'totp', passkeyIds: [] });
    const both = { ...totp, passkeys: [passkey(JUST, 'a'), passkey(LAST_YEAR, 'b')] };
    expect(methodForFirstSetup(both, [])).toEqual({ method: 'passkey', passkeyIds: ['a', 'b'] });
  });

  it('takes email only if nothing stronger is there', () => {
    expect(methodForFirstSetup(facts({ emailSince: 0 }), [])).toEqual({
      method: 'email',
      passkeyIds: [],
    });
    expect(methodForFirstSetup(facts({ emailSince: JUST }), [])).toEqual({
      method: 'email',
      passkeyIds: [],
    });
  });

  it('takes the next one that is there after a passkey was removed an hour ago', () => {
    const removed = { lostFactors: [{ method: 'passkey' as const, at: NOW - HOUR }] };
    expect(
      methodForFirstSetup(facts({ ...removed, totpVerifiedAt: JUST, emailSince: 0 }), []),
    ).toEqual({ method: 'totp', passkeyIds: [] });
    expect(methodForFirstSetup(facts({ ...removed, emailSince: 0 }), [])).toEqual({
      method: 'email',
      passkeyIds: [],
    });
  });

  it('steps down only past what is reported lost', () => {
    const all = facts({ passkeys: [passkey(JUST)], totpVerifiedAt: JUST, emailSince: 0 });
    expect(methodForFirstSetup(all, ['passkey'])?.method).toBe('totp');
    expect(methodForFirstSetup(all, ['totp'])?.method).toBe('passkey');
    expect(methodForFirstSetup(all, ['passkey', 'totp'])?.method).toBe('email');
    expect(methodForFirstSetup({ ...all, emailSince: null }, ['passkey', 'totp'])).toBeNull();
  });

  it('answers null without a passkey, an authenticator and a verified address', () => {
    expect(methodForFirstSetup(facts(), [])).toBeNull();
    const removed = facts({ lostFactors: [{ method: 'passkey', at: NOW - HOUR }] });
    expect(methodForFirstSetup(removed, [])).toBeNull();
  });

  it('is called only for the route of an interrupted first setup', () => {
    const root = `${import.meta.dirname}/..`;
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
    );
    const callers = files.filter((name) =>
      readFileSync(`${root}/${name}`, 'utf8').includes('methodForFirstSetup'),
    );
    // `limitsForFirstSetup` there is its one caller, and the identity check routes its one user.
    expect(callers).toEqual(['messenger/factors.ts', 'messenger/identity-check.ts']);
    const users = files.filter((name) =>
      readFileSync(`${root}/${name}`, 'utf8').includes('limitsForFirstSetup'),
    );
    expect(users).toEqual(['messenger/identity-check-routes.ts', 'messenger/identity-check.ts']);
  });
});
