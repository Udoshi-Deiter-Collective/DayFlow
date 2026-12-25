import { describe, expect, it } from 'vitest';
import { a1Text, a2Steps, holdsEarlierKeys, needsMarkAnswer } from './startedAgain';

const when = (at: number): string => `<${at}>`;

describe('A1, "Was that you?"', () => {
  it('names the time of the relay and the old key', () => {
    expect(a1Text(1000, false, when)).toEqual([
      'On <1000>, someone passed the identity check on your account and started your messages again. Your old recovery key no longer works.',
      'Was that you?',
    ]);
  });

  it('speaks of the copy only where this browser holds it', () => {
    expect(a1Text(1000, true, when)[1]).toBe(
      'This device still has its copy of your earlier messages. Nothing is deleted while you decide.',
    );
    expect(a1Text(1000, false, when).join(' ')).not.toContain('copy');
  });
});

describe('A2, "Protect your account now"', () => {
  it('lists five steps', () => {
    expect(a2Steps(false)).toEqual([
      'Change the password of your email.',
      'Sign out every device you don’t know.',
      'Remove every passkey or authenticator app you don’t know.',
      'Tell your contacts in another way that messages from you may not be from you.',
      'Come back here and start again. You get a new recovery key that only you have. DayFlow may ask you to wait first.',
    ]);
  });

  it('asks to stay signed in where this browser holds the earlier keys', () => {
    expect(a2Steps(true)[1]).toBe(
      'Sign out every device you don’t know. Stay signed in on this one, because it still has your messages.',
    );
  });
});

describe('whether this browser holds keys from the earlier setup', () => {
  const local = (current: unknown, holdsStore: boolean | Error) => ({
    current: async () => current as { readonly deviceId: string } | null,
    holdsStore: async () => {
      if (holdsStore instanceof Error) throw holdsStore;
      return holdsStore;
    },
  });

  it('needs the stored IDs and the crypto database', async () => {
    expect(await holdsEarlierKeys(local({ deviceId: 'd1' }, true), 'ann')).toBe(true);
    expect(await holdsEarlierKeys(local(null, true), 'ann')).toBe(false);
    expect(await holdsEarlierKeys(local({ deviceId: 'd1' }, false), 'ann')).toBe(false);
  });

  it('counts as "no" where it is uncertain, so that the paragraph is left out', async () => {
    expect(await holdsEarlierKeys(local({ deviceId: 'd1' }, new Error('blocked')), 'ann')).toBe(
      false,
    );
    expect(await holdsEarlierKeys(local({ deviceId: 'd1' }, true), null)).toBe(false);
  });
});

describe('when the messages page asks first', () => {
  const mark = { id: 'm1', at: 1, byThisDevice: false, answer: null, mustAnswer: true } as const;

  it('asks a device that must answer, and one that said "No"', () => {
    expect(needsMarkAnswer(mark)).toBe(true);
    expect(needsMarkAnswer({ ...mark, mustAnswer: false, answer: 'not_me' })).toBe(true);
  });

  it('leaves the others alone', () => {
    expect(needsMarkAnswer(null)).toBe(false);
    expect(needsMarkAnswer({ ...mark, mustAnswer: false, answer: 'me' })).toBe(false);
    expect(needsMarkAnswer({ ...mark, mustAnswer: false, byThisDevice: true })).toBe(false);
  });
});
