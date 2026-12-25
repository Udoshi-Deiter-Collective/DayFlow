import type { PathVariant, PublicMarks, RealState, Resume } from '../contract.js';
import type { ResultRecord } from '../local/records.js';

/** What `judge` says: a `Resume` without the two fields that come from the record. */
export type Judged =
  | { readonly kind: 'done'; readonly variant: PathVariant }
  | { readonly kind: 'unchanged' | 'finish' | 'needs_reset' | 'obsolete' | 'no_answer' };

/** The real state with the public marks of the same fresh answers. Null: no answer. */
export interface Found {
  readonly state: Exclude<RealState, { readonly kind: 'no_answer' }>;
  readonly marks: PublicMarks;
}

const areSame = (a: PublicMarks, b: PublicMarks): boolean =>
  a.storageKeyId === b.storageKeyId &&
  a.identityKey === b.identityKey &&
  a.backupVersion === b.backupVersion;

/** What really happened, not what was chosen: "lost" that ended with another backup is `no_backup`. */
export function variantOf(record: ResultRecord | null, marks: PublicMarks): PathVariant {
  if (record === null || record.path === 'setup') return 'setup';
  if (record.path === 'start_again') return 'start_again';
  const { backupVersion: before } = record.before;
  if (before !== null && marks.backupVersion === before) return 'lost';
  return record.reason === 'seen' ? 'seen' : 'no_backup';
}

/**
 * The table "Real state found" of 03-UI-SPEC.md, section 5. "Nothing changed" goes first and needs
 * all three marks: a complete setup that is the old one must never count as done.
 */
export function judge(record: ResultRecord, found: Found | null): Judged {
  if (found === null) return { kind: 'no_answer' };
  const { state, marks } = found;
  if (areSame(record.before, marks)) return { kind: 'unchanged' };
  // The identity is gone from the server. Nothing of the record applies any more.
  if (state.kind === 'no_keys') return { kind: 'obsolete' };
  if (state.kind === 'no_usable_setup') {
    if (state.holdsKeys) return { kind: 'finish' };
    // A new key changes no identity, so these keys were lost in another way (routing row 12).
    return { kind: record.path === 'new_key' ? 'obsolete' : 'needs_reset' };
  }
  if (state.thisDevice === 'ready') return { kind: 'done', variant: variantOf(record, marks) };
  // It holds the keys, and the signature that `resume` asked for has not arrived.
  if (state.thisDevice === 'unsigned') return { kind: 'no_answer' };
  return { kind: 'obsolete' };
}

/** A record that cannot be read. Its path is unknown, so the most careful text applies (K6). */
export const UNREADABLE: Resume = { path: 'start_again', reason: null, kind: 'no_answer' };
