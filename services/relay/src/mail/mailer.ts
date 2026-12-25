import nodemailer, { type Transporter } from 'nodemailer';

export interface EmailChallengeMessage {
  readonly to: string;
  readonly code: string;
  readonly magicLink: string;
  readonly expiresMinutes: number;
  readonly registration?: boolean;
}

export interface WelcomeMessage {
  readonly to: string;
  readonly name: string;
  readonly webOrigin: string;
}

export interface SecurityAlertMessage {
  readonly to: string;
  readonly subject: string;
  readonly summary: string;
}

export interface IdentityCheckMessage {
  readonly to: string;
  readonly code: string;
  /** Completes “Use this code to …”. */
  readonly action: string;
  readonly expiresMinutes: number;
}

/** A security notice whose text is complete as it is: nothing is put around it. */
export interface TimedNoticeMessage {
  readonly to: string;
  /** Follows "DayFlow security notice: ". */
  readonly subject: string;
  readonly text: string;
}

export interface Mailer {
  sendEmailChallenge(msg: EmailChallengeMessage): Promise<void>;
  sendWelcome(msg: WelcomeMessage): Promise<void>;
  sendSecurityAlert(msg: SecurityAlertMessage): Promise<void>;
  sendIdentityCheck(msg: IdentityCheckMessage): Promise<void>;
  /**
   * For an email that something waits for inside a request. Resolves when the mail server has taken
   * the mail, and rejects if it has not within `TIMED_NOTICE_LIMIT_MS`, also if it may still do so
   * later. Taken is all that can be known; nobody can know that it was read.
   */
  sendTimedNotice(msg: TimedNoticeMessage): Promise<void>;
}

export const TIMED_NOTICE_LIMIT_MS = 10_000;

/** `sending`, or a rejection once `ms` have passed. The sending itself is not stopped by it. */
export function takenWithin<T>(sending: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The mail server took too long')), ms);
    sending.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('The mail was not taken'));
      },
    );
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function brandedEmail({
  webOrigin,
  heading,
  introduction,
  code,
  url,
  action,
  footer,
}: {
  webOrigin: string;
  heading: string;
  introduction: string;
  code?: string;
  url: string;
  action: string;
  footer: string;
}): string {
  return `<!doctype html><html lang="en"><body style="margin:0;background:#f7f2ee;color:#241916;font-family:Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f2ee;">
      <tr><td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;background:#ffffff;border:1px solid #e7d9d0;border-radius:20px;">
          <tr><td style="padding:28px 28px 22px;background:#30110e;border-radius:20px 20px 0 0;color:#fff4eb;font-size:20px;font-weight:bold;">
            <img src="${escapeHtml(webOrigin)}/dayflow-logo.png" alt="" width="44" height="44" style="vertical-align:middle;margin-right:12px;">DayFlow
          </td></tr>
          <tr><td style="padding:32px 28px;">
            <h1 style="margin:0 0 16px;font-size:28px;line-height:1.2;">${escapeHtml(heading)}</h1>
            <p style="margin:0 0 22px;font-size:16px;line-height:1.6;">${escapeHtml(introduction)}</p>
            ${code ? `<p style="margin:0 0 22px;padding:14px;background:#f7f2ee;border-radius:10px;font-family:monospace;font-size:27px;font-weight:bold;letter-spacing:4px;">${escapeHtml(code)}</p>` : ''}
            <table role="presentation" cellspacing="0" cellpadding="0"><tr>
              <td style="background:#9a2c19;border-radius:8px;">
                <a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 20px;color:#ffffff;font-weight:bold;text-decoration:none;">${escapeHtml(action)}</a>
              </td>
            </tr></table>
            <p style="margin:24px 0 0;font-size:14px;line-height:1.5;color:#5f4942;">${escapeHtml(footer)}</p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body></html>`;
}

/**
 * A person waits for some of these emails, and nodemailer waits up to ten minutes by default. The
 * SMTP URL can still set its own values. The web clients wait longer than the sum (45 seconds).
 */
export const SMTP_TIMEOUTS = {
  dnsTimeout: 5_000,
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 15_000,
} as const;

