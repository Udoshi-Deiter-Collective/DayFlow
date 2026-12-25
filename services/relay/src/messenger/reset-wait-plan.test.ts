import { describe, expect, it } from 'vitest';
import type { FactorFacts } from './factors.js';
import type { LostFactor, WaitView } from './reset-store.js';
import { announcementEmail } from './reset-wait-email.js';
import {
  isSameStart,
  LOST_LISTS,
  planFor,
  possibleAt,
  proofLimits,
  startsAnswer,
  waitAnswer,
} from './reset-wait-plan.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 24, 20, 40);

/** Someone who signed in an hour ago, with factors that are a month old. */
const facts = (has: readonly ('passkey' | 'totp')[], changes: Partial<FactorFacts> = {}) => ({
  now: NOW,
  sessionStartedAt: NOW - 3_600_000,
  passkeys: has.includes('passkey') ? [{ id: 'pk', createdAt: NOW - 30 * DAY }] : [],
  totpVerifiedAt: has.includes('totp') ? NOW - 30 * DAY : null,
  emailSince: 0,
  lostFactors: [],
  ...changes,
});
const wait = (changes: Partial<WaitView> = {}): WaitView => ({
  id: 'w1',
  state: 'ready',
  method: 'totp',
  lost: ['passkey'],
  step: { at: 1, of: 1 },
  startedAt: NOW - DAY,
  endsAt: NOW,
  usableUntil: NOW + 7 * DAY,
  earliestAt: NOW,
  startedHere: true,
  used: false,
  reason: null,
  ...changes,
});
const startOf = (has: readonly ('passkey' | 'totp')[], lost: readonly LostFactor[]) => {
  const plan = planFor(facts(has), lost, null);
  return plan.kind === 'start' ? plan.start : plan.kind;
};

describe('the start of a wait', () => {
  it('follows the table of steps', () => {
    const one = { steps: 1, previousId: null, needs: 1, email: 'one' };
    // Nothing lost, only email.
    expect(startOf([], [])).toEqual({ method: 'email', proof: 'email', ...one });
    // The passkey lost, the authenticator there.
    expect(startOf(['passkey', 'totp'], ['passkey'])).toEqual({
      method: 'totp',
      proof: 'totp',
      ...one,
    });
    // The passkey lost without an authenticator, or the authenticator lost without a passkey.
    expect(startOf(['passkey'], ['passkey'])).toEqual({ method: 'email', proof: 'email', ...one });
    expect(startOf(['totp'], ['totp'])).toEqual({ method: 'email', proof: 'email', ...one });
    // Both lost: the authenticator's wait first, started by email, and two starts.
    expect(startOf(['passkey', 'totp'], ['passkey', 'totp'])).toEqual({
      method: 'totp',
      proof: 'email',
      steps: 2,
      previousId: null,
      needs: 2,
      email: 'first_of_two',
    });
  });

  it('gives no wait where a stronger factor counts at once, or the list does not fit', () => {
    for (const has of [['passkey'], ['totp'], ['passkey', 'totp']] as const) {
      expect(startOf(has, []), has.join()).toBe('none');
    }
    expect(startOf([], ['passkey'])).toBe('none');
    expect(startOf(['passkey'], ['totp'])).toBe('none');
    expect(startOf(['passkey'], ['passkey', 'totp'])).toBe('none');
    expect(startOf(['passkey', 'totp'], ['totp'])).toBe('none');
    expect(startOf(['totp'], ['passkey', 'totp'])).toBe('none');
    expect(planFor(null, [], null)).toEqual({ kind: 'none' });
    // A factor that is too new, or an address without the sign-in after it.
    const recent = facts([], { emailSince: NOW - 3_600_000 });
    expect(planFor(recent, [], null)).toEqual({ kind: 'none' });
    expect(planFor(facts([], { emailSince: null }), [], null)).toEqual({ kind: 'none' });
  });

  it('changes nothing while a wait is starting or runs, whatever is reported lost', () => {
    const both = facts(['passkey', 'totp']);
    for (const lost of LOST_LISTS) {
      expect(planFor(both, lost, { state: 'starting' })).toEqual({
        kind: 'exists',
        wait: { state: 'starting' },
      });
      const running = wait({ state: 'waiting' });
      expect(planFor(both, lost, running)).toEqual({ kind: 'exists', wait: running });
    }
  });

  it('lets a second step follow only a ready wait for the authenticator, when that is lost too', () => {
    const both = facts(['passkey', 'totp']);
    const second = { method: 'email', proof: 'email', steps: 2, email: 'second' };
    // After the first of two steps, which has paid for both.
    const ofTwo = wait({ lost: ['passkey', 'totp'], step: { at: 1, of: 2 } });
    expect(planFor(both, ['passkey', 'totp'], ofTwo)).toEqual({
      kind: 'start',
      start: { ...second, previousId: 'w1', needs: 0 },
    });
    // After a wait of one step, if the loss of the authenticator is found only then.
    expect(planFor(both, ['passkey', 'totp'], wait())).toEqual({
      kind: 'start',
      start: { ...second, previousId: 'w1', needs: 1 },
    });
    for (const lost of [[], ['passkey'], ['totp']] as const) {
      expect(planFor(both, lost, wait()).kind, lost.join()).toBe('exists');
    }
    // Not after a wait for email, not after a second step, and not if the facts no longer fit.
    const forEmail = wait({ method: 'email', lost: ['totp'] });
    expect(planFor(both, ['passkey', 'totp'], forEmail).kind).toBe('exists');
    const last = wait({ method: 'email', step: { at: 2, of: 2 } });
    expect(planFor(both, ['passkey', 'totp'], last).kind).toBe('exists');
    expect(planFor(facts(['passkey']), ['passkey', 'totp'], wait()).kind).toBe('exists');
  });

  it('starts anew after a wait that is over', () => {
    const over = wait({ state: 'over', reason: 'stopped' });
    expect(planFor(facts([]), [], over)).toMatchObject({ kind: 'start', start: { needs: 1 } });
  });

  it('names what may answer, and compares two starts by what the person was shown', () => {
    expect(proofLimits(null)).toEqual({ methods: [], credentialIds: [] });
    const byApp = startOf(['passkey', 'totp'], ['passkey']);
    const byEmail = startOf([], []);
    if (typeof byApp === 'string' || typeof byEmail === 'string') throw new Error('no start');
    expect(proofLimits(byApp).methods).toEqual(['totp', 'recovery_code']);
    expect(proofLimits(byEmail).methods).toEqual(['email']);
    expect(isSameStart(byApp, { ...byApp, needs: 0 })).toBe(true);
    for (const change of [
      { method: 'email' },
      { proof: 'email' },
      { steps: 2 },
      { previousId: 'w' },
    ] as const) {
      expect(isSameStart(byApp, { ...byApp, ...change })).toBe(false);
    }
  });

  it('says from when enough starts are free', () => {
    const starts = { left: 1, oneFrom: null, twoFrom: NOW + DAY };
    expect(possibleAt(starts, 0)).toBeNull();
    expect(possibleAt(starts, 1)).toBeNull();
    expect(possibleAt(starts, 2)).toBe(NOW + DAY);
    expect(possibleAt({ left: 0, oneFrom: NOW + 1, twoFrom: NOW + 2 }, 1)).toBe(NOW + 1);
  });

  it('answers with times as text', () => {
    expect(startsAnswer({ now: NOW, starts: [{ at: NOW - DAY, weight: 2 }] })).toEqual({
      left: 1,
      oneFrom: null,
      twoFrom: new Date(NOW + 29 * DAY).toISOString(),
    });
    expect(waitAnswer(null)).toBeNull();
    expect(waitAnswer({ state: 'starting' })).toEqual({ state: 'starting' });
    expect(waitAnswer(wait())).toEqual({
      ...wait(),
      startedAt: '2026-12-23T20:40:00.000Z',
      endsAt: '2026-12-24T20:40:00.000Z',
      usableUntil: '2026-12-31T20:40:00.000Z',
      earliestAt: '2026-12-24T20:40:00.000Z',
    });
  });
});

