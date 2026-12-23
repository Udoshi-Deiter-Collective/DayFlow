# Hub Tasks (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [x]`) syntax.

**Goal:** Ship a local-first Tasks tab in the Hub with reminders, multi-tab safety and export.

**Architecture:** A dedicated SQLite worker stores Yjs updates plus SQL projections. One tab owns the worker and other tabs call it over a BroadcastChannel. Pure modules hold date, reminder and queue logic, and the UI is a lazy Hub chunk.

**Tech stack:** React 19, sqlite-wasm, yjs 13.6.33, react-aria-components 1.23.0, chrono-node 2.10.3, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-hub-tasks-notebook-design.md`

**Rules for every task**
- Work in the `feature/hub-tasks-notebook` worktree. Check `git branch --show-current` before each commit.
- Write the listed tests first and watch them fail, then implement until they pass.
- Before each commit run `pnpm lint && pnpm typecheck && pnpm boundaries`.
- Named exports only. No `any`. No `Date.now()` in pure modules: pass `nowMs`.
- Do not edit `apps/web/src/workspace/glance/**` before Task 11.

## Files

| Path | Responsibility |
|---|---|
| `packages/store/src/db.ts` | Allow `Uint8Array` parameters |
| `packages/store/src/content/schema.ts`, `migrations.ts` | Content schema v1 |
| `packages/store/src/content/repo.ts` | Parameterized content SQL |
| `apps/web/src/content-host/task-types.ts` | Task and command types, payload guards |
| `apps/web/src/content-host/task-dates.ts` | Due, repeat and reminder arithmetic |
| `apps/web/src/content-host/task-doc.ts` | Yjs task document |
| `apps/web/src/content-host/content-ops.ts` | Operation dispatch and transactions |
| `apps/web/src/content-host/content-worker.ts` | Opens the content database |
| `apps/web/src/content-host/content-client.ts` | Ownership and cross-tab requests |
| `apps/web/src/workspace/tasks/tasksStore.ts` | React-facing store |
| `apps/web/src/workspace/tasks/quickAdd.ts` | Natural-language quick add |
| `apps/web/src/workspace/tasks/reminders.ts`, `ReminderHost.tsx` | Reminder loop and alerts |
| `apps/web/src/workspace/tasks/HubTasksTab.tsx`, `TaskRow.tsx`, `TaskEditor.tsx`, `tasks.css` | UI |

---

### Task 1: Binary parameters and content schema

**Files:** modify `packages/store/src/db.ts`, `packages/store/src/index.ts`; create `packages/store/src/content/{schema,migrations}.ts`; test `packages/store/src/content/migrations.test.ts`.

- [x] Write the failing test:

```ts
import { expect, it } from 'vitest';
import { openNodeDb } from '../db.js';
import { migrate } from '../migrations/run.js';
import { CONTENT_MIGRATIONS } from './migrations.js';

it('creates the content schema and round-trips bytes', async () => {
  const db = openNodeDb();
  await expect(migrate(db, CONTENT_MIGRATIONS)).resolves.toBe(1);
  db.prepare(
    'INSERT INTO content_update (scope, doc_id, seq, data) VALUES (?, ?, ?, ?)',
  ).run('guest', 'tasks', 1, new Uint8Array([0, 255, 7]));
  const row = db.prepare('SELECT data FROM content_update').get();
  expect([...(row?.['data'] as Uint8Array)]).toEqual([0, 255, 7]);
  db.close();
});
```

- [x] Run `pnpm test:store`. Expected: FAIL, `./migrations.js` not found.
- [x] In `db.ts` set `SqlParam = string | number | null | Uint8Array` and add `Uint8Array` to `Row`'s value union. Fix the type errors this raises by narrowing at the read site. Keep `DbClient.sourceExec` and `sourceQuery` limited to scalars.
- [x] Create `schema.ts`:

```ts
export const CONTENT_V1_SQL = `
CREATE TABLE content_update (
  scope TEXT NOT NULL, doc_id TEXT NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL,
  PRIMARY KEY (scope, doc_id, seq)
);
CREATE TABLE task (
  scope TEXT NOT NULL, id TEXT NOT NULL,
  due_date TEXT, due_time TEXT, done_at INTEGER, deleted_at INTEGER,
  rank REAL NOT NULL, record_json TEXT NOT NULL,
  PRIMARY KEY (scope, id)
);
CREATE INDEX idx_task_open ON task(scope, deleted_at, done_at, due_date);
CREATE TABLE reminder_claim (
  scope TEXT NOT NULL, task_id TEXT NOT NULL, fire_at INTEGER NOT NULL,
  PRIMARY KEY (scope, task_id, fire_at)
);
CREATE TABLE applied_op (
  op_id TEXT PRIMARY KEY, result_json TEXT NOT NULL, applied_at INTEGER NOT NULL
);
CREATE TABLE content_meta (
  scope TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (scope, key)
);`;
```

- [x] Create `migrations.ts`, then export `CONTENT_MIGRATIONS` from `index.ts`:

```ts
import type { Migration } from '../migrations/list.js';
import { CONTENT_V1_SQL } from './schema.js';

export const CONTENT_MIGRATIONS: readonly Migration[] = [
  { version: 1, up: (db) => db.exec(CONTENT_V1_SQL) },
];
```

- [x] Run `pnpm test:store`. Expected: PASS, including the existing v4 migration tests.
- [x] Commit: `feat(store): add content database schema`

### Task 2: Task types and date rules

**Files:** create `apps/web/src/content-host/{task-types,task-dates}.ts` and `task-dates.test.ts`.

- [x] Create `task-types.ts`:

```ts
export type TaskPriority = 'low' | 'normal' | 'high';
export type TaskRepeat = 'none' | 'daily' | 'weekday' | 'weekly' | 'monthly';
/** Local wall-clock due date: `YYYY-MM-DD`, optional `HH:MM`. */
export interface TaskDue { readonly date: string; readonly time: string | null }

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
  | { readonly op: 'restore'; readonly before: readonly TaskRecord[]; readonly created: readonly string[] };
