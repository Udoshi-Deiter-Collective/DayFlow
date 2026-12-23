import type { StoredAccount } from './authStore';

/** Matches the longest scope the databases accept. */
const MAX_SCOPE_LEN = 128;

export const GUEST_SCOPE = 'guest';

/** Whose data this is: the account, or `guest`. Guest data never mixes with an account (T-05-13-04). */
export const accountScope = (account: Pick<StoredAccount, 'signedIn' | 'email'>): string =>
  account.signedIn && account.email
    ? `account:${account.email.trim().toLowerCase()}`.slice(0, MAX_SCOPE_LEN)
    : GUEST_SCOPE;
