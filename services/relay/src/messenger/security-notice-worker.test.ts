import type { FastifyBaseLogger } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticeKind, SecurityNotice } from './reset-store.js';
import { createSecurityNoticeWorker, noticeEmail, utcDateTime } from './security-notice-worker.js';

const AT = '2026-12-24T20:40:31.000Z';
const KINDS: readonly NoticeKind[] = ['replaced', 'refused', 'unknown'];
const SECURE =
  "Change the password of your email. Then sign out every device you don't know, and remove every passkey or authenticator app you don't know.";

afterEach(() => {
  vi.useRealTimers();
});

describe('the three emails (UI-SPEC M1 and A1)', () => {
  it('says that messages were started again, only when that is certain', () => {
    expect(noticeEmail('replaced', AT)).toEqual({
      subject: 'your messages were started again',
      summary:
        'On 24 December at 20:40 UTC, your DayFlow messages were started again after an identity check. Your old recovery key no longer works. If this was you, there is nothing to do. If it wasn\'t, open DayFlow Messenger on a device where you are still signed in and choose "No, protect my account".',
    });
    for (const kind of ['refused', 'unknown'] as const) {
      const { subject, summary } = noticeEmail(kind, AT);
      expect(`${subject} ${summary}`).not.toContain('were started again');
      expect(subject).toBe('someone tried to start your messages again');
    }
  });

  it('says that nothing was changed, when Synapse refused', () => {
    expect(noticeEmail('refused', AT).summary).toBe(
      [
        'On 24 December at 20:40 UTC, someone passed the identity check on your account and tried to start your messages again. It did not go through, and nothing was changed.',
        `If this was you, you can try again in DayFlow Messenger. If it wasn't: ${SECURE}`,
      ].join('\n\n'),
    );
  });

  it('says that nobody can tell yet, when Synapse has not reported', () => {
    expect(noticeEmail('unknown', AT).summary).toBe(
      [
        "On 24 December at 20:40 UTC, someone passed the identity check on your account and tried to start your messages again. We can't say yet whether it went through.",
        `If this was you, open DayFlow Messenger to see. If it wasn't, open it on a device where you are still signed in. If it asks "Was that you?", choose "No, protect my account". In any case: ${SECURE}`,
      ].join('\n\n'),
    );
  });

  it.each(KINDS)('%s: holds no link, and names UTC', (kind) => {
    const { subject, summary } = noticeEmail(kind, AT);
    expect(`${subject} ${summary}`).not.toMatch(/https?:|www\.|\.net|\.com|\//);
    expect(summary.startsWith('On 24 December at 20:40 UTC, ')).toBe(true);
  });

  it('gives the time in UTC, also when the process runs in another time zone', () => {
    const before = process.env['TZ'];
    try {
      for (const zone of ['Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Kolkata']) {
        process.env['TZ'] = zone;
        expect(new Date(AT).getHours()).not.toBe(20);
        expect(utcDateTime(AT)).toBe('24 December at 20:40 UTC');
        expect(utcDateTime('2027-01-01T00:05:00.000Z')).toBe('1 January at 00:05 UTC');
        expect(utcDateTime('2026-12-31T23:59:59.999Z')).toBe('31 December at 23:59 UTC');
      }
    } finally {
      if (before === undefined) delete process.env['TZ'];
      else process.env['TZ'] = before;
    }
  });
});

describe('the worker', () => {
  const TO = 'person@example.test';
  /** A queue like the store's: a claimed job comes back after a pause unless it is finished. */
  const setup = (kinds: readonly NoticeKind[] = ['unknown']) => {
    const pauseMs = 60_000;
    let jobs = kinds.map((kind, i) => ({
      id: `n${i}`,
      kind,
      dueAt: 0,
      attempts: 0,
      isSent: false,
    }));
    const sent: { to: string; subject: string; summary: string }[] = [];
    const lines: object[] = [];
    const flags = { isMailDown: false, failFinish: 0, failClaim: false };
    const store = {
      claimNotices: async (limit: number): Promise<readonly SecurityNotice[]> => {
        if (flags.failClaim) throw new Error(`database is down for ${TO}`);
        const due = jobs.filter((j) => !j.isSent && j.dueAt <= Date.now()).slice(0, limit);
        jobs = jobs.map((j) =>
          due.includes(j) ? { ...j, attempts: j.attempts + 1, dueAt: Date.now() + pauseMs } : j,
        );
        return due.map((j) => ({
          id: j.id,
          to: TO,
          kind: j.kind,
          at: AT,
          attempts: j.attempts + 1,
        }));
      },
      finishNotice: async (id: string): Promise<void> => {
        if (flags.failFinish > 0) {
          flags.failFinish -= 1;
          throw new Error('database is down');
        }
        jobs = jobs.map((j) => (j.id === id ? { ...j, isSent: true } : j));
      },
    };
    const mailer = {
      sendSecurityAlert: async (msg: { to: string; subject: string; summary: string }) => {
        if (flags.isMailDown) throw new Error(`could not deliver to ${msg.to}`);
        sent.push(msg);
      },
    };
    const note = (level: string) => (fields: object, message: string) => {
      lines.push({ level, ...fields, message });
    };
    const log = { warn: note('warn'), error: note('error') } as unknown as FastifyBaseLogger;
    const worker = createSecurityNoticeWorker({ store, mailer, log, intervalMs: 50 });
    return { worker, sent, lines, flags, pauseMs, unsent: () => jobs.filter((j) => !j.isSent) };
  };

  it('sends each email that is due once, with the text for what is known', async () => {
    const { worker, sent, unsent } = setup(['replaced', 'refused', 'unknown']);
    await worker.drainOnce();
    expect(sent).toEqual(KINDS.map((kind) => ({ to: TO, ...noticeEmail(kind, AT) })));
    expect(unsent()).toEqual([]);
    await worker.drainOnce();
    expect(sent).toHaveLength(3);
  });

  it('tries for more than a day while the mail server is down, and sends once when it is back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { worker, sent, flags, lines, pauseMs } = setup();
    flags.isMailDown = true;
    let tries = 0;
    for (let passed = 0; passed < 25 * 60 * 60_000; passed += pauseMs * 30) {
      await worker.drainOnce();
      tries += 1;
      vi.setSystemTime(Date.now() + pauseMs * 30);
    }
    expect(sent).toEqual([]);
    expect(lines).toHaveLength(tries);
    expect(lines[0]).toEqual({
      level: 'warn',
      count: 1,
      reason: 'mail_unavailable',
      message: 'Security notices could not be sent yet',
    });

    flags.isMailDown = false;
    await worker.drainOnce();
    expect(sent).toHaveLength(1);
    vi.setSystemTime(Date.now() + pauseMs * 30);
    await worker.drainOnce();
    expect(sent).toHaveLength(1);
  });

  it('may send twice when the relay fails between sending and noting it, never zero times', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { worker, sent, flags, lines, pauseMs, unsent } = setup();
    flags.failFinish = 1;
    await worker.drainOnce();
    expect(sent).toHaveLength(1);
    expect(unsent()).toHaveLength(1);
    expect(lines).toEqual([
      {
        level: 'error',
        reason: 'store_failed',
        message: 'The queue of security notices is not available',
      },
    ]);
    vi.setSystemTime(Date.now() + pauseMs + 1);
    await worker.drainOnce();
    expect(sent).toHaveLength(2);
    expect(unsent()).toEqual([]);
  });

  it('never rejects, and logs neither an address nor the words of an error', async () => {
    const { worker, flags, lines } = setup();
    flags.failClaim = true;
    await expect(worker.drainOnce()).resolves.toBeUndefined();
    flags.failClaim = false;
    flags.isMailDown = true;
    await worker.drainOnce();
    expect(lines).toHaveLength(2);
    expect(JSON.stringify(lines)).not.toMatch(/example\.test|deliver|database/);
  });

  it('looks by itself once started, at once when kicked, and not after it was stopped', async () => {
    const { worker, sent, flags } = setup(['refused']);
    flags.isMailDown = true;
    worker.start();
    worker.kick();
    await vi.waitFor(() => expect(flags.isMailDown).toBe(true));
    flags.isMailDown = false;
    // The job comes back after its pause; the timer finds it without a kick.
    const real = Date.now;
    const skip = vi.spyOn(Date, 'now').mockImplementation(() => real() + 10 * 60_000);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    skip.mockRestore();
    await worker.stop();
    worker.kick();
    await worker.stop();
    expect(sent).toHaveLength(1);
  });
});
