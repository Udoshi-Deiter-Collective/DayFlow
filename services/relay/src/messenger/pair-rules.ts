export const AGE_BANDS = ['13-15', '16-17', '18+'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

/** `link` can be sent from anywhere; `code` lives for minutes and is meant to be read out in person. */
export type ContactMethod = 'link' | 'code';

/** A band that is missing may not message at all. Passed to SQL as jsonb, so there is one table. */
export type RuleTable = Readonly<
  Partial<Record<AgeBand, Readonly<Partial<Record<AgeBand, readonly ContactMethod[]>>>>>
>;

/**
 * How two people may become contacts, by age band. Counsel (H-5) may change these rules.
 * This is the only copy: everything else takes the table as an argument.
 * Keep it symmetric, because a contact has no direction.
 */
export const PAIR_RULES: Readonly<
  Record<AgeBand, Readonly<Record<AgeBand, readonly ContactMethod[]>>>
> = {
  '13-15': { '13-15': ['link', 'code'], '16-17': ['link', 'code'], '18+': ['code'] },
  '16-17': { '13-15': ['link', 'code'], '16-17': ['link', 'code'], '18+': ['code'] },
  '18+': { '13-15': ['code'], '16-17': ['code'], '18+': ['link', 'code'] },
};

/** Anything that is not the adult band counts as a minor, including a band added later. */
export const isMinorBand = (band: AgeBand): boolean => band !== '18+';

/** The rules in force. Without the minors setting, only adults are in the table. */
export function ruleTable(minorsEnabled: boolean): RuleTable {
  return minorsEnabled ? PAIR_RULES : { '18+': { '18+': PAIR_RULES['18+']['18+'] } };
}
