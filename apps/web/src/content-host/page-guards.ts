/** Runtime guards for page payloads, checked before any write. See `task-guards.ts`. */

import {
  PAGE_TAGS_MAX,
  PAGE_TITLE_MAX,
  type PageCommand,
  type PagePatch,
  type PageRecord,
} from './page-types';
import { fieldsPass, type Guard, isId, isRecord, isStr, isTime, nullable } from './task-guards';

const LIMITS = { tags: PAGE_TAGS_MAX, tag: 40, restore: 5_000 } as const;

export const isFormatVersion = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 1_000;

const EDITABLE: Readonly<Record<keyof Required<PagePatch>, Guard>> = {
  // Empty is allowed: a new page has no title until the user writes one.
  title: (v) => typeof v === 'string' && v.length <= PAGE_TITLE_MAX,
  parentId: nullable(isId),
  rank: (v) => typeof v === 'number' && Number.isFinite(v),
  tags: (v) =>
    Array.isArray(v) && v.length <= LIMITS.tags && v.every((tag) => isStr(tag, LIMITS.tag)),
  pinned: (v) => typeof v === 'boolean',
};
const RECORD: Readonly<Record<keyof PageRecord, Guard>> = {
  ...EDITABLE,
  id: isId,
  formatVersion: isFormatVersion,
  createdAt: isTime,
  updatedAt: isTime,
  deletedAt: nullable(isTime),
};

const isPageRecord = (v: unknown): v is PageRecord =>
  isRecord(v) && Object.keys(v).length === Object.keys(RECORD).length && fieldsPass(v, RECORD);
const isList = (v: unknown, g: Guard): boolean =>
  Array.isArray(v) && v.length <= LIMITS.restore && v.every((item) => g(item));

export const isPageCommand = (v: unknown): v is PageCommand => {
  if (!isRecord(v)) return false;
  switch (v['op']) {
    case 'create':
      return isPageRecord(v['page']);
    case 'patch':
      return isId(v['id']) && isRecord(v['patch']) && fieldsPass(v['patch'], EDITABLE);
    case 'trash':
    case 'untrash':
      return isId(v['id']);
    case 'restore':
      return (
        isList(v['before'], isPageRecord) &&
        isList(v['after'], isPageRecord) &&
        isList(v['created'], isId)
      );
    default:
      return false;
  }
};
