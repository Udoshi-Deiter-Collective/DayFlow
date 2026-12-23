# Hub Notebook (Phase 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Ship a local-first Notebook tab in the Hub: nested pages, rich text, search, page links with backlinks, and tasks linked to pages.

**Architecture:** Page details live in one Yjs document per scope (`pages`). Each page body is its own Yjs document (`page:<id>`), edited by Tiptap on the main thread and saved as binary updates through the existing content worker. The worker derives search text and links from the body in the same transaction, without loading the editor.

**Tech stack:** Tiptap 3.35.3, @tiptap/y-tiptap 3.3.3, yjs 13.6.33, react-aria-components 1.23.0 (Tree), SQLite FTS5, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-hub-tasks-notebook-design.md`, section 6.

**Rules for every task**
- Work in the `feature/hub-tasks-notebook` worktree. Check `git branch --show-current` before each commit.
- Write the listed tests first and watch them fail, then implement until they pass.
- Before each commit run `pnpm typecheck && pnpm boundaries` and Biome on the changed files.
- Named exports only. No `any`. No `Date.now()` in pure modules: pass `nowMs`.
- Do not edit `apps/web/src/workspace/glance/**`.
- Toasts, notifications and logs never contain page titles or text.

## Facts checked by prototype (2026-12-23)

| Question | Result |
|---|---|
| Editor size | 194 KB gzip over React and Yjs, with tables, checklists and Markdown |
| FTS5 | Present in `node:sqlite` and sqlite-wasm 3.55.0 |
| Reading a body without the editor | The walker in Task 3 equals `yXmlFragmentToProsemirrorJSON` |
| Unknown content | **An editor deletes nodes its schema lacks from the shared document.** Hence `formatVersion` below |
| Markdown | Export works. Import then export changes blank lines, so Markdown is export-only |

## Decisions

- **A notebook is a top-level page.** There is no second kind of object. Any page can hold pages.
- **`formatVersion`:** every page records the newest content format saved in it. An editor older than that opens the page read-only. Phase 3 raises the number when it adds attachments.
- **Links store ids only.** Titles and task state are looked up when shown.
- **Removing a task from a page never deletes the task.**
- **Trash keeps pages until the user restores them.** Permanent deletion is not in this phase.
- **Not in this phase:** images, attachments, notes from Hub items, Markdown import, sync, Glance access.

## Files

| Path | Responsibility |
|---|---|
| `packages/store/src/content/schema.ts`, `migrations.ts` | Content schema v2 |
| `packages/store/src/content/pages.ts` | Page, link and search SQL |
| `apps/web/src/content-host/page-types.ts`, `page-guards.ts` | Page types and payload checks |
| `apps/web/src/content-host/record-doc.ts` | Field writes and field-level undo shared with tasks |
| `apps/web/src/content-host/page-doc.ts` | Yjs page-details document |
| `apps/web/src/content-host/page-body.ts` | Body to JSON, search text and links |
| `apps/web/src/content-host/page-ops.ts` | Page operations, called by `content-ops.ts` |
| `apps/web/src/workspace/notebook/pagesStore.ts`, `notebookModel.ts` | React store; tree building and moves |
| `apps/web/src/workspace/notebook/bodySession.ts` | One open body: load, autosave, retry, merge |
| `apps/web/src/workspace/notebook/pageActions.ts`, `pageFocus.ts` | Actions with Undo; open a page from elsewhere |
| `apps/web/src/workspace/notebook/HubNotebookTab.tsx`, `PageTree.tsx`, `PageEditor.tsx`, `PageAside.tsx`, `notebook.css` | UI |
| `apps/web/src/workspace/notebook/editor/*` | Extensions, toolbar, suggestion menu, link and task nodes |

---

### Task 1: Schema v2 and page SQL

**Files:** modify `packages/store/src/content/{schema,migrations}.ts`, `packages/store/src/index.ts`; create `packages/store/src/content/pages.ts`, `pages.test.ts`; extend `migrations.test.ts`.

- [ ] Tests:
  - a v1 database holding one task and one update migrates to v2 with both intact
  - search finds `Résumé` from `resu`, ranks a title match above a body match, and ignores other scopes and trashed pages
  - queries such as `"`, `*`, `a OR`, `NEAR(` and an empty string never throw
  - renaming a page keeps its body searchable
  - replacing links removes the old ones, and backlinks leave out trashed pages
- [ ] Add to `schema.ts`. `n` is an explicit key because `VACUUM INTO` may renumber implicit rowids, which would detach the search rows:

```ts
export const CONTENT_V2_SQL = `
CREATE TABLE page (
  n INTEGER PRIMARY KEY, scope TEXT NOT NULL, id TEXT NOT NULL,
  deleted_at INTEGER, record_json TEXT NOT NULL, UNIQUE (scope, id)
);
CREATE TABLE page_link (
  scope TEXT NOT NULL, from_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('page', 'task')), to_id TEXT NOT NULL,
  PRIMARY KEY (scope, from_id, kind, to_id)
);
CREATE INDEX idx_page_link_to ON page_link(scope, kind, to_id);
CREATE VIRTUAL TABLE page_fts USING fts5(
  title, tags, body, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);`;
```

- [ ] Append `{ version: 2, up: (db) => db.exec(CONTENT_V2_SQL) }` to `CONTENT_MIGRATIONS`. Do not edit v1.
- [ ] Create `pages.ts` and export it from `index.ts`:

```ts
import type { Db } from '../db.js';

export type PageLinkKind = 'page' | 'task';
export interface PageLink {
  readonly kind: PageLinkKind;
  readonly id: string;
}
export interface PageProjection {
  readonly id: string;
  readonly deletedAt: number | null;
  readonly title: string;
  readonly tags: string;
  readonly json: string;
}
export interface PageHit {
  readonly id: string;
  /** Matches sit between U+0001 and U+0002; the caller turns them into elements, never HTML. */
  readonly snippet: string;
}

