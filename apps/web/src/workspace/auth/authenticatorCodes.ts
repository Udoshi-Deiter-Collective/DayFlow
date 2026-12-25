import { correction, generate } from 'lean-qr';
import type { TotpEnrollmentResponse } from '../api/authApi';

/** An open setup on this screen, with the time at which the relay forgets it. */
export interface OpenAuthenticatorSetup extends TotpEnrollmentResponse {
  readonly closesAt: number;
}

export type SetupEnd = 'gone' | 'changed' | 'unknown';

/** For a relay that does not say how long a setup stays open. */
const DEFAULT_SECONDS = 15 * 60;
/** Empty modules around a QR code, as its standard asks for. */
const QUIET_ZONE = 4;

export const RECOVERY_FILE_NAME = 'dayflow-recovery-codes.txt';

export const ENTRY_PROBLEMS = {
  notSixDigits: 'Type the 6 digits that the app shows for DayFlow now.',
  recoveryCode:
    'That is a recovery code. Keep it for when you lose your phone. Type the 6 digits that the app shows for DayFlow now.',
  setupKey:
    'That is the setup key. It belongs in the app, not here. Type the 6 digits that the app shows for DayFlow now.',
} as const;

const WRONG_CODE =
  'That code did not match. Wait until the app shows a new code, then type that one. If it still does not match, check that the clock on your phone is set automatically. Do not enter a recovery code or the setup key here.';
const USED_CODE =
  'That code was already used. Wait until the app shows a new code, then type that one.';
export const NO_ANSWER = 'DayFlow got no answer. Check your connection and try again.';

export const closingTime = (setup: { readonly expiresInSeconds?: number }, now: number): number =>
  now + (setup.expiresInSeconds ?? DEFAULT_SECONDS) * 1000;

export const groupKey = (secret: string): string => (secret.match(/.{1,4}/g) ?? []).join(' ');

const lettersAndDigits = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The code to send, or what is wrong with the entry. Recovery codes and the key never get sent. */
export function checkEntry(
  entry: string,
  { secret, recoveryCodes }: Pick<TotpEnrollmentResponse, 'secret' | 'recoveryCodes'>,
): { readonly code: string } | { readonly problem: string } {
  const typed = lettersAndDigits(entry);
  if (/^\d{6}$/.test(typed)) return { code: typed };
  const hasLetter = /[A-Z]/.test(typed);
  if (
    typed.includes(secret) ||
    (hasLetter && typed.length >= 4 && secret.includes(typed)) ||
    /^[A-Z2-7]{16,}$/.test(typed)
  ) {
    return { problem: ENTRY_PROBLEMS.setupKey };
  }
  // The second test finds codes of the app in use now, by the letters the relay makes them from.
  if (
    recoveryCodes.some((code) => lettersAndDigits(code) === typed) ||
    (hasLetter && /^[2-9A-HJKMNP-Z]{8}$/.test(typed))
  ) {
    return { problem: ENTRY_PROBLEMS.recoveryCode };
  }
  return { problem: ENTRY_PROBLEMS.notSixDigits };
}

/** What to say after the relay refused a code. `message` is its own text, for limits and the like. */
export const refusal = (code: string, message: string): string =>
  code === 'TOTP_INVALID' ? WRONG_CODE : code === 'TOTP_REPLAYED' ? USED_CODE : message;

/** Title and text for a setup that cannot be finished any more. */
export function endOfSetup(
  end: SetupEnd,
  replacesCurrent: boolean,
): { readonly title: string; readonly text: string } {
  if (end === 'unknown') {
    return {
      title: 'Check if the setup worked',
      text: 'DayFlow lost the connection while it checked your code, so the app may already be in use. Close this and look at the security log on this page. If the app is not listed there, start again.',
    };
  }
  const reason =
    end === 'changed'
      ? 'Your sign-in methods were changed in the meantime, so this setup was not used.'
      : 'It ran out of time or was started again in another window. Nothing was changed.';
  const current =
    replacesCurrent && end === 'gone' ? ' Your current app and its recovery codes still work.' : '';
  return {
    title: 'This setup is no longer open',
    text: `${reason}${current} If you already added DayFlow to the app, delete that entry there. The recovery codes from this setup do not work.`,
  };
}

/** The text file with recovery codes. It names neither the account nor the setup key. */
export const recoveryFile = (codes: readonly string[]): string =>
  `DayFlow recovery codes\n\nIf you lose your phone, use one of these instead of a code from your authenticator app.\nEach code works once. They start to work when the setup is finished.\n\n${codes.join('\n')}\n`;

/** The QR code as one SVG path, quiet zone included. It is made here and goes nowhere else. */
export function qrCode(uri: string): { readonly size: number; readonly path: string } {
  const code = generate(uri, { minCorrectionLevel: correction.M });
  let path = '';
  for (let y = 0; y < code.size; y += 1) {
    for (let x = 0; x < code.size; x += 1) {
      const start = x;
      while (code.get(x, y)) x += 1;
      if (x > start)
        path += `M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${x - start}v1h-${x - start}z`;
    }
  }
  return { size: code.size + 2 * QUIET_ZONE, path };
}