/** Enough to undo a command: pass it back as a `restore`. */
export interface TaskMutationResult {
  readonly before: readonly TaskRecord[];
  readonly created: readonly string[];
}
```

- [x] Write the failing tests:

```ts
import { describe, expect, it } from 'vitest';
import { nextDue, reminderAtMs } from './task-dates';

describe('nextDue', () => {
  it('skips the weekend', () =>
    expect(nextDue({ date: '2027-01-01', time: '09:00' }, 'weekday', null, '2027-01-01'))
      .toEqual({ date: '2027-01-04', time: '09:00' }));
  it('returns to the 31st after February', () => {
    const feb = nextDue({ date: '2027-01-31', time: null }, 'monthly', 31, '2027-01-31');
    expect(feb.date).toBe('2027-02-28');
    expect(nextDue(feb, 'monthly', 31, '2027-02-28').date).toBe('2027-03-31');
  });
  it('jumps past missed dates', () =>
    expect(nextDue({ date: '2026-12-01', time: null }, 'daily', null, '2026-12-23').date)
      .toBe('2026-12-24'));
});

describe('reminderAtMs', () => {
  const base = { due: { date: '2027-01-05', time: null }, remindBeforeMin: 0, snoozedUntil: null };
  it('uses 09:00 for date-only tasks', () =>
    expect(reminderAtMs(base)).toBe(new Date(2027, 0, 5, 9, 0).getTime()));
  it('prefers the snooze time', () =>
    expect(reminderAtMs({ ...base, snoozedUntil: 42 })).toBe(42));
  it('is null without a reminder', () =>
    expect(reminderAtMs({ ...base, remindBeforeMin: null })).toBeNull());
});
```

- [x] Run `pnpm vitest run --project web task-dates`. Expected: FAIL.
- [x] Create `task-dates.ts`:

```ts
import type { TaskDue, TaskRecord, TaskRepeat } from './task-types';

const pad = (n: number): string => String(n).padStart(2, '0');
export const toLocalDate = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const parts = (date: string): readonly [number, number, number] => {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return [y, m, d];
};
/** Calendar arithmetic through the local Date constructor, so DST days stay one day long. */
const addDays = (date: string, n: number): string => {
  const [y, m, d] = parts(date);
  return toLocalDate(new Date(y, m - 1, d + n));
};
const addMonth = (date: string, day: number): string => {
  const [y, m] = parts(date);
  const lastDay = new Date(y, m + 1, 0).getDate();
  return toLocalDate(new Date(y, m, Math.min(day, lastDay)));
};
const isWeekend = (date: string): boolean => {
  const [y, m, d] = parts(date);
  const dow = new Date(y, m - 1, d).getDay();
  return dow === 0 || dow === 6;
};

