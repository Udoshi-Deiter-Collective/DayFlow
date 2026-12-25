---
phase: 04-chat-and-files
plan: 06
provides:
  - "dialogs for groups, block, remove, report and message settings, with props only"
  - "client.unsent: what a deletion of the local data would lose"
  - "files, steps and a check for the trial (Task 3 of 04-07)"
affects: [04-07, 04-10]
requirements-completed: []
completed: 2026-12-25
---

# Phase 4 Plan 06: Dialogs for Groups and Safety Summary

**Every dialog of M5 and M6 for the trial exists, and the preview of a report is read from the bytes that are sent**

Commits: `ece83bf`, `6763b5c` (sign-out), `018fc07` (groups), `a977ed5` (safety, settings), and the trial files of 04-07.

## Evidence
- 200 random reports, broken characters included: the relay's own `readReport` takes all of them, and the preview equals their content.
- All messenger browser tests: 87 passed, axe in both themes at 1280px and 320px.
- The Apache lines ran in the pinned httpd: `/v1/internal/` gets 403, `/v1/messenger/` is not in the log. The units and the Compose overlay are checked, not started.
- Package JS 370,410 of 400,000 bytes; first load +810 of 1,024 bytes. The dialogs are in no bundle before 04-07 connects them.

## For 04-07
- `cannotWrite` and `CANNOT_WRITE` in `groupModel.ts` are for the chat screen too. `nameOf` for groups answers null for an unknown name.
- `BlockDialog` holds "Report first" itself and calls `onHide` only after a yes. Load the dialogs lazily.

## Deviations
1. "…" beside a person in a group opens a screen in the same dialog, not a menu: `ActionMenu` is on the other branch.
2. A message keeps the text it had when the report was opened, so that nobody can delete the evidence meanwhile.
3. Under the Privacy Curtain, reporting, making a group and adding people ask to turn it off first.
4. One shared `dialogs.css` in place of two. Unblocking asks once more, with the text of M6.
5. DNS for `matrix.dayflow.my` exists already, unlike 04-OVERVIEW says.

## Bookmarked
- Leaving a chat deletes messages that still wait there, and the dialog does not say so.
- If the messenger cannot be opened at sign-out, the number of unsent messages is unknown and only the general warning shows.
- The name for messages is shown in the settings but cannot be changed there.
- `contactsApi.sendReport` knows "too large" only from the relay's code, not from a 413 of a proxy.
- `packages/core/src/tuning/codec.test.ts` failed once in the full run on a random value (seed -1779455580), then passed three times. Not touched by this plan.

## Self-Check: PASSED