const rowOf = (db: Db, scope: string, id: string): number | null => {
  const row = db.prepare('SELECT n FROM page WHERE scope = ? AND id = ?').get(scope, id);
  return row ? Number(row['n']) : null;
};

export const upsertPageRecord = (db: Db, scope: string, p: PageProjection): void => {
  db.prepare(
    `INSERT INTO page (scope, id, deleted_at, record_json) VALUES (?, ?, ?, ?)
       ON CONFLICT (scope, id) DO UPDATE SET
         deleted_at = excluded.deleted_at, record_json = excluded.record_json`,
  ).run(scope, p.id, p.deletedAt, p.json);
  const n = rowOf(db, scope, p.id);
  if (n === null) throw new Error('page row missing after upsert');
  const updated = db
    .prepare('UPDATE page_fts SET title = ?, tags = ? WHERE rowid = ?')
    .run(p.title, p.tags, n);
  if (updated.changes === 0) {
    db.prepare(`INSERT INTO page_fts (rowid, title, tags, body) VALUES (?, ?, ?, '')`).run(
      n,
      p.title,
      p.tags,
    );
  }
};

/** Every page, trashed ones included: the caller separates them. */
export const listPageRecords = (db: Db, scope: string): readonly string[] =>
  db
    .prepare('SELECT record_json FROM page WHERE scope = ? ORDER BY n')
    .all(scope)
    .map((row) => String(row['record_json']));

export const writePageBody = (
  db: Db,
  scope: string,
  id: string,
  text: string,
  links: readonly PageLink[],
): void => {
  const n = rowOf(db, scope, id);
  if (n === null) throw new RangeError('unknown page');
  db.prepare('UPDATE page_fts SET body = ? WHERE rowid = ?').run(text, n);
  db.prepare('DELETE FROM page_link WHERE scope = ? AND from_id = ?').run(scope, id);
  const insert = db.prepare(
    'INSERT OR IGNORE INTO page_link (scope, from_id, kind, to_id) VALUES (?, ?, ?, ?)',
  );
  for (const link of links) insert.run(scope, id, link.kind, link.id);
};

/** Words only, each quoted, so user text can never reach the FTS5 query grammar. */
const toMatch = (query: string): string =>
  (query.match(/[\p{L}\p{N}]+/gu) ?? [])
    .slice(0, 12)
    .map((word) => `"${word}"*`)
    .join(' ');

export const searchPages = (db: Db, scope: string, query: string, limit = 50): readonly PageHit[] => {
  const match = toMatch(query);
  if (match === '') return [];
  return db
    .prepare(
      `SELECT page.id AS id, snippet(page_fts, 2, char(1), char(2), '…', 16) AS snippet
         FROM page_fts JOIN page ON page.n = page_fts.rowid
         WHERE page_fts MATCH ? AND page.scope = ? AND page.deleted_at IS NULL
         ORDER BY bm25(page_fts, 8.0, 4.0, 1.0) LIMIT ?`,
    )
    .all(match, scope, limit)
    .map((row) => ({ id: String(row['id']), snippet: String(row['snippet']) }));
};

