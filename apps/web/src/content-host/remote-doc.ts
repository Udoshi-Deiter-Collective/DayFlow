import * as Y from 'yjs';

/**
 * Apply changes from another device; returns the ones worth storing. A change this document already
 * has is dropped. One that waits for an earlier change is kept: Yjs applies it when that one arrives.
 */
export const absorb = (doc: Y.Doc, updates: readonly Uint8Array[]): readonly Uint8Array[] =>
  updates.filter((update) => {
    let changed = false;
    const note = (): void => {
      changed = true;
    };
    doc.on('update', note);
    try {
      Y.applyUpdate(doc, update);
    } finally {
      doc.off('update', note);
    }
    return changed || doc.store.pendingStructs !== null || doc.store.pendingDs !== null;
  });

/** The records whose content differs from `before`. */
export const changedSince = <T extends { readonly id: string }>(
  before: readonly T[],
  after: readonly T[],
): readonly T[] => {
  const known = new Map(before.map((r) => [r.id, JSON.stringify(r)]));
  return after.filter((r) => known.get(r.id) !== JSON.stringify(r));
};
