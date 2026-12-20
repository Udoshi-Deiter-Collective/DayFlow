/**
 * Action registry types (D-18, BOARD-07). Pure TS: the registry is read by the ⌘K palette, the
 * workspace dispatcher and the orphaned-action CI gate, so it must not depend on React or DOM.
 */

/** The eight registry group files. Each later plan appends only to the group it owns. */
export type ActionGroup =
  'nav' | 'widget' | 'board' | 'stage' | 'palette' | 'why' | 'tune' | 'privacy';

/** One user-invocable action. `id` is `group:verb`; `label` is the palette text (≤ 48 chars). */
export interface ActionDescriptor<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly group: ActionGroup;
  /** Display form of the single-key shortcut, when one exists (e.g. "P"). */
  readonly keys?: string;
  /** True when the action resolves against the focused Watch rather than the whole board. */
  readonly needsTarget: boolean;
  /** Extra palette search terms that are not in the label. */
  readonly keywords?: readonly string[];
}
