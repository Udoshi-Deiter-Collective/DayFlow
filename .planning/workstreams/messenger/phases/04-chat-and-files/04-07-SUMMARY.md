---
phase: 04-chat-and-files
plan: 07
provides:
  - "every dialog of M5 and M6 opened from the page"
  - "browser-app-three.itest.ts: the whole trial with three people, behind server.mjs"
  - "scripts/deploy-web-dist.mjs and TRIAL.md without a build into the live folder"
affects: [04-08, 04-10, 08]
requirements-completed: []
completed: 2026-12-25
---

# Phase 4 Plan 07: First Trial Summary

**Three people can play the trial through in the app as built, and a block looks to the other person exactly like someone leaving both chats**

Commits: `d222735` (dialogs), `b484cca` (`/messages`, invite after Google), `4b10d9e` (deploy script), `2a17ed3` (Synapse), `3c6f9fc` (names of blocked people), `75301fb` (blocked site data), `371b0c2` (trial steps, network of the policy socket), `17c7de5`, `3c58cab`, `5c6df7b`, `bb4a9b8` (live tests).

## What the live test found
1. [Rule 1] Synapse answered a first sync from memory for two minutes. After a reload the app saw an old list of members and encrypted without a key for whoever had joined since: that message stayed unreadable for good. The cache is off now.
2. [Rule 1] A contact blocked from a message or a group was "Someone" in the list of blocked people. The fake relay had hidden this.

A review found: [Rule 1] the whole workspace stayed blank in a browser that blocks site data, now guarded and tested; [Rule 2] steps of TRIAL.md that went on after an error; [Rule 2] a policy socket open to every container on the server, now only to `10.187.64.0/24`.

## Evidence
- `browser-app-three.itest.ts`: link and code, chat of two, group of three, names of strangers, reply, reaction, edit, deletion, reload, report, block, unblock. The opened report equals the preview. Ben's screen and everything it announced equal a run in which Ann only left. No text and no name in either log or in Synapse; the relay's database holds the names, not the texts.
- On `bb4a9b8`, all exit 0: `pnpm lint`, `typecheck`, `boundaries`, web build, `test:bundle`, `test:perf`, `pnpm run check` (4,015 passed, 265 skipped), web tests (1,375), script tests (21). Package JS 373,246 of 400,000 bytes, messenger page 29,726 of 61,440, first load 1,022 of 1,024.
- `pnpm test:a11y` on `bb4a9b8`: **exit 1**, 416 of 418 passed. Chromium aborts open requests (`ERR_NETWORK_CHANGED`) when another test run on this machine changes its Docker networks. Recorded for `workspace-overrides`, and in the error of `messenger-chat`. Both tests passed when repeated.
- `test:relay:database`: exit 0 on `17c7de5` (1,696 passed); the relay's code has not changed since.
- Complete live run on `3c58cab`: 45 files, 761 of 761 passed, 162 Python tests, but **exit 1**, because a test helper answered a request of a page that was already closed (one unhandled rejection). Fixed in `5c6df7b`. A complete run has not been repeated since, as the coordinator decided.
- The five live files that use this helper: exit 0, 19 of 19, on the code of `bb4a9b8`. The first try had 8 failures: all pages shared one address and used up its 30 sign-in refreshes.

## Decisions
- No Content-Security-Policy was added: neither the site nor the repository has one, so nothing blocks the messenger. It belongs to Phase 8.
- The comparison covers the chats. In the contact list the two differ: whoever blocks disappears from it. Described in BOOKMARKS.md for a decision.

## Not tested
A complete live run with exit 0. Real Google sign-in with an invite (only the address handling). TRIAL.md on the server, above all the policy socket with its filter and firewall rule. Safari and Firefox, real phones.

## Self-Check: PASSED