export function createSmtpMailer(
  smtpUrl: string,
  from: string,
  timeouts: Readonly<Record<keyof typeof SMTP_TIMEOUTS, number>> = SMTP_TIMEOUTS,
  timedNoticeLimitMs: number = TIMED_NOTICE_LIMIT_MS,
): Mailer {
  const transport: Transporter = nodemailer.createTransport({ url: smtpUrl, ...timeouts });

  return {
    async sendEmailChallenge(msg) {
      const heading = msg.registration ? 'Verify your email to join DayFlow' : 'Sign in to DayFlow';
      const introduction = msg.registration
        ? 'Welcome! Verify your email to open your personal DayFlow workspace.'
        : 'Use this one-time code on the sign-in page or open the secure link below.';
      const footer = `This code and link expire in ${msg.expiresMinutes} minutes. If you didn’t request this email, you can ignore it.`;
      await transport.sendMail({
        from,
        to: msg.to,
        subject: msg.registration ? 'Verify your DayFlow account' : 'Your DayFlow sign-in code',
        text: `${heading}\n\n${introduction}\n\nCode: ${msg.code}\n${msg.magicLink}\n\n${footer}`,
        html: brandedEmail({
          webOrigin: new URL(msg.magicLink).origin,
          heading,
          introduction,
          code: msg.code,
          url: msg.magicLink,
          action: msg.registration ? 'Verify my email' : 'Sign in to DayFlow',
          footer,
        }),
      });
    },

    async sendWelcome(msg) {
      const heading = `Welcome to DayFlow, ${msg.name}!`;
      const introduction =
        'Your account is ready. Pick a few interests, choose what deserves an alert, and make your board yours.';
      const url = `${msg.webOrigin}/login`;
      const footer = 'You can change your choices anytime from Tune or Account & Devices.';
      await transport.sendMail({
        from,
        to: msg.to,
        subject: 'Welcome to DayFlow',
        text: `${heading}\n\n${introduction}\n\nOpen DayFlow: ${url}\n\n${footer}`,
        html: brandedEmail({
          webOrigin: msg.webOrigin,
          heading,
          introduction,
          url,
          action: 'Open DayFlow',
          footer,
        }),
      });
    },

    async sendSecurityAlert(msg) {
      await transport.sendMail({
        from,
        to: msg.to,
        subject: `DayFlow security notice: ${msg.subject}`,
        text: [
          msg.summary,
          '',
          'Open Account & Devices in DayFlow to review active sessions or revoke any device you do not recognize.',
        ].join('\n'),
      });
    },

    async sendTimedNotice(msg) {
      const sending = transport.sendMail({
        from,
        to: msg.to,
        subject: `DayFlow security notice: ${msg.subject}`,
        text: msg.text,
      });
      const info: unknown = await takenWithin(sending, timedNoticeLimitMs);
      // One address: a server that refuses it has taken nothing.
      const { accepted, rejected } = (info ?? {}) as { accepted?: unknown; rejected?: unknown };
      const isRefused = Array.isArray(rejected) && rejected.length > 0;
      if (isRefused || (Array.isArray(accepted) && accepted.length === 0)) {
        throw new Error('The mail server refused the address');
      }
    },

    async sendIdentityCheck(msg) {
      await transport.sendMail({
        from,
        to: msg.to,
        subject: 'Confirm it is you in DayFlow',
        text: [
          `Use this code to ${msg.action} in DayFlow:`,
          '',
          msg.code,
          '',
          `It works for ${msg.expiresMinutes} minutes, only in the DayFlow window that asked for it. DayFlow never asks you to tell anyone this code.`,
          '',
          'If you did not ask for it, someone may be using your account. Do not share the code. Open Account & Devices in DayFlow and revoke any device you do not recognize.',
        ].join('\n'),
      });
    },
  };
}

export interface RecordedEmail {
  readonly kind: 'challenge' | 'security_alert' | 'welcome' | 'identity_check' | 'timed_notice';
  readonly to: string;
  readonly code?: string;
  readonly magicLink?: string;
  readonly subject?: string;
  readonly summary?: string;
}

export interface MemoryMailer extends Mailer {
  readonly sent: RecordedEmail[];
}

export function createMemoryMailer(): MemoryMailer {
  const sent: RecordedEmail[] = [];
  return {
    sent,
    async sendEmailChallenge(msg) {
      sent.push({
        kind: 'challenge',
        to: msg.to,
        code: msg.code,
        magicLink: msg.magicLink,
      });
    },
    async sendWelcome(msg) {
      sent.push({ kind: 'welcome', to: msg.to, subject: 'Welcome to DayFlow' });
    },
    async sendSecurityAlert(msg) {
      sent.push({
        kind: 'security_alert',
        to: msg.to,
        subject: msg.subject,
        summary: msg.summary,
      });
    },
    async sendIdentityCheck(msg) {
      sent.push({ kind: 'identity_check', to: msg.to, code: msg.code, summary: msg.action });
    },
    async sendTimedNotice(msg) {
      sent.push({ kind: 'timed_notice', to: msg.to, subject: msg.subject, summary: msg.text });
    },
  };
}
