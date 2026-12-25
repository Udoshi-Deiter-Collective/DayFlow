/**
 * The wait before a weaker proof counts (D-40, D-41, D-44). Pure: what a stored wait is worth at one
 * moment, and how many starts are free. In Postgres, migration 012 holds the same rules and the
 * numbers; these functions are what the memory store runs, and what the tests pin down.
 *
 * A wait is no proof. When it is over, the person proves the weaker factor again, and only that
 * gives a permission.
 */

export const WAIT_MS = 24 * 60 * 60 * 1000;
/** How long a wait that is over can be used. */
export const USABLE_MS = 7 * 24 * 60 * 60 * 1000;
/** After the first use whose outcome is not a certain refusal, only this much longer. */
export const USED_MS = 24 * 60 * 60 * 1000;
/** A start that has not become a wait by then never will. */
export const ANNOUNCING_MS = 30_000;
export const STARTS_MAX = 3;
export const STARTS_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export type WaitEnd =
  'stopped' | 'factor_changed' | 'account' | 'stronger_used' | 'expired' | 'continued';

export type WaitState =
  | { readonly kind: 'waiting'; readonly endsAt: number }
  | { readonly kind: 'ready'; readonly usableUntil: number }
  | { readonly kind: 'over'; readonly reason: WaitEnd };

/** A wait as it is stored, once the email was taken and its times were set. */
export interface StoredWait {
  /** When the row was made, up to 10 seconds of sending before `startedAt`. */
  readonly createdAt: number;
  readonly endsAt: number;
  readonly usableUntil: number;
  /** Why it ended, if an earlier reading or a stop has ended it. */
  readonly reason: WaitEnd | null;
  /** When a permission of this wait first reached Synapse without a certain refusal. */
  readonly firstUsedAt: number | null;
}

/** What is read anew at every look at a wait. An event alone never keeps a wait alive. */
export interface WaitFacts {
  readonly now: number;
  /** The last time a passkey, authenticator or address was added, removed or replaced. */
  readonly lastFactorChangeAt: number | null;
  /** Not suspended and not due for deletion, now and at every moment since the row was made. */
  readonly accountAllowed: boolean;
}

/** Until when a wait can be used: never beyond its 7 days, and 24 hours from its first use. */
export const usableUntilOf = ({ usableUntil, firstUsedAt }: StoredWait): number =>
  firstUsedAt === null ? usableUntil : Math.min(usableUntil, firstUsedAt + USED_MS);

/**
 * The state of a wait at `facts.now`. The reasons are tried in this order, so that two at once
 * give the same answer everywhere: an end that is stored, the account, a factor, the time.
 */
export function waitState(wait: StoredWait, facts: WaitFacts): WaitState {
  if (wait.reason !== null) return { kind: 'over', reason: wait.reason };
  if (!facts.accountAllowed) return { kind: 'over', reason: 'account' };
  // From the making of the row, not from the start of the wait: the email is sent in between.
  if (facts.lastFactorChangeAt !== null && facts.lastFactorChangeAt >= wait.createdAt) {
    return { kind: 'over', reason: 'factor_changed' };
  }
  const usableUntil = usableUntilOf(wait);
  if (facts.now >= usableUntil) return { kind: 'over', reason: 'expired' };
  return facts.now >= wait.endsAt
    ? { kind: 'ready', usableUntil }
    : { kind: 'waiting', endsAt: wait.endsAt };
}

/** A start that counts towards the limit: 2 for the first of two steps, which keeps one free. */
export interface CountedStart {
  readonly at: number;
  readonly weight: number;
}

export interface Starts {
  readonly left: number;
  /** From when one start is free, or null if one is now. */
  readonly oneFrom: number | null;
  /** The same for two, which a start with two lost factors needs. */
  readonly twoFrom: number | null;
}

/** How many of the 3 starts in 30 days are free, and from when one or two are. */
export function startsOf(now: number, counted: readonly CountedStart[]): Starts {
  const within = counted
    .filter((start) => start.at > now - STARTS_WINDOW_MS)
    .sort((a, b) => a.at - b.at);
  const left = Math.max(0, STARTS_MAX - within.reduce((sum, start) => sum + start.weight, 0));
  /** The 30 days after the oldest starts that together free enough. */
  const freeFrom = (wanted: number): number | null =>
    within.reduce<{ readonly free: number; readonly from: number | null }>(
      (sum, start) =>
        sum.free >= wanted
          ? sum
          : { free: sum.free + start.weight, from: start.at + STARTS_WINDOW_MS },
      { free: left, from: null },
    ).from;
  return { left, oneFrom: freeFrom(1), twoFrom: freeFrom(2) };
}

/** `endsAt` plus 24 hours for each step that is still to come. Never earlier than what follows. */
export const earliestAt = (endsAt: number, step: { readonly at: number; readonly of: number }) =>
  endsAt + Math.max(0, step.of - step.at) * WAIT_MS;
