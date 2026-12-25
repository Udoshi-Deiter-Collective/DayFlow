import { describe, expect, it } from 'vitest';
import type { Choice, IdentityFacts, Wait } from './identityCheck';
import {
  afterAsking,
  afterContinue,
  afterLoss,
  afterRefusedSetup,
  isStillOpen,
  mayUseWait,
} from './startAgainFlow';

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
const PASSKEY: Choice = { kind: 'now', method: 'passkey' };
const ONLY_EMAIL: Choice = { kind: 'after_wait', method: 'email', why: 'only_email' };
const SETTLING: Choice = { kind: 'settling', until: 99 };
const AGAIN: Choice = { kind: 'sign_in_again', method: 'totp' };
const NONE: Choice = { kind: 'none' };
const facts = (choice: Choice, more: Partial<IdentityFacts> = {}): IdentityFacts => ({
  choice,
  maskedEmail: null,
  afterLoss: [],
  firstSetupRefused: false,
  starts: null,
  wait: null,
  ...more,
});

describe('after "I have no key and no device"', () => {
  it.each([
    [null, { to: 'L2', answer: 'none' }],
    [facts(PASSKEY, { wait: 'starting' }), { to: 'L2', answer: 'none' }],
    [facts(PASSKEY), { to: 'L2', answer: 'now', method: 'passkey' }],
    [facts(ONLY_EMAIL), { to: 'L2', answer: 'after_wait' }],
    [facts(SETTLING), { to: 'P2', reason: SETTLING }],
    [facts(AGAIN), { to: 'P2', reason: AGAIN }],
    [facts(NONE), { to: 'P2', reason: NONE }],
    [facts(PASSKEY, { wait: WAIT }), { to: 'W1', wait: WAIT }],
    [facts(NONE, { wait: { ...WAIT, state: 'ready' } }), { to: 'W1' }],
    // A wait that is over changes nothing.
    [facts(PASSKEY, { wait: { ...WAIT, state: 'over' } }), { to: 'L2', answer: 'now' }],
  ] as const)('%j leads to %j', (given, next) => {
    expect(afterAsking(given)).toMatchObject(next);
  });
});

describe('"Continue without them"', () => {
  it.each([
    [facts(PASSKEY), { to: 'P1', way: { way: 'now' }, method: 'passkey' }],
    [facts(ONLY_EMAIL), { to: 'W0', why: 'only_email', lost: [], method: 'email' }],
    [facts(SETTLING), null],
    [null, null],
  ] as const)('%j leads to %j', (given, next) => {
    expect(afterContinue(given)).toEqual(next);
  });
});

describe('"I can’t use this any more"', () => {
  const TOTP_NEXT: Choice = { kind: 'after_wait', method: 'totp', why: 'lost' };
  const EMAIL_NEXT: Choice = { kind: 'after_wait', method: 'email', why: 'lost' };
  const withLoss = facts(PASSKEY, {
    afterLoss: [
      { lost: ['passkey'], choice: TOTP_NEXT },
      { lost: ['passkey', 'totp'], choice: EMAIL_NEXT },
    ],
  });
  const after = (choice: Choice): IdentityFacts =>
    facts(PASSKEY, { afterLoss: [{ lost: ['passkey'], choice }] });

  it.each([
    [withLoss, [], 'passkey', { to: 'W0', why: 'lost', lost: ['passkey'], method: 'totp' }],
    [
      withLoss,
      ['passkey'],
      'totp',
      { to: 'W0', why: 'lost', lost: ['passkey', 'totp'], method: 'email' },
    ],
    [after(SETTLING), [], 'passkey', { to: 'P2', reason: SETTLING }],
    [after(AGAIN), [], 'passkey', { to: 'P2', reason: AGAIN }],
    [after(NONE), [], 'passkey', { to: 'P2', reason: { kind: 'no_next_way', method: 'passkey' } }],
    [
      after(PASSKEY),
      [],
      'passkey',
      { to: 'P2', reason: { kind: 'no_next_way', method: 'passkey' } },
    ],
    [facts(PASSKEY), [], 'totp', { to: 'P2', reason: { kind: 'no_next_way', method: 'totp' } }],
    [null, [], 'passkey', { to: 'P2', reason: { kind: 'no_next_way', method: 'passkey' } }],
  ] as const)('%j with %j and %s lost leads to %j', (given, before, method, next) => {
    expect(afterLoss(given, before, method, false)).toEqual(next);
  });

  it.each([
    [withLoss, { to: 'P1', way: { way: 'first_setup', lost: ['passkey'] }, method: 'totp' }],
    // Too new counts for nothing after I1 (D-46).
    [after(SETTLING), { to: 'P1', way: { way: 'first_setup', lost: ['passkey'] }, method: null }],
    [after(AGAIN), { to: 'P1', way: { way: 'first_setup', lost: ['passkey'] }, method: 'totp' }],
    [after(NONE), { to: 'P2', reason: { kind: 'no_next_way', method: 'passkey' } }],
    [facts(PASSKEY), { to: 'P2', reason: { kind: 'no_next_way', method: 'passkey' } }],
  ] as const)('after I1, %j leads to %j without a wait', (given, next) => {
    expect(afterLoss(given, [], 'passkey', true)).toEqual(next);
  });
});

