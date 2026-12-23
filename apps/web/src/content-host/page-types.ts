/** Raise when the editor gains a node or mark that older builds would delete. 2: attachments. */
export const PAGE_FORMAT = 2;

export const PAGE_TITLE_MAX = 300;
export const PAGE_TAGS_MAX = 20;

export interface PageRecord {
  readonly id: string;
  readonly title: string;
  readonly parentId: string | null;
  readonly rank: number;
  readonly tags: readonly string[];
  readonly pinned: boolean;
  readonly formatVersion: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
}
export type PagePatch = Partial<
  Pick<PageRecord, 'title' | 'parentId' | 'rank' | 'tags' | 'pinned'>
>;
export interface PageMutationResult {
  readonly before: readonly PageRecord[];
  readonly after: readonly PageRecord[];
  readonly created: readonly string[];
}
export type PageCommand =
  | { readonly op: 'create'; readonly page: PageRecord }
  | { readonly op: 'patch'; readonly id: string; readonly patch: PagePatch }
  /** Moves the page and every page under it to the trash. */
  | { readonly op: 'trash'; readonly id: string }
  /** Brings back the page and whatever was trashed with it. */
  | { readonly op: 'untrash'; readonly id: string }
  | ({ readonly op: 'restore' } & PageMutationResult);