/** The next occurrence strictly after both the current due date and `today`. */
export const nextDue = (
  due: TaskDue,
  repeat: Exclude<TaskRepeat, 'none'>,
  repeatDay: number | null,
  today: string,
): TaskDue => {
  let date = due.date;
  do {
    if (repeat === 'monthly') date = addMonth(date, repeatDay ?? parts(due.date)[2]);
    else date = addDays(date, repeat === 'weekly' ? 7 : 1);
    if (repeat === 'weekday') while (isWeekend(date)) date = addDays(date, 1);
  } while (date <= today);
  return { date, time: due.time };
};

export const dueAtMs = (due: TaskDue, fallbackTime: string): number => {
  const [y, m, d] = parts(due.date);
  const [hh = 0, mm = 0] = (due.time ?? fallbackTime).split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
};

export const reminderAtMs = (
  t: Pick<TaskRecord, 'due' | 'remindBeforeMin' | 'snoozedUntil'>,
): number | null => {
  if (t.snoozedUntil !== null) return t.snoozedUntil;
  if (t.due === null || t.remindBeforeMin === null) return null;
  return dueAtMs(t.due, '09:00') - t.remindBeforeMin * 60_000;
};
```

- [x] Run the tests. Expected: PASS. Repeat with `TZ=America/New_York` and `TZ=Pacific/Auckland`.
- [x] Commit: `feat(tasks): add task model and date rules`

### Task 3: Yjs task document

**Files:** add `yjs` 13.6.33 to `apps/web/package.json`; create `apps/web/src/content-host/task-doc.ts` and its test.

- [x] Write failing tests for: create then read; `patch` changes only named fields; completing a non-repeating task sets `doneAt`; completing a weekly task creates a done copy with `copyId` and advances the original; `restore` with a result undoes each command; two documents that patch different fields of one task and exchange updates end up identical with both changes.
- [x] Implement this interface:

```ts
export interface TaskDoc {
  readonly doc: Y.Doc;
  list(): readonly TaskRecord[];
  apply(cmd: TaskCommand, nowMs: number): TaskMutationResult & { readonly changed: readonly TaskRecord[] };
}
export const openTaskDoc = (updates: readonly Uint8Array[]): TaskDoc;
```

  Store `doc.getMap('tasks')` as `Y.Map<Y.Map<unknown>>`, one nested map per task and one key per field, and write only fields whose value changed. Run `apply` inside `doc.transact`. `complete` on a repeating task uses `nextDue` with `toLocalDate(new Date(nowMs))` and clears `snoozedUntil`. `restore` rewrites every `before` record and sets `deletedAt` on `created` ids. An unknown id throws `RangeError('unknown task')`.
- [x] Run `pnpm vitest run --project web task-doc`. Expected: PASS.
- [x] Commit: `feat(tasks): add Yjs task document`

### Task 4: Content operations

**Files:** create `packages/store/src/content/repo.ts` and `apps/web/src/content-host/content-ops.ts`; add `openMigratedContentDb` to `node-db.test-support.ts`; tests beside each.

- [x] Write failing tests for: tasks survive building a new handler over the same database; the same `opId` twice applies once and returns the first result; a projection write that throws leaves neither an update row nor an in-memory change; `reminder-claim` returns true once and then false; scopes never see each other's rows; `scope-adopt` moves guest tasks and leaves `guest` empty; malformed payloads throw `TypeError` before any write; after 200 updates one compacted row remains with the same tasks.
- [x] Implement:

```ts
export const CONTENT_OP_TYPES = [
  'tasks-list', 'task-mutate', 'reminder-claim', 'scope-adopt', 'content-export', 'meta-read', 'meta-write',
] as const;
export type ContentOpType = (typeof CONTENT_OP_TYPES)[number];
export const createContentHandler = (db: Db, clock: Clock): {
  handle(type: ContentOpType, payload: unknown): unknown;
};
```

  `task-mutate` takes `{ opId, scope, command }`. In one `BEGIN IMMEDIATE` transaction it returns the stored `applied_op` result if present; otherwise it applies the command, appends the update captured from the document's `update` event, upserts the changed `task` rows and records the result. On error it runs `ROLLBACK`, drops the cached document and rethrows. Payload limits: title 500 characters, notes 20,000, 20 tags of 40 characters, 500 `before` records. Follow the guard style in `store-host/board-ops.ts`. Prune `applied_op` rows older than 7 days on open.
- [x] Run `pnpm test:store && pnpm vitest run --project web content-ops`. Expected: PASS.
- [x] Commit: `feat(tasks): add transactional content operations`

### Task 5: Worker and cross-tab client

**Files:** create `content-worker.ts`, `content-client.ts`, `content-client.test.ts`; extract `wrapAsDb` from `store-host/db-worker.ts` into `store-host/opfs-db.ts` with the filename as a parameter.

- [x] Write failing tests with fake locks, channel and worker for: the owner calls the worker directly; a second tab gets its reply over the channel; a pending request is resent with the same `opId` when that tab becomes the owner; a request with no reply after 5 seconds rejects; malformed messages are ignored; a write notifies every tab; a worker that fails to open sets `status()` to `unavailable`.
- [x] Implement:

```ts
export type ContentStatus = 'starting' | 'ready' | 'unavailable';
export interface ContentClient {
  status(): ContentStatus;
  request<T>(type: ContentOpType, payload: unknown): Promise<T>;
  subscribe(fn: (change: { readonly scope: string } | 'status') => void): () => void;
  dispose(): void;
}
```

  Channel messages: `{ t: 'req', from, id, type, payload }`, `{ t: 'res', to, id, result | error }`, `{ t: 'changed', scope }`. The lock name, channel name and VFS name come from spec section 3. Without `navigator.locks` the tab opens the worker directly. The worker opens through `openSahPool`, then runs `migrate(db, CONTENT_MIGRATIONS)`.
- [x] Run `pnpm vitest run --project web`. Expected: PASS, including the existing store-host tests.
- [x] Commit: `feat(tasks): add content worker and cross-tab client`

### Task 6: Quick add

**Files:** add `chrono-node` 2.10.3; create `workspace/tasks/quickAdd.ts` and its test.

- [x] Write failing tests using Wednesday 2026-12-23 10:00 as now:

| Input | Expected |
|---|---|
| `Call lab friday 3pm` | title `Call lab`, due 2026-12-25 15:00 |
| `Renew passport !high #travel` | priority high, tag `travel`, no due date |
| `Water plants every week` | weekly, due 2026-12-23 |
| `Read "May report"` | title unchanged, no due date |
| `tomorrow` | title `tomorrow`, no due date |

