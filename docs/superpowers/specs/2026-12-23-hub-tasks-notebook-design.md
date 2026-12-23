# Hub Tasks and Notebook: design

**Status:** design approved in conversation 2026-12-23. The separate content database in section 3 was approved the same day.
**Governing:** PRD §14.3, ADR-0001, ADR-0007, ADR-0012, ADR-0013, `DESIGN.md`.

## 1. Goal

Add a Tasks tab (to-dos and reminders) and a Notebook tab to the Hub. Both work offline and for guests.

| Phase | Ships |
|---|---|
| 1 | Content storage, Tasks, reminders, export, Glance handover |
| 2 | Notebook core, linked tasks, page links and backlinks |
| 3 | Attachments, notes created from calendar events and emails |
| 4 | End-to-end encrypted sync (separate security design) |

Each phase gets its own plan. Not included: Google Tasks, Microsoft To Do or Todoist sync, shared editing, Web Push, handwriting.

## 2. Libraries

| Need | Choice | Reason |
|---|---|---|
| Editor | Tiptap 3.35.3, MIT | Headless, so `DESIGN.md` applies. About 194 KB gzip over React and Yjs, with tables, checklists and Markdown (measured 2026-12-23). The `/` and `[[` menus use our own trigger: the Tiptap suggestion plugin also matched text after the cursor, and brought 10 KB of unused positioning code. |
| Task list | react-aria-components 1.23.0, Apache-2.0 | Keyboard and screen reader drag and drop. 78 KB gzip. |
| Date parsing | chrono-node 2.10.3, MIT | Runs on the device. 13 KB gzip (English). |
| Documents | yjs 13.6.33, MIT | Required by ADR-0007 for sync. |
| ZIP export | fflate 0.8.4, MIT | No dependencies. Loaded only when exporting files. |

Rejected: BlockNote (1.4 MB gzip in an unsplit test build, its own UI, GPL or paid multi-column), `@dnd-kit/react` (0.x), and `rrule` (no release since 2023, and four repeat rules do not need it).

## 3. Storage

**Change from the approved design.** The approved text put content in the existing SQLite worker as migration v5. `liveEngine.ts` calls `teardown()` on any engine, ingest or poll error, and that terminates the shared worker. A failed feed poll would therefore disable tasks and notes. Restoring a signals backup would also overwrite them.

Content instead gets its own database, worker and lock:

- database `/dayflow-content.db`, VFS pool `dayflow-content-opfs`, Web Lock and BroadcastChannel `dayflow-content`
- its own forward-only migration list, run by the existing `migrate()` with its backup and rollback
- no edits to `liveEngine.ts`, `leader.ts` or the signals schema

The cost is a second SQLite worker, opened when the browser is idle after the workspace loads.

**Source of truth.** Yjs documents, stored as appended binary updates and compacted periodically. SQL tables are projections for lists and search, and can be rebuilt from the documents. The update and its projection commit in one transaction. If that fails, the in-memory document is discarded and reloaded.

**Several tabs.** The tab holding the lock owns the worker. Other tabs send requests over the channel and get a reply. Every write carries an operation id, so a retry after the owner closes cannot apply twice.

**Scope.** Every row carries an account id or `guest`. After sign-in, the user is offered a move of guest content into the account. It never happens silently. Text still being typed in another tab follows its page to the account.

**Limits of protection.** Content is not encrypted on the device before phase 4. Anyone with access to the browser profile can read it.

## 4. Tasks

- **Fields:** title, notes, due date with optional time, reminder offset, priority (low, normal, high), tags, list, one level of subtasks, repeat (daily, weekday, weekly, monthly).
- **Due times are local wall-clock times.** "9:00" stays 9:00 after a time zone change.
- **Repeats:** completing one records a finished copy and advances the task to its next date after today. Monthly repeats remember the original day, so 31 January goes to 28 February and then 31 March.
- **Views:** Today (including overdue), Upcoming, All, Done. Reordering applies in All.
- **Undo:** every complete, delete and snooze can be undone. Deletes are soft.
- **Command tab:** overdue tasks and tasks due within 24 hours appear in the Action Queue. Timed tasks due on the selected day appear in the Today Agenda.

## 5. Reminders

- The check runs in every open workspace tab, not only in the Hub.
- A tab must claim a reminder in the database before showing it, so only one tab alerts.
- Reminders missed while DayFlow was closed appear as one in-app summary, not a burst of notifications.
- Date-only tasks remind at 09:00 local time.
- Permission is requested only when the user sets a reminder. If refused, the in-app alert still works.
- In privacy mode the notification says "A reminder is due" with no task text.

## 6. Notebook

- **Layout:** page tree, editor, and a panel for backlinks and linked tasks.
- **Baseline:** nested notebooks and pages, rich text, checklists, tables, code blocks, slash commands, tags, pinning, full-text search, autosave, trash with restore, Markdown export.
- **Linked tasks:** the page stores only the task id. Title, date and done state come from the task.
- **Links:** `[[` links to a page by id, so renaming a page does not break links.
- **Format version:** an editor deletes content types it does not know from a shared document. Each page therefore records the newest format saved in it, and an older build shows such a page read-only, from a copy.
- **Trash:** pages stay in the trash until restored. Permanent deletion is not in phase 2.
- **Attachments (phase 3):** on-device files, 10 MB each, added from the toolbar, the `/` menu, paste or drop. The bytes are files in the browser's private storage, named by a random id. The page stores the id, name, type, size and, for images, a description and dimensions. Files are only ever offered as downloads, never opened as pages.
- **Unused files:** removing a file from a page keeps the file, so Undo works. The trash view shows how much space unused files take and deletes exactly the files it named, and only after the user confirms. Files used by any page, trashed ones included, are never offered, nor are files less than a day old.
- **Notes from Hub items (phase 3):** "Take notes" on a calendar event or email copies title, time, place, people and link. Email bodies and event descriptions are not copied. Each event occurrence or email thread has one note: asking again opens it, and restores it if it was in the trash. If a guest and an account both have a note about the same item, moving guest content joins them into one page with both texts.

## 7. Glance

Glance keeps its chat, timers, waiting-on items and facts. Its tasks move to the shared store: existing ones are copied once per account and the originals are left in place. Glance shows and edits the whole list, but its sync and its assistant only get the tasks added in Glance. Its notes stay in Glance, and its AI cannot read Notebook pages.

## 8. Failure handling

- **Storage blocked or unavailable:** the tab says content cannot be saved in this browser and disables editing.
- **A write fails:** the typed text stays in the input, with a visible error and a Retry button.
- **Eviction:** DayFlow requests persistent storage on the first write and shows a notice if refused.
- **Export:** one click downloads all tasks and pages as JSON. When pages contain files, the download is a ZIP with the JSON and the files. A single page exports as Markdown, or as a ZIP when it contains files.

## 9. Verification

- Unit tests against real SQLite through `node:sqlite`, with injected clocks.
- Playwright: reload persistence, two tabs, keyboard-only reordering, reminders with a fake clock, privacy masking.
- axe: zero serious or critical findings in light and dark.
- New enforced bundle budgets. The main chunk stays within its current limit. The workspace and Notebook limits were raised to 72 KB and 288 KB before phase 3, by the owner's decision.
