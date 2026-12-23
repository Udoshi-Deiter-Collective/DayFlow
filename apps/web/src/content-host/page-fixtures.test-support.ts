/** Test-only: a complete PageRecord with overridable fields. */
import type { PageRecord } from './page-types';

export const makePage = (over: Partial<PageRecord> = {}): PageRecord => ({
  id: 'p1',
  title: 'Rounds',
  parentId: null,
  rank: 1,
  tags: [],
  pinned: false,
  formatVersion: 1,
  createdAt: 1_000,
  updatedAt: 1_000,
  deletedAt: null,
  ...over,
});