describe('a refused upload after I1', () => {
  const refused = (choice: Choice, more: Partial<IdentityFacts> = {}): IdentityFacts =>
    facts(choice, { firstSetupRefused: true, ...more });
  it.each([
    [null, { to: 'I1' }],
    [facts(PASSKEY), { to: 'I1' }],
    [refused(PASSKEY), { to: 'L2', answer: 'now', method: 'passkey' }],
    [refused(ONLY_EMAIL), { to: 'W0', why: 'first_setup_refused', lost: [], method: 'email' }],
    [refused(SETTLING), { to: 'P2', reason: SETTLING }],
    [refused(AGAIN), { to: 'P2', reason: AGAIN }],
    [refused(NONE), { to: 'P2', reason: NONE }],
    [refused(PASSKEY, { wait: WAIT }), { to: 'W1', wait: WAIT }],
  ] as const)('%j leads to %j', (given, next) => {
    expect(afterRefusedSetup(given)).toEqual(next);
  });
});

describe('whether the way of P1 is still open', () => {
  const ready: Wait = { ...WAIT, state: 'ready' };
  it.each([
    [null, { way: 'now' }, 'passkey', true],
    [facts(PASSKEY), { way: 'now' }, 'passkey', true],
    [facts(PASSKEY), { way: 'now' }, 'totp', false],
    [facts(SETTLING), { way: 'now' }, 'passkey', false],
    [facts(NONE, { wait: ready }), { way: 'after_wait', waitId: 'w1' }, 'email', true],
    [facts(NONE, { wait: ready }), { way: 'after_wait', waitId: 'w2' }, 'email', false],
    [facts(NONE, { wait: WAIT }), { way: 'after_wait', waitId: 'w1' }, 'email', false],
    [facts(NONE, { wait: 'starting' }), { way: 'after_wait', waitId: 'w1' }, 'email', false],
    [facts(NONE), { way: 'after_wait', waitId: 'w1' }, 'email', false],
    [facts(NONE), { way: 'first_setup', lost: [] }, 'email', true],
    [facts(NONE, { firstSetupRefused: true }), { way: 'first_setup', lost: [] }, 'email', false],
  ] as const)('%j, %j by %s: %s', (given, way, method, expected) => {
    expect(isStillOpen(given, way, method)).toBe(expected);
  });

  it('a wait is used only once it is ready, and never without an answer', () => {
    expect(mayUseWait(facts(NONE, { wait: ready }), 'w1')).toBe(true);
    expect(mayUseWait(facts(NONE, { wait: WAIT }), 'w1')).toBe(false);
    expect(mayUseWait(null, 'w1')).toBe(false);
  });
});
