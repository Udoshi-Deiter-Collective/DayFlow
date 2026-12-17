import nodemailer, { type Transporter } from 'nodemailer';

export interface EmailChallengeMessage {
  readonly to: string;
  readonly code: string;
  readonly magicLink: string;
  readonly expiresMinutes: number;
}

export interface SecurityAlertMessage {
  readonly to: string;
  readonly subject: string;
  readonly summary: string;
}

export interface Mailer {
  sendEmailChallenge(msg: EmailChallengeMessage): Promise<void>;
  sendSecurityAlert(msg: SecurityAlertMessage): Promise<void>;
}

export function createSmtpMailer(smtpUrl: string, from: string): Mailer {
  const transport: Transporter = nodemailer.createTransport(smtpUrl);

  return {
    async sendEmailChallenge(msg) {
      await transport.sendMail({
        from,
        to: msg.to,
        subject: `Your WidgetHub sign-in code: ${msg.code}`,
        text: [
          `Your WidgetHub sign-in code is: ${msg.code}`,
          '',
          `Or open this single-use sign-in link (valid for ${msg.expiresMinutes} minutes):`,
          msg.magicLink,
          '',
          'If you did not request this sign-in, you can ignore this message. Nothing on your account was changed.',
        ].join('\n'),
      });
    },

    async sendSecurityAlert(msg) {
      await transport.sendMail({
        from,
        to: msg.to,
        subject: `WidgetHub security notice: ${msg.subject}`,
        text: [
          msg.summary,
          '',
          'Open Account & Devices in WidgetHub to review active sessions or revoke any device you do not recognize.',
        ].join('\n'),
      });
    },
  };
}

export interface RecordedEmail {
  readonly kind: 'challenge' | 'security_alert';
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
    async sendSecurityAlert(msg) {
      sent.push({
        kind: 'security_alert',
        to: msg.to,
        subject: msg.subject,
        summary: msg.summary,
      });
    },
  };
}
