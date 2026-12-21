/**
 * Privacy Curtain policy (TUNE-04, 05-25): which Watches the curtain hides, and the names it hides.
 *
 * Under the curtain, financial Watches (the default fintech desk, Ethereum, Prediction markets and
 * Solana, plus any custom Fintech or Markets Watch) and every Watch the user marked private show
 * `MASK` in place of their names, numbers and stories. Masking is structural: the text is replaced
 * in the DOM and the accessible name reads "Hidden by Privacy Curtain" (or "Hidden watch" where a
 * control is named after a Watch). Nothing relies on CSS blur.
 *
 * Toasts carry text composed by the action that raised them ("Muted World news"), so they are
 * masked at render from the set of curtained names. The workspace keeps that set current with
 * `setCurtainedNames`; it is empty while the curtain is off.
 */

import { MASK } from '@dayflow/ui';

/** The default Watches that hold money or market figures. */
export const FINANCIAL_WATCH_IDS: ReadonlySet<string> = new Set(['fintech', '1', '2', 'solana']);

/** Custom Watches of these kinds are financial too. */
const FINANCIAL_KINDS: ReadonlySet<string> = new Set(['Fintech', 'Markets']);

/** The accessible name of a control or row whose Watch name is hidden. */
export const HIDDEN_WATCH = 'Hidden watch';

export interface CurtainSubject {
  readonly id: string;
  readonly private?: boolean;
  readonly kind?: string;
}

export const isCurtained = (watch: CurtainSubject, curtainOn: boolean): boolean =>
  curtainOn &&
  (watch.private === true ||
    FINANCIAL_WATCH_IDS.has(watch.id) ||
    (watch.kind !== undefined && FINANCIAL_KINDS.has(watch.kind)));

/** A Watch name for an accessible label: "Hidden watch" when curtained. */
export const curtainedName = (
  watch: CurtainSubject & { readonly name: string },
  curtainOn: boolean,
): string => (isCurtained(watch, curtainOn) ? HIDDEN_WATCH : watch.name);

/** The sorted, de-duplicated names of the curtained Watches (none while the curtain is off). */
export const curtainedNamesFor = (
  watches: readonly (CurtainSubject & { readonly name: string })[],
  curtainOn: boolean,
): readonly string[] =>
  curtainOn
    ? [...new Set(watches.filter((w) => isCurtained(w, true)).map((w) => w.name))].sort()
    : [];

const EMPTY: readonly string[] = Object.freeze([]);
let names: readonly string[] = EMPTY;
const listeners = new Set<() => void>();

const sameNames = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((n, i) => n === b[i]);

export const setCurtainedNames = (next: readonly string[]): void => {
  const sorted = [...new Set(next)].sort();
  if (sameNames(sorted, names)) return;
  names = sorted.length === 0 ? EMPTY : Object.freeze(sorted);
  for (const listener of listeners) listener();
};

export const getCurtainedNames = (): readonly string[] => names;

export const subscribeCurtainedNames = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Replace every curtained name in `text` with `replacement` (MASK for visible text, HIDDEN_WATCH
 * for an accessible name); longer names first so none half-matches.
 */
export const maskCurtainedNames = (
  text: string,
  hidden: readonly string[] = names,
  replacement: string = MASK,
): string => {
  let out = text;
  const byLength = hidden.filter((n) => n.length > 0).sort((a, b) => b.length - a.length);
  for (const name of byLength) out = out.split(name).join(replacement);
  return out;
};
