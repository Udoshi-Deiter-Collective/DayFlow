# Hub Notebook attachments and item notes (Phase 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Images and files on notebook pages, and notes started from calendar events and emails.

**Architecture:** File bytes live in the origin private file system, one file per random id, written by the content worker and read directly by any tab. The page body holds an `attachment` node with the id and display details; an `attachment` table tracks size, age and scope. A note from a Hub item is an ordinary page whose id is derived from the item, created together with its body in one transaction.

**Tech stack:** OPFS, Tiptap 3.35.3, yjs, fflate 0.8.4 (new, MIT, lazy), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-hub-tasks-notebook-design.md`, sections 6 and 8.

**Rules for every task:** the same as Phase 2. Toasts and logs never contain file names, titles or people.

## Decisions

| Question | Choice | Why |
|---|---|---|
| Bytes in SQLite or files? | Files | Each schema migration copies the whole database. The spec says files. |
| Who writes? | The content worker | Safari before 26 writes these files only from a worker. |
| Who reads? | Any tab, directly | Reading works everywhere, and avoids the five-second reply limit between tabs. |
| Write order | File, then table row, then page text | A crash can leave a file nobody uses, never a page pointing at nothing. |
| Is a file used? | Read every page document | A stale index must never cause a deletion. |
| Files on pages of another scope | Ids are random; reads are not scope-checked | Text typed in a tab while guest content moves must keep its files. |
| Page format | Raised to 2 | A Phase 2 editor would delete the new node. |
| SVG | Shown as a file | An SVG can carry scripts. |
| One note per item | Page id is a hash of the item | No schema change, and it stays one note after sync. |

## Files

| Path | Responsibility |
|---|---|
| `packages/store/src/content/attachments.ts`, `schema.ts`, `migrations.ts` | Schema v3 and its SQL |
| `apps/web/src/content-host/attachment-types.ts` | Limits, ids, shared types |
| `apps/web/src/content-host/attachment-files.ts` | OPFS read, write, delete |
| `apps/web/src/content-host/attachment-ops.ts` | Add, find unused, delete unused |
| `apps/web/src/content-host/page-body.ts`, `page-ops.ts` | Files in a body; create a page with a body |
| `apps/web/src/workspace/notebook/addFile.ts` | Checks a chosen file, measures images, stores it |
| `apps/web/src/workspace/notebook/editor/attachment.tsx`, `attachFiles.ts` | Node, its view, paste, drop and picker |
| `apps/web/src/workspace/notebook/UnusedFiles.tsx` | Confirmed deletion in the trash view |
| `apps/web/src/workspace/state/zip.ts` | ZIP for exports, loaded on demand |
| `apps/web/src/workspace/notebook/itemNote.ts`, `openItemNote.ts` | What a note copies; create, reopen or restore it |
| `CalendarStudio.tsx`, `MailStudio.tsx`, `HubView.tsx` | "Take notes" buttons |

## Tasks

- [x] **1. Storage.** Tests: v3 migrates a v2 database and keeps its pages; adding stores the bytes before the row; a retry stores one file; over 10 MB, a bad id or a non-file is refused; a failed write leaves no row; scope adoption takes the rows along. Then implement.
- [x] **2. Page body.** Tests: names and descriptions are searchable; `bodyFiles` finds ids in any node; a page created with a body is stored whole or not at all, and a body is refused on other commands. Then implement and raise `PAGE_FORMAT` to 2.
- [x] **3. Unused files.** Tests: files on live pages, trashed pages and pages of another scope are kept; files under a day old are kept; the delete call checks again rather than trusting the ids it was sent. Then implement.
- [x] **4. Editor.** Node and view, toolbar button, `/` item, paste, drop, image description.
- [x] **5. Export.** Tests: Markdown links to the files; ZIP contents read back byte for byte; long names keep their extension; missing files are reported. Then implement.
- [x] **6. Notes from Hub items.** Tests: what is copied and what is not; unsafe links are dropped; the same item gives the same id, different items do not. Then implement.
- [x] **7. Browser tests.** Image and file survive a reload; paste and drop; second tab adds a file; too-large file; description; removal, Undo and unused files; ZIP download; notes from an event and an email, reopened and restored; axe in light and dark.
- [x] **8. Final checks.** Full unit and browser suites, budgets, an independent review, screenshots at 390 and 1440.

## Changed after review

- Unused files are looked up again when the user presses the button, and only the files named in the question are deleted. The worker still checks that no page uses them.
- When a guest and an account both have a note about one item, moving guest content joins them into one page. It is live if either note was, and keeps both texts and all tags.
- IMAP emails are told apart by their Message-ID, or by folder and number when they have none.
- A file is added where the user put it even if another tab edits the page meanwhile, and typing continues below it.