/** Pages that are not in the trash and link to this page or task. */
export const pagesLinkingTo = (
  db: Db,
  scope: string,
  kind: PageLinkKind,
  id: string,
): readonly string[] =>
  db
    .prepare(
      `SELECT page.id AS id FROM page_link
         JOIN page ON page.scope = page_link.scope AND page.id = page_link.from_id
         WHERE page_link.scope = ? AND page_link.kind = ? AND page_link.to_id = ?
           AND page.deleted_at IS NULL
         ORDER BY page.n`,
    )
    .all(scope, kind, id)
    .map((row) => String(row['id']));
```

- [ ] Run `pnpm test:store`. Expected: PASS.
- [ ] Commit: `feat(store): add notebook pages, links and search`

### Task 2: Page details document

**Files:** create `apps/web/src/content-host/{page-types,page-guards,record-doc,page-doc}.ts`, `page-doc.test.ts`; modify `task-doc.ts`.

- [ ] Create `page-types.ts`:

```ts
/** Raise when the editor gains a node or mark that older builds would delete. */
export const PAGE_FORMAT = 1;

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
```

- [ ] Tests for `page-doc`:
  - two documents that edit different fields of one page merge with both edits
  - moving a page under itself or its own descendant throws and writes nothing
  - trash cascades to every depth; untrash brings back only pages trashed in the same action
  - untrash of a page whose parent is still in the trash moves it to the top level
  - undoing a move keeps a rename made after the move
  - undoing a create puts the page in the trash
- [ ] Move `same`, the changed-fields write and the field-level revert out of `task-doc.ts` into `record-doc.ts`, as `same`, `writeFields(map, fields): boolean` and `revertOf(before, after)`. The existing task tests must pass unedited.
- [ ] Implement `openPageDoc(updates)` with the shape of `openTaskDoc`: `{ doc, list, find, touch, apply(command, nowMs) }`. `touch(id, formatVersion, nowMs)` sets `updatedAt` only when it is over 5 minutes old, so autosave does not grow this document, and raises `formatVersion` but never lowers it.
- [ ] Implement `isPageCommand` in `page-guards.ts` in the style of `task-guards.ts`: unknown keys rejected; title up to 300 characters and allowed to be empty; at most 20 tags of 40; ids through `isId`; restore lists capped at 5,000.
- [ ] Commit: `feat(notebook): add page details document`

### Task 3: Read a page body without the editor

**Files:** create `apps/web/src/content-host/page-body.ts`, `page-body.test.ts`. Add the Tiptap packages to `apps/web/package.json` at exact versions.

- [ ] Install `@tiptap/{core,pm,react,starter-kit,suggestion,extensions,extension-table,extension-list,extension-collaboration,markdown}` at 3.35.3, `@tiptap/y-tiptap` 3.3.3 and `y-protocols`. Run `pnpm security:deps`. Review any package it reports before adding it to `pnpm-workspace.yaml`, with a dated note.
- [ ] Tests: compare `bodyToJson` with `yXmlFragmentToProsemirrorJSON` for a body with headings, overlapping marks, links, checklists, tables, code, a page link and a task reference. Check that text in neighbouring blocks and cells does not run together, and that links are unique.
- [ ] Implement:

```ts
import type { PageLink } from '@dayflow/store';
import * as Y from 'yjs';

export const BODY_FIELD = 'body';

export interface BodyNode {
  readonly type: string;
  readonly text?: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly marks?: readonly { readonly type: string; readonly attrs?: object }[];
  readonly content?: readonly BodyNode[];
}

/** y-tiptap adds `--` and an 8-character hash to a mark that may overlap itself. */
const markName = (key: string): string => key.replace(/--[a-zA-Z0-9+/=]{8}$/, '');
const hasKeys = (v: object): boolean => Object.keys(v).length > 0;

interface Delta {
  readonly insert: string;
  readonly attributes?: Readonly<Record<string, object | null>>;
}

