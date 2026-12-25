/**
 * Which proof counts for starting messages again (D-34, D-40, D-41, D-45, D-46). Pure: the store reads
 * the facts of one account, and these functions name the one method, or say why there is none now.
 *
 * The order is passkey, authenticator, email. The choice stops at the first one that the account has
 * or has just lost, and never goes on to a weaker one from there.
 */

export type Method = 'passkey' | 'totp' | 'email';
type StrongMethod = Exclude<Method, 'email'>;

export interface FactorFacts {
  readonly now: number;
  /** When the first refresh session of the present family began. A refresh begins no new sign-in. */
  readonly sessionStartedAt: number;
  /** `id` is the WebAuthn credential ID, as the shared identity check limits by it. */
  readonly passkeys: readonly { readonly id: string; readonly createdAt: number }[];
  readonly totpVerifiedAt: number | null;
  /**
   * Null without a verified address. Otherwise the time of its last change, and 0 if it has been
   * the verified address since the account was created: the creation adds no factor.
   */
  readonly emailSince: number | null;
  /** From audit events: a passkey removed, a verified authenticator removed or replaced. */
  readonly lostFactors: readonly { readonly method: StrongMethod; readonly at: number }[];
}

export const SETTLED_MS = 24 * 60 * 60 * 1000;

export type MethodChoice =
  | {
      readonly kind: 'now';
      readonly method: StrongMethod;
      /** The passkeys that count. Empty for an authenticator. */
      readonly passkeyIds: readonly string[];
    }
  /** The 24-hour waiting period of D-40 and D-41, with an email at its start. */
  | {
      readonly kind: 'after_wait';
      readonly method: 'totp' | 'email';
      readonly why: 'only_email' | 'lost';
    }
  /** 24 hours after a factor was added, replaced or removed. Nothing is started. */
  | { readonly kind: 'settling'; readonly until: number }
  /** Older than 24 hours, but added or changed after this sign-in began. */
  | { readonly kind: 'sign_in_again'; readonly method: Method }
  /** Nothing that counts, and waiting changes nothing. */
  | { readonly kind: 'none' };

const NONE: MethodChoice = { kind: 'none' };

interface Credential {
  readonly id: string;
  readonly createdAt: number;
}

type Verdict =
  | { readonly kind: 'counts'; readonly ids: readonly string[] }
  | { readonly kind: 'settling'; readonly until: number }
  | { readonly kind: 'sign_in_again' }
  | { readonly kind: 'absent' };

/**
 * One factor by itself. A credential counts if it is older than the session and at least 24 hours
 * old. If none counts, a recent addition or loss makes the person wait; that goes before the advice
 * to sign in again, which would not help yet.
 */
function judge(
  { now, sessionStartedAt }: FactorFacts,
  credentials: readonly Credential[],
  lostAt: readonly number[],
): Verdict {
  const isAged = (c: Credential): boolean => now - c.createdAt >= SETTLED_MS;
  const counting = credentials.filter((c) => isAged(c) && c.createdAt < sessionStartedAt);
  if (counting.length > 0) return { kind: 'counts', ids: counting.map((c) => c.id) };

  const hasOnlyNew = credentials.length > 0 && !credentials.some(isAged);
  const ends = [
    ...(hasOnlyNew ? [Math.min(...credentials.map((c) => c.createdAt)) + SETTLED_MS] : []),
    ...lostAt.filter((at) => now - at < SETTLED_MS).map((at) => at + SETTLED_MS),
  ];
  if (ends.length > 0) return { kind: 'settling', until: Math.max(...ends) };
  return credentials.length > 0 ? { kind: 'sign_in_again' } : { kind: 'absent' };
}

const credentialsOf = (facts: FactorFacts, method: Method): readonly Credential[] => {
  if (method === 'passkey') return facts.passkeys;
  const since = method === 'totp' ? facts.totpVerifiedAt : facts.emailSince;
  return since === null ? [] : [{ id: method, createdAt: since }];
};

const lossesOf = (facts: FactorFacts, method: Method): readonly number[] =>
  facts.lostFactors.filter((lost) => lost.method === method).map((lost) => lost.at);

/** Email is never enough at once (D-41): at best it opens the wait. */
function emailChoice(facts: FactorFacts, why: 'only_email' | 'lost'): MethodChoice {
  const verdict = judge(facts, credentialsOf(facts, 'email'), []);
  if (verdict.kind === 'counts') return { kind: 'after_wait', method: 'email', why };
  if (verdict.kind === 'sign_in_again') return { kind: 'sign_in_again', method: 'email' };
  return verdict.kind === 'settling' ? verdict : NONE;
}

/** The answer of the first of `methods` that the account has or has just lost, or of email. */
function firstOf(
  facts: FactorFacts,
  methods: readonly StrongMethod[],
  isAfterLoss: boolean,
): MethodChoice {
  for (const method of methods) {
    const verdict = judge(facts, credentialsOf(facts, method), lossesOf(facts, method));
    if (verdict.kind === 'settling') return verdict;
    if (verdict.kind === 'sign_in_again') return { kind: 'sign_in_again', method };
    if (verdict.kind === 'counts') {
      // Below a lost factor only the authenticator can stand here, and it then needs the wait.
      if (isAfterLoss) return { kind: 'after_wait', method: 'totp', why: 'lost' };
      return { kind: 'now', method, passkeyIds: method === 'passkey' ? verdict.ids : [] };
    }
  }
  return emailChoice(facts, isAfterLoss ? 'lost' : 'only_email');
}

export function methodFor(facts: FactorFacts): MethodChoice {
  return firstOf(facts, ['passkey', 'totp'], false);
}

/**
 * The person says which factors are lost, strongest first: the next one below, always after a wait
 * (D-40, D-44). Only for an account whose strongest factor counts now. A list that leaves a factor
 * out, names one the account does not have, or starts with a weaker one gets `none`.
 */
export function methodAfterLoss(facts: FactorFacts, lost: readonly StrongMethod[]): MethodChoice {
  const strongest = methodFor(facts);
  if (strongest.kind !== 'now') return NONE;
  const said = lost.join(',');
  if (strongest.method === 'totp') {
    return said === 'totp' ? firstOf(facts, [], true) : NONE;
  }
  if (said === 'passkey') return firstOf(facts, ['totp'], true);
  const hasAuthenticator = facts.totpVerifiedAt !== null;
  return said === 'passkey,totp' && hasAuthenticator ? firstOf(facts, [], true) : NONE;
}

/**
 * Only for an interrupted first setup (D-46): the strongest method that is there and not reported
 * lost, whatever its age. Its answer is worth nothing by itself: the permission it leads to needs
 * the agreement of Synapse's records. No other code than that route may call it.
 */
export function methodForFirstSetup(
  facts: FactorFacts,
  lost: readonly StrongMethod[],
): { readonly method: Method; readonly passkeyIds: readonly string[] } | null {
  if (facts.passkeys.length > 0 && !lost.includes('passkey')) {
    return { method: 'passkey', passkeyIds: facts.passkeys.map((pk) => pk.id) };
  }
  if (facts.totpVerifiedAt !== null && !lost.includes('totp')) {
    return { method: 'totp', passkeyIds: [] };
  }
  return facts.emailSince === null ? null : { method: 'email', passkeyIds: [] };
}
