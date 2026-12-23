/** Field-level writes and undo shared by the task and page documents. */

import type * as Y from 'yjs';

/** Field values are small JSON (a due date, a tag list), so structural equality by JSON is enough. */
export const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** Write only the fields whose value changed; true when anything did. */
export const writeFields = (map: Y.Map<unknown>, fields: object): boolean => {
  const changed = Object.entries(fields).filter(([key, value]) => !same(map.get(key), value));
  for (const [key, value] of changed) map.set(key, value);
  return changed.length > 0;
};

/** The fields a command changed, at their earlier values. Without `after`, every field. */
export const revertOf = <T extends object>(before: T, after: T | undefined): Partial<T> =>
  Object.fromEntries(
    Object.entries(before).filter(([key, value]) => !same(value, after?.[key as keyof T])),
  ) as Partial<T>;