- [x] Implement `parseQuickAdd(text: string, now: Date): QuickAddResult` with fields `title`, `due`, `repeat`, `priority`, `tags`. Import from `chrono-node/en` and pass `forwardDate: true`. Ignore quoted text. Accept a date only if a day or time was stated, and only if a title remains after removing it.
- [x] Run the test. Expected: PASS. Commit: `feat(tasks): add natural-language quick add`

### Task 7: Tasks tab

**Files:** add `react-aria-components` 1.23.0; create `tasksStore.ts`, `HubTasksTab.tsx`, `TaskRow.tsx`, `TaskEditor.tsx`, `tasks.css`; modify `HubView.tsx` (tab type, one tab button, one lazy panel); test `tasksStore.test.ts` and `apps/web/e2e/workspace-tasks.a11y.spec.ts`.

- [x] Write failing unit tests for `selectTasks(tasks, view, todayIso)` (Today includes overdue; Done sorts newest first; deleted tasks never appear) and `rankBetween(before, after)` (midpoint, both open ends, `null` when the gap is below 1e-6, which triggers renumbering).
- [x] Write failing Playwright tests for: add a task, reload, still there; complete then undo; reorder using only the keyboard; a task added in one tab appears in a second; privacy mode hides titles; axe has no serious or critical findings in light and dark.
- [x] Implement `HubTasksTab` with view buttons (`aria-pressed`, as in the other Hub tabs), a quick-add form that previews the parsed date before saving, a `GridList` with `useDragAndDrop` in the All view, and an editor panel for the remaining fields. Use `showUndoToast` for undo. Use only tokens from `DESIGN.md`, 44px targets and `prefers-reduced-motion`.
- [x] Implement the failure states in spec section 8, the persistent storage request on first write, the Export button (`content-export` as a JSON download) and the guest move prompt after sign-in.
- [x] Run `pnpm vitest run --project web && pnpm build && pnpm exec playwright test --project=a11y workspace-tasks`. Expected: PASS.
- [x] Commit: `feat(hub): add Tasks tab`

### Task 8: Command tab integration

**Files:** modify `hubCommandModel.ts`, `HubCommandDeck.tsx`, `HubView.tsx`; test `hubCommandModel.test.ts`.

