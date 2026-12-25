import type {
  AccountProfileResponse,
  AuthProvidersResponse,
  OAuthProviderId,
  PasskeySummary,
} from '../api/authApi';
import { RelayApiError } from '../api/relayClient';

export interface AddFailure {
  readonly kind: 'exists' | 'stopped' | 'other';
  readonly text: string;
}

/** Why no passkey was added. The browser's own error is the `cause` of the one we get. */
export function addFailure(err: unknown): AddFailure {
  const cause = err instanceof Error ? err.cause : undefined;
  const name = cause instanceof Error ? cause.name : '';
  const code = err instanceof RelayApiError ? err.code : '';
  if (name === 'InvalidStateError' || code === 'PASSKEY_ALREADY_REGISTERED') {
    return {
      kind: 'exists',
      text: 'This device already has a DayFlow passkey. Nothing was added, and there is nothing you need to do.',
    };
  }
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return {
      kind: 'stopped',
      text: 'No passkey was added. The request was cancelled or took too long. You can try again.',
    };
  }
  const reason =
    err instanceof RelayApiError || cause !== undefined
      ? (err as Error).message
      : 'Check your connection and try again.';
  return { kind: 'other', text: `No passkey was added. ${reason}` };
}

const PROVIDERS: Readonly<Record<OAuthProviderId, string>> = {
  google: 'Google',
  microsoft: 'Microsoft',
  apple: 'Apple',
  github: 'GitHub',
};

/** What to say before the last passkey goes: every way to sign in that is left. */
export function lastPasskeyQuestion(
  { account, identities, totpEnabled }: AccountProfileResponse,
  available: AuthProvidersResponse,
): string {
  const linked = (Object.keys(PROVIDERS) as OAuthProviderId[]).filter(
    (id) => available.oauth?.[id] && identities.some(({ provider }) => provider === id),
  );
  const ways = [
    ...(available.email ? [`a code sent to ${account.email}`] : []),
    ...linked.map((id) => `your ${PROVIDERS[id]} account`),
  ];
  const left =
    ways.length > 0
      ? `Without it, you sign in with ${ways.join(' or ')}.`
      : 'Nothing else is left to sign in with, so you could lose access to your account. Add another passkey first.';
  const authenticator = totpEnabled
    ? ' Your authenticator app stays. It can confirm that it is you, but it cannot sign you in by itself.'
    : '';
  return left + authenticator;
}

const dateAndTime = (iso: string): string =>
  new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** With the time of day, because two passkeys from one browser have the same name. */
export function passkeyDates({ createdAt, lastUsedAt }: PasskeySummary): string {
  const used =
    lastUsedAt === undefined
      ? ''
      : lastUsedAt === null
        ? ' · Not used yet'
        : ` · Last used ${dateAndTime(lastUsedAt)}`;
  return `Added ${dateAndTime(createdAt)}${used}`;
}