describe('the announcement (UI-SPEC M1)', () => {
  const link = 'https://dayflow.example/stop-start-again.html#token';
  const at = new Date(NOW).toISOString();
  const END = [
    'If this was you, there is nothing to do now.',
    `If it wasn't you, stop it here: ${link}`,
    'The link opens a page with one button. It never asks for a password, a code or a key. If a page does, close it. You can also stop it in DayFlow on any device where you are signed in.',
  ];

  it('announces one wait, by a code or by the app, word for word', () => {
    for (const [confirmedBy, words] of [
      ['email', 'a code sent to this address'],
      ['totp', 'your authenticator app'],
    ] as const) {
      expect(announcementEmail({ kind: 'one', at, confirmedBy, link })).toEqual({
        subject: 'someone asked to start your messages again',
        text: [
          `On 24 December at 20:40 UTC, someone confirmed ${words} and asked to start your DayFlow messages again.`,
          'This can happen about 24 hours after this email was sent, once they confirm it again. Your earlier messages may then be gone for good.',
          ...END,
        ].join('\n\n'),
      });
    }
  });

  it('announces the first of two steps', () => {
    expect(announcementEmail({ kind: 'first_of_two', at, confirmedBy: 'email', link })).toEqual({
      subject: 'someone asked to start your messages again',
      text: [
        'On 24 December at 20:40 UTC, someone confirmed a code sent to this address and asked to start your DayFlow messages again. They said that your passkey and your authenticator app are lost.',
        'About 24 hours after this email was sent, they can use your authenticator app after all, or start a second wait of about 24 hours to use a code by email instead. You would get another email then. Your earlier messages may be gone for good at the end.',
        ...END,
      ].join('\n\n'),
    });
  });

  it('announces the second step', () => {
    const later = new Date(Date.UTC(2026, 11, 25, 21, 10)).toISOString();
    expect(announcementEmail({ kind: 'second', at: later, confirmedBy: 'email', link })).toEqual({
      subject: 'someone asked again to start your messages again',
      text: [
        'On 25 December at 21:10 UTC, someone confirmed a code sent to this address and started the second and last wait.',
        'About 24 hours after this email was sent, they can start your DayFlow messages again with one more code sent to this address. Your earlier messages may then be gone for good.',
        ...END,
      ].join('\n\n'),
    });
  });

  it('names no end, holds no code, and has the one link', () => {
    for (const kind of ['one', 'first_of_two', 'second'] as const) {
      const { text } = announcementEmail({ kind, at, confirmedBy: 'email', link });
      expect(text).toContain('about 24 hours after this email was sent'.slice(1));
      expect(text).toMatch(/gone for good/);
      expect(text).not.toMatch(/\b\d{6}\b|\d{3}[ -]\d{3}/);
      expect(text.match(/https?:\/\/\S+/g)).toEqual([link]);
      // The one time in it is that of the request, and it says UTC.
      expect(text.match(/\d{1,2}:\d{2}[^,]*/g)).toEqual(['20:40 UTC']);
    }
  });
});