- [x] Write failing tests for: an overdue task stays in `due_soon` however old it is; a task due in 25 hours is absent; tasks count under `work`; done and deleted tasks are absent; a timed task due on the selected day appears in the agenda without closing an open gap.
- [x] Add `kind: 'task'` to `CommandQueueItem` with `readonly task: TaskRecord`, a `tasks` input to `buildCommandQueue`, and a `task` row kind plus a `tasks` input to `buildTodayAgenda`. Default both inputs to `[]` so existing callers are unaffected.
- [x] Render Complete, Snooze and Open on task rows.
- [x] Run `pnpm vitest run --project web hubCommandModel`. Expected: PASS. Commit: `feat(hub): show due tasks in Command`

### Task 9: Reminders

**Files:** create `reminders.ts`, `reminders.test.ts`, `ReminderHost.tsx`; modify `WorkspaceApp.tsx` (one lazy mount, started when idle).

- [x] Write failing tests with a fake clock and claim function for: fires once at the due time; does not fire if the claim returns false; three reminders missed while closed give one summary; snoozing fires again at the new time; privacy mode omits the title; denied permission still shows the in-app alert; timers longer than 24 hours are re-armed instead of overflowing `setTimeout`.
- [x] Implement:

```ts
export interface ReminderDeps {
  readonly now: () => number;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (h: unknown) => void;
  readonly claim: (taskId: string, fireAt: number) => Promise<boolean>;
  readonly alert: (a: { readonly kind: 'due' | 'missed'; readonly tasks: readonly TaskRecord[] }) => void;
}
export const createReminderLoop = (deps: ReminderDeps): {
  update(tasks: readonly TaskRecord[]): void;
  /** Call on visibility change: background tabs throttle timers. */
  check(): void;
  dispose(): void;
};
```

  A reminder more than 5 minutes late counts as missed. Request notification permission only from the reminder control in `TaskEditor`.
- [x] Add a Playwright test: set a reminder with a controlled clock, open two tabs, and expect one alert in total.
- [x] Run both suites. Expected: PASS. Commit: `feat(tasks): add reminders`

### Task 10: Budgets and full gate

**Files:** modify `perf-budgets.json`, `docs/PERFORMANCE.md`, `scripts/check-perf-budgets.mjs`, `scripts/check-bundle-composition.mjs`.

- [x] Add an enforced `web-hub-tasks-gzip` budget of 122,880 bytes (120 KB). Measure the Tasks chunk plus every chunk it statically imports that the boot path does not already load.
- [x] Add `{ name: 'HubTasksTab', marker: 'df-tasks__quick-add' }` to `LAZY_SURFACES`.
- [x] Run `pnpm check`. Expected: every gate PASS. If a budget fails, reduce the code; do not raise the limit without approval.
- [x] Compare the main and workspace chunk sizes with `main` and put both figures in the commit body.
- [x] Commit: `chore(perf): enforce Tasks bundle budget`

### Task 11: Glance handover

> **As built.** The committed Glance syncs its tasks through the relay and gives them to its assistant, which it did not when this was written. Glance shows and edits the whole shared list, but sync and the assistant still get only tasks added in Glance (`glance:` ids). `glanceTasks.ts` holds the rules and `glanceTaskPort.ts` the storage. Glance notes stay in Glance.

**Start only when** the Glance v4 work is committed on `main`. Rebase first with `git fetch origin && git rebase main`, then re-read the committed `glanceStore.ts` and `glanceActions.ts`, because both were changing when this plan was written.

- [x] Write failing tests for `importGlanceTasks(store, nowMs)`: maps text, priority, due date, tag, done and created time; keeps ids as `glance:<id>` so a second import adds nothing; treats an unparseable `dueAt` as no due date and appends the original text to the notes; leaves the Glance payload unchanged.
- [x] Implement the import, run once per scope and recorded in `content_meta` under `glance-tasks-imported`.
- [x] Point Glance's task list, `/task`, assistant task actions and their undo at `tasksStore`. Timers and waiting-on items stay in Glance. Glance notes stay where they are until the Notebook ships in phase 2.
- [ ] Run `pnpm check` and the `workspace-*` Playwright specs. Expected: PASS. (`pnpm check` still stops at three lint errors in files outside this work, so its steps were run one by one. Nine browser tests fail as they did before this work.)
- [x] Commit: `feat(glance): use shared tasks`