const toNodes = (node: unknown): readonly BodyNode[] => {
  if (node instanceof Y.XmlText) {
    return (node.toDelta() as readonly Delta[]).map(({ insert, attributes }) => ({
      type: 'text',
      text: insert,
      ...(attributes === undefined
        ? {}
        : {
            marks: Object.entries(attributes).map(([key, attrs]) => ({
              type: markName(key),
              ...(attrs !== null && hasKeys(attrs) ? { attrs } : {}),
            })),
          }),
    }));
  }
  if (!(node instanceof Y.XmlElement)) return [];
  const attrs = node.getAttributes() as Readonly<Record<string, unknown>>;
  const content = node.toArray().flatMap(toNodes);
  return [
    {
      type: node.nodeName,
      ...(hasKeys(attrs) ? { attrs } : {}),
      ...(content.length > 0 ? { content } : {}),
    },
  ];
};

export const bodyToJson = (doc: Y.Doc): BodyNode => ({
  type: 'doc',
  content: doc.getXmlFragment(BODY_FIELD).toArray().flatMap(toNodes),
});

const isInline = (node: BodyNode): boolean =>
  node.type === 'text' || node.type === 'pageLink' || node.type === 'hardBreak';

/** Plain text for search: inline runs join, blocks are separated. */
export const bodyText = (node: BodyNode): string => {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const parts = node.content ?? [];
  return parts.map(bodyText).join(parts.every(isInline) ? '' : '\n');
};

export const bodyLinks = (root: BodyNode): readonly PageLink[] => {
  const found = new Map<string, PageLink>();
  const visit = (node: BodyNode): void => {
    const kind = node.type === 'pageLink' ? 'page' : node.type === 'taskRef' ? 'task' : null;
    const id = node.attrs?.[kind === 'page' ? 'pageId' : 'taskId'];
    if (kind !== null && typeof id === 'string') found.set(`${kind}:${id}`, { kind, id });
    node.content?.forEach(visit);
  };
  visit(root);
  return [...found.values()];
};
```

- [ ] Check that `content-worker-*.js` contains no ProseMirror code: add the marker `prosemirror` to the worker check in `scripts/check-bundle-composition.mjs`.
- [ ] Commit: `feat(notebook): derive search text and links from page bodies`

### Task 4: Page operations

**Files:** create `apps/web/src/content-host/page-ops.ts`, `page-ops.test.ts`; modify `content-protocol.ts`, `content-ops.ts`, `content-ops.test.ts`.

| Operation | Payload | Result |
|---|---|---|
| `pages-list` | `scope` | `PageRecord[]`, trash included |
| `page-mutate` | `opId, scope, command` | `PageMutationResult` |
| `page-read` | `scope, id, since: Uint8Array \| null` | `{ update: Uint8Array, formatVersion }` |
| `page-update` | `opId, scope, id, update, formatVersion` | `null` |
| `pages-search` | `scope, query` | `PageHit[]` |
| `page-backlinks` | `scope, kind, id` | page ids |

- [ ] Tests against `openNodeDb()`:
  - a body update survives a new handler on the same database, and its text and links are found
  - the same `opId` sent twice stores one update
  - corrupt bytes, an update over 4 MB and an unknown page are rejected, and the stored body is unchanged
  - a trashed page still accepts text, because the user may be typing while another tab trashes it
  - an update that fails halfway leaves no search text, link or in-memory edit behind
  - `page-read` with a state vector returns only what is missing
  - an update with a `formatVersion` below the page's is rejected
  - 200 updates compact to one with the same content
  - `scope-adopt` moves pages, bodies, links and search rows with tasks, and running it twice moves nothing more
- [ ] Give `createPageOps` the shared pieces from `content-ops.ts` (`db`, `clock`, `once`, the append-and-compact helper) as arguments. Clear its open documents in the same failure path as `docs.clear()`. Keep at most 8 bodies in memory.
- [ ] In `page-update`, apply the bytes to the worker's copy, then in one transaction: append the update, call `writePageBody`, call `touch`, and upsert the page record.
- [ ] Extend `content-export` to `version: 2` with `pages: { record, body: BodyNode }[]`.
- [ ] Commit: `feat(notebook): store pages through the content worker`

### Task 5: Say what changed

Typing in a page must not make the Tasks list, the Command tab and the reminder loop re-read the database on every save.

**Files:** modify `content-client.ts`, `content-client.test.ts`, `tasksStore.ts`, `ReminderHost.tsx`.

- [ ] Tests: a body save does not trigger `tasks-list`; a task change does not trigger `pages-list`; a malformed topic from the channel is dropped; `scope-adopt` announces both.
- [ ] Change the announcement:

```ts
export type ContentTopic = 'tasks' | 'pages' | 'body';
export type ContentChange =
  | { readonly scope: string; readonly topic: ContentTopic; readonly id: string | null }
  | 'status';
