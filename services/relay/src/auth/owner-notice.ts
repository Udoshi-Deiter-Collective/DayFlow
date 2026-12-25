import type { FastifyBaseLogger } from 'fastify';
import type { Mailer } from '../mail/mailer.js';

/**
 * Tell the owner about a change to how their account opens. The change does not wait for the mail
 * server and does not fail with it. The error itself is not logged, because mail servers repeat the
 * address in it.
 */
export function notifyOwner(
  ctx: { readonly mailer: Mailer },
  log: FastifyBaseLogger,
  account: { readonly email: string },
  notice: { readonly event: string; readonly subject: string; readonly summary: string },
): void {
  const send = async (): Promise<void> =>
    ctx.mailer.sendSecurityAlert({
      to: account.email,
      subject: notice.subject,
      summary: notice.summary,
    });
  void send().catch(() => log.warn({ event: notice.event }, 'Security email could not be sent'));
}
