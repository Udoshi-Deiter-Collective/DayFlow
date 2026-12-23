export type TaskPriority = 'low' | 'normal' | 'high';
export type TaskRepeat = 'none' | 'daily' | 'weekday' | 'weekly' | 'monthly';
/** Local wall-clock due date: `YYYY-MM-DD`, optional `HH:MM`. */
export interface TaskDue {
  readonly date: string;
  readonly time: string | null;
}

export interface TaskRecord {
  readonly id: string;
  readonly title: string;
  readonly notes: string;
  readonly due: TaskDue | null;
  /** Minutes before due; null means no reminder. */
  readonly remindBeforeMin: number | null;
  readonly snoozedUntil: number | null;
  readonly repeat: TaskRepeat;
  /** Original day of month for monthly repeats. */
  readonly repeatDay: number | null;
  readonly priority: TaskPriority;
  readonly tags: readonly string[];
  readonly list: string;
  readonly parentId: string | null;
  readonly rank: number;
  readonly doneAt: number | null;
  readonly deletedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type TaskPatch = Partial<Omit<TaskRecord, 'id' | 'createdAt' | 'updatedAt'>>;
export type TaskCommand =
  | { readonly op: 'create'; readonly task: TaskRecord }
  | { readonly op: 'patch'; readonly id: string; readonly patch: TaskPatch }
  | { readonly op: 'complete'; readonly id: string; readonly copyId: string }
  | ({ readonly op: 'restore' } & TaskMutationResult);

/**
 * What a command changed, and enough to undo it: pass it back as a `restore`. `before` and `after`
 * hold the same tasks, so an undo reverts only the fields the command changed and keeps later edits.
 */
export interface TaskMutationResult {
  readonly before: readonly TaskRecord[];
  readonly after: readonly TaskRecord[];
  readonly created: readonly string[];
}