```

- [ ] `id` is set for `body` only. Replace `changedScopes` with a function that returns these for each operation. A body save also announces `pages` when `touch` changed the record.
- [ ] A tab left open from before this release does not know the new operations and drops them. When a page request times out, say: "Another DayFlow tab is out of date. Reload it, then try again."
- [ ] Commit: `refactor(content): announce tasks and pages separately`

### Task 6: Page store, tree model and body session

**Files:** create `pagesStore.ts`, `notebookModel.ts`, `bodySession.ts`, `pageActions.ts`, `pageFocus.ts` in `apps/web/src/workspace/notebook/`, with tests for the first three.

- [ ] Move the read loop shared with `createTasksStore` into `workspace/state/contentList.ts` and use it for both. The task store tests must pass unedited.
- [ ] `notebookModel.ts`: `buildTree(pages)`, `pathTo(pages, id)`, `planMove(pages, id, target, position)`, `newPage(input, nowMs)`, `pageLabel(page)` (`Untitled` when empty). Tests: sibling order; a page whose parent is missing or trashed shows at the top level; a parent cycle, possible once two devices sync, shows every page exactly once.
- [ ] `bodySession.ts`, tested with fake timers and a fake client:

```ts
export type SaveState = 'loading' | 'saved' | 'saving' | 'failed' | 'unavailable';
export interface BodySession {
  readonly doc: Y.Doc;
  getState(): { readonly save: SaveState; readonly readOnly: boolean };
  subscribe(fn: () => void): () => void;
  /** Save now: tab hidden, page switched, or Retry pressed. */
  flush(): Promise<void>;
  dispose(): Promise<void>;
}
```

  - local edits are merged and sent 600 ms after the last one, and at least every 5 s while typing
  - a failed save keeps its bytes and its `opId`; edits made meanwhile wait for the next batch
  - changes from another tab are fetched with the state vector, applied with a `REMOTE` origin and not sent back
  - `readOnly` is true when the page's `formatVersion` is above `PAGE_FORMAT`
  - switching pages flushes the old page first, and unsaved bytes outlive the component until they are saved
  - a `beforeunload` warning is registered only while something is unsaved
- [ ] `pageActions.ts` follows `taskActions.ts`: Undo for trash and move, Retry with the same `opId`.
- [ ] Commit: `feat(notebook): add page store and autosave session`

### Task 7: Notebook tab with tree and editor

**Files:** create `HubNotebookTab.tsx`, `PageTree.tsx`, `PageEditor.tsx`, `notebook.css`, `editor/extensions.ts`; modify `HubView.tsx`; create `apps/web/e2e/workspace-notebook.a11y.spec.ts`.

- [ ] Playwright tests:
  - create a page, type, reload, and the text is there
  - nest and reorder pages with the keyboard only
  - two tabs edit one page and both edits appear in both
  - closing the tab that owns the database does not interrupt saving in the other
  - the Privacy Curtain leaves no title or body text in the page
  - at 390 px wide the tree and editor are separate steps with a Back button
  - no serious axe findings in light and dark
- [ ] Add the tab between Tasks and Workspace. Load it with `lazy`, as `HubTasksTab` is. Check the tab bar at 390, 768 and 1024 px, because it now has six buttons.
- [ ] Extensions:

```ts
export const baseExtensions = (doc: Y.Doc): Extensions => [
  StarterKit.configure({
    undoRedo: false, // Collaboration brings an undo that leaves other tabs' edits alone.
    link: { openOnClick: false, protocols: ['http', 'https', 'mailto'] },
  }),
  TableKit.configure({ table: { resizable: false } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Placeholder.configure({ placeholder: 'Write, or type / for commands' }),
  Markdown,
  Collaboration.configure({ document: doc, field: BODY_FIELD }),
];
```

- [ ] Create the editor with `injectCSS: false` and `shouldRerenderOnTransaction: false`, and put its styles in `notebook.css` using tokens only. Do not mount it until the body has loaded, so it never writes an empty paragraph over a page still loading.
- [ ] Show the save state in words beside the title: Saving, Saved, or "Not saved" with Retry. Announce only failures to screen readers.
- [ ] Use a labelled toolbar, not a floating one, so it is reachable by keyboard and touch.
- [ ] While the Privacy Curtain is drawn, unmount the editor and tree labels, as Tasks does.
- [ ] Commit: `feat(hub): add Notebook tab`

### Task 8: Slash commands

**Files:** create `editor/SuggestionMenu.tsx`, `editor/suggestionModel.ts`, `editor/suggestionModel.test.ts`, `editor/slashCommands.ts`.

- [ ] Tests: filtering and ranking of items; arrow keys wrap; Enter and Tab choose; Escape closes and leaves the typed text; `/` inside a code block or in the middle of a word opens nothing.
- [ ] Commands: text, headings 1 to 3, bullet list, numbered list, checklist, quote, code block, table, divider. Tasks 9 and 10 add "Link to page", "New task" and "Link a task".
- [ ] `SuggestionMenu` is one listbox for slash, page and task menus. Focus stays in the editor, which points to the active option with `aria-activedescendant`. It repositions on scroll and stays inside the viewport.
- [ ] Commit: `feat(notebook): add slash commands`

### Task 9: Page links and backlinks

**Files:** create `editor/pageLink.tsx`, `PageAside.tsx`; modify `editor/extensions.ts`, `HubNotebookTab.tsx`.

- [ ] Playwright tests: `[[` finds a page and inserts a link; renaming the target updates the link text; the target lists the page under "Linked from"; a link to a trashed page says so and does not open; `[[New name` offers to create that page under the current one.
- [ ] `pageLink` is an inline atom with a single `pageId` attribute. Its view reads the title from the pages store. It is a real link for keyboard and screen readers.
- [ ] `PageAside` shows "Linked from" and "Tasks on this page", re-reading on `pages` and `body` announcements.
- [ ] Commit: `feat(notebook): add page links and backlinks`

### Task 10: Tasks on pages

**Files:** create `editor/taskRef.tsx`; modify `editor/slashCommands.ts`, `tasks/TaskEditor.tsx`, `HubView.tsx`.

- [ ] Playwright tests: `/task Call the lab tomorrow 9am` creates a dated task and shows it in the page; completing it in the page completes it in the Tasks tab, and the reverse; removing it from the page leaves it in Tasks; task details list the pages it is on and open them; a deleted task shows "This task was deleted".
- [ ] `taskRef` is a block atom with a single `taskId` attribute. Reuse `parseQuickAdd` for the text and `createTaskActions` for completing. Create the task first and insert the block only after it is saved, so a page never points to a task that does not exist.
- [ ] A plain checklist item stays part of the page. Only `/task` makes something that appears in Tasks and reminders. The menu text says so.
- [ ] Commit: `feat(notebook): link tasks to pages`

### Task 11: Search, tags, trash and export

**Files:** create `NotebookSearch.tsx`, `TrashView.tsx`, `exportPages.ts`, `exportPages.test.ts`; modify `GuestTasksPrompt.tsx`, `HubTasksTab.tsx`.

- [ ] Tests: search shows highlighted snippets as elements, not HTML; pinned pages and tag filters; trash and restore with children; Markdown export of a page with a page link and a linked task; the export file name strips unsafe characters; the guest prompt counts pages and tasks.
- [ ] Debounce search by 150 ms and ignore replies that arrive out of order.
- [ ] Markdown export writes a page link as its title and a linked task as `- [ ] Title`. The full JSON export covers tasks and pages.
- [ ] Rename `GuestTasksPrompt` to `GuestContentPrompt`, show it in both tabs, and add a browser test for the move after sign-in, which phase 1 did not cover.
- [ ] Commit: `feat(notebook): add search, trash and export`

### Task 12: Budgets and full verification

- [ ] Add `web-hub-notebook-gzip` to `perf-budgets.json` with a ceiling of 262,144 B (256 KB), gate it with `gateSurfaceGzip` on `chunk-HubNotebookTab-*.js`, and document it in `docs/PERFORMANCE.md`. Lower the ceiling once to see it fail.
- [ ] Add `{ name: 'HubNotebookTab', marker: 'df-notebook__tree' }` to `LAZY_SURFACES`. Confirm the main, workspace and Tasks chunks are within their current limits.
- [ ] Measure typing in a page of about 20,000 words: no save may block input for over 50 ms.
- [ ] Run typecheck, boundaries, core-purity, unit tests, tokens, palette, budgets, bundle, security and the full browser suite. Compare failures with the 9 already known on `e05eeed`.
- [ ] Check in a real browser: phone width, both themes, reduced motion, screen reader labels.
- [ ] Commit: `chore(perf): enforce Notebook bundle budget`
