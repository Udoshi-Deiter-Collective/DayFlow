/** Test-only: a complete TaskRecord with overridable fields. */
import type { TaskRecord } from './task-types';

export const makeTask = (over: Partial<TaskRecord> = {}): TaskRecord => ({
  id: 't1',
  title: 'Call the lab',
  notes: '',
  due: null,
  remindBeforeMin: null,
  snoozedUntil: null,
  repeat: 'none',
  repeatDay: null,
  priority: 'normal',
  tags: [],
  list: 'Inbox',
  parentId: null,
  rank: 1,
  doneAt: null,
  deletedAt: null,
  createdAt: 1_000,
  updatedAt: 1_000,
  ...over,
});
