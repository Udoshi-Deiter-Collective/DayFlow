import type { FastifyBaseLogger } from 'fastify';
import type { Mailer } from '../mail/mailer.js';
import { createQueueLoop } from './queue-loop.js';
import type { NoticeKind, ResetStore, SecurityNotice } from './reset-store.js';

/*
 * The emails about starting messages again (D-31, UI-SPEC M1 and A1). The job is written with the
 * yes to Synapse; this worker sends it. So no request waits for the mail server, and an email
 * survives a restart of the relay and an outage of the mail server: the store gives a job out again
 * after a growing pause until it is noted as sent.
 */
const INTERVAL_MS = 10_000;
const BATCH_SIZE = 10;

/** Why an email has to wait. Nothing about Matrix, and nothing about the person. */
export interface NoticeFailure {
  readonly reason: 'mail_unavailable';
}

const MONTHS = [
  ...['January', 'February', 'March', 'April', 'May', 'June'],
  ...['July', 'August', 'September', 'October', 'November', 'December'],
] as const;
const two = (value: number): string => String(value).padStart(2, '0');

/** "24 December at 20:40 UTC", wherever the relay runs: it does not know the reader's time zone. */
export function utcDateTime(at: string): string {
  const time = new Date(at);
  const day = `${time.getUTCDate()} ${MONTHS[time.getUTCMonth()]}`;
  return `${day} at ${two(time.getUTCHours())}:${two(time.getUTCMinutes())} UTC`;
}

const SECURE_YOUR_ACCOUNT =
  "Change the password of your email. Then sign out every device you don't know, and remove every passkey or authenticator app you don't know.";

/**
 * Subject and text, word for word from UI-SPEC. Only `replaced` says that messages were started
 * again, because only then is it certain. None of them holds a link.
 */
export function noticeEmail(
  kind: NoticeKind,
  at: string,
): { readonly subject: string; readonly summary: string } {
  const when = utcDateTime(at);
  if (kind === 'replaced') {
    return {
      subject: 'your messages were started again',
      summary: `On ${when}, your DayFlow messages were started again after an identity check. Your old recovery key no longer works. If this was you, there is nothing to do. If it wasn't, open DayFlow Messenger on a device where you are still signed in and choose "No, protect my account".`,
    };
  }
  const tried = `On ${when}, someone passed the identity check on your account and tried to start your messages again.`;
  const rest =
    kind === 'refused'
      ? [
          `${tried} It did not go through, and nothing was changed.`,
          `If this was you, you can try again in DayFlow Messenger. If it wasn't: ${SECURE_YOUR_ACCOUNT}`,
        ]
      : [
          `${tried} We can't say yet whether it went through.`,
          `If this was you, open DayFlow Messenger to see. If it wasn't, open it on a device where you are still signed in. If it asks "Was that you?", choose "No, protect my account". In any case: ${SECURE_YOUR_ACCOUNT}`,
        ];
  return { subject: 'someone tried to start your messages again', summary: rest.join('\n\n') };
}

export interface SecurityNoticeWorker {
  /** Send what is due until nothing is, the mail server stops answering or the store fails. */
  drainOnce(): Promise<void>;
  /** Drain soon, without waiting for it. */
  kick(): void;
  start(): void;
  /** Wait for the running batch. Emails left over stay in the store. */
  stop(): Promise<void>;
}

export function createSecurityNoticeWorker({
  store,
  mailer,
  log,
  intervalMs = INTERVAL_MS,
}: {
  readonly store: Pick<ResetStore, 'claimNotices' | 'finishNotice'>;
  readonly mailer: Pick<Mailer, 'sendSecurityAlert'>;
  readonly log: FastifyBaseLogger;
  readonly intervalMs?: number;
}): SecurityNoticeWorker {
  const send = async (notice: SecurityNotice): Promise<NoticeFailure | null> => {
    try {
      await mailer.sendSecurityAlert({ to: notice.to, ...noticeEmail(notice.kind, notice.at) });
    } catch {
      // The error of the mail library can repeat the address. The store gives the job out again.
      return { reason: 'mail_unavailable' };
    }
    // If this fails, the email goes out once more: twice is better than not at all.
    await store.finishNotice(notice.id, notice.kind);
    return null;
  };

  const loop = createQueueLoop<SecurityNotice, NoticeFailure>({
    claim: () => store.claimNotices(BATCH_SIZE),
    work: (rows) => Promise.allSettled(rows.map(send)),
    report: (failures) => {
      if (failures.length === 0) return;
      log.warn(
        { count: failures.length, reason: 'mail_unavailable' },
        'Security notices could not be sent yet',
      );
    },
    log,
    messages: { storeFailed: 'The queue of security notices is not available' },
    intervalMs,
  });

  return { drainOnce: loop.drainOnce, kick: loop.kick, start: loop.start, stop: loop.stop };
}
