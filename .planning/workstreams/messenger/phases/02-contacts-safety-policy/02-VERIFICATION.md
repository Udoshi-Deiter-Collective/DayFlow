---
phase: 02-contacts-safety-policy
verified: 2026-12-24T23:30:00Z
status: human_needed
score: 5/5 success criteria verified (server side)
overrides_applied: 0
deferred:
  - truth: "Blocking stops calls (MSG-156)"
    addressed_in: "Phase 6"
    evidence: "Phase 6 goal: 'Contacts can hold encrypted one-to-one calls and conferences'. No call exists yet. The server already refuses the room and every call-related state event."
  - truth: "A report equals the on-screen preview (MSG-159)"
    addressed_in: "Phase 4"
    evidence: "Phase 4 criterion 4: 'Block, report and leave are reachable within two actions of any message'; checklist item in docs/DayFlow-Messenger-Plan.md"
  - truth: "Guest links are off for under-18s (MSG-158)"
    addressed_in: "Phase 7"
    evidence: "Phase 7 goal covers guest links; checklist item 'guest links off for people under 18'"
warnings:
  - id: W-1
    severity: medium
    issue: "After a removal or block, and until the relay has left the room, the other person can invite a third account into a 'group' of two. The line then reopens for good."
    where: "services/relay/src/messenger/policy.ts:213 (mayEnter), services/relay/src/messenger/room-cleanup.ts:59"
  - id: W-2
    severity: medium
    issue: "To-device messages are checked for who, not for what: any type and any readable content passes between people who share a room."
    where: "deploy/synapse/dayflow_policy/to_device.py:49"
  - id: W-3
    severity: medium
    issue: "CI has no Postgres and never runs the live suite, so 253 relay tests are skipped there."
    where: ".github/workflows/ci.yml:146"
  - id: W-4
    severity: low
    issue: "The owner has been asked about D-45, but not about D-30/D-56 (adults in a shared group of three or more)."
    where: ".planning/workstreams/messenger/STATE.md:120"
  - id: W-5
    severity: low
    issue: "Planning records are out of date or contradict each other."
    where: ".planning/workstreams/messenger/STATE.md, ROADMAP.md"
human_verification:
  - test: "Product owner confirms D-45: in a group with a minor, a blocked person may work out that they were blocked"
    expected: "A recorded yes or no. It limits 'the blocked person is not told' in success criterion 3"
    why_human: "A choice between safety and secrecy"
  - test: "Product owner confirms D-30 and D-56: in a shared group of three or more adults, the server keeps delivering a blocked or removed person's messages"
    expected: "A recorded yes or no. Success criterion 3 and DF-156 say 'blocking stops messages' without this exception; only the still proposed PRD §18.6 states it"
    why_human: "The code follows the amendment, and the amendment has not been accepted (H-1)"
---

# Phase 2: Contacts & Safety Policy Verification Report

**Phase Goal:** Two people can choose to become contacts, and nobody else can reach them, even with a modified client.
**Verified:** 2026-12-24
**Status:** human_needed
**Re-verification:** No, initial verification

The server side of the goal is reached. All five success criteria hold in the code, each with a live test against a real Synapse and the built relay image. All six review findings are closed. No gap blocks the phase. Two choices need the product owner's answer, and five warnings are listed below.

## How this was checked

- **Read:** the relay's messenger code, migrations 008 and 009, the Synapse module, the proxy rules, and the live tests for each criterion.
- **Run on 50f3544:** `pnpm test:relay` (1156 passed, 253 skipped), `pnpm lint` and `pnpm typecheck`, all exit 0.
- **Mutations:** 16 rules were weakened one at a time in a scratch copy. The unit suite caught all 16.
- **Live evidence, not rerun:** `live3.log`, exit 0, 643 tests in 27 files, plus 22 and 120 Python tests. The 27 files match the configuration (20 live, 7 database). Only documents changed between 76490a0 and 50f3544.
- **Limit of that log:** it holds totals only, with no test names. The commit is known only from the separate file `live3.head`.

## Observable Truths

| # | Success criterion | Status | Enforcement | Live test |
|---|---|---|---|---|
| 1 | Contact through a private invite that expires and works once | VERIFIED | `008_messenger_contacts.sql:538` redeems under account and pair locks and rechecks unused, not revoked, not expired at `:578`. `:670` lets only the inviter confirm | `contacts.itest.ts`: connecting, reuse refused, expired refused (`:121`), pending request opens nothing |
| 2 | Direct Matrix calls cannot invite, message or add a non-contact | VERIFIED | `dayflow_policy/__init__.py:200` sees every event; `:260` turns every failure into a no. `policy.ts:184`, `:195`, `:213` decide. `to_device.py:49` and `lookups.py` cover device messages, keys and profiles | `contacts.itest.ts:135`, `create-room.itest.ts` (33 refused forms), `room-attacks.itest.ts`, `strangers.itest.ts` |
| 3 | Block stops messages, calls and invitations; the blocked person is not told | VERIFIED, with two exceptions for the owner | `008:745` writes the block, the contact row and the room job in one transaction. The policy reads the store for each question and keeps nothing. Clean-up in `room-cleanup.ts` | `contacts.itest.ts:181` holds the job back and shows the refusal already works. `:391` compares all that the other person sees after a block and after a removal |
| 4 | No messaging without an age band; under-18 defaults for every pairing | VERIFIED | `service.ts:119` before the login, `:100` after it. `policy.ts` treats a missing band as inactive. One table in `pair-rules.ts`. Minors off by default | `minors-and-groups.itest.ts:85`: all 12 combinations, both ways round, with the expected table written out separately. `:130` no band, `:535` minors off |
| 5 | A report holds exactly the selected messages; every read is audited | VERIFIED for reads through the admin pages | `report-routes.ts:79` seals the raw bytes. `009_messenger_reports.sql:127` writes the record before it returns the ciphertext. The app role cannot select the table | `reports.itest.ts`: byte for byte, one record per read, no content when the record fails. `safety-canary.itest.ts` dumps both databases |

**Score:** 5/5

## Attempts to get around it

| Attempt | Result |
|---|---|
| Other API versions, delayed events, batch send, upgrade, knock, ban, alias | Refused, each with a live test |
| Unknown event types | Refused by default in `classify` (`__init__.py:147`) |
| Relay stopped, slow, or answering wrongly | Refused; device messages get 503. Leaving still works |
| Block against accept, or two redemptions at once | Pair lock, then a second read; Postgres tests |
| Block against a message already being processed | Can still be delivered (D-36). Documented, not tested |
| Band withdrawn during the login | Session ended; live test in `age-gate.itest.ts` |
| Direct read of the report table | Refused with 42501; live test |
| Learning of a block | Same view as after a removal. Known exceptions: D-45, and a new invite from the blocker fails (README line 76) |
| Third account in a group of two | **Works in a short window, see W-1** |
| Readable text in a device message | **Works between people who share a room, see W-2** |

## Requirements Coverage

| Requirement | Status | Evidence | Still open |
|---|---|---|---|
| MSG-155 | Satisfied on the server | Criteria 1 and 2 | Screens (Phase 4) |
| MSG-156 | Satisfied on the server | Criterion 3 | Calls (Phase 6), owner's answers on D-45 and D-30 |
| MSG-158 | Satisfied on the server | Criterion 4 | Screen (Phase 4), guest links (Phase 7), counsel (H-5) |
| MSG-159 | Satisfied on the server | Criterion 5 | Preview (Phase 4) |

No requirement of this phase is missing from the plans. Leaving the boxes in REQUIREMENTS.md unticked is right.

## Review findings

| Finding | Closed | Evidence |
|---|---|---|
| CR-01 band set by an admin can be undone | Yes | `band_locked` checked at `008:313`, set at `:385`. Any change to or from 18+ needs a review (`:318`). Live: `minors-and-groups.itest.ts:201` |
| WR-01 group of two survives a removal | Yes, except W-1 | `onlyOther` (`policy.ts:170`) in `maySend` and `room-cleanup.ts:59`. Live: `minors-and-groups.itest.ts:387` |
| WR-02 unreportable messages | Yes | `reports.ts:50` limits only the length; `isShortened` at `:52` |
| WR-03 logs link two people | Yes, in the relay | `contact-routes.ts:104`, `http.ts:22`. The Apache log of www.dayflow.my remains for Phase 8 |
| WR-04 one person's jobs hold up everyone | Yes | One job per person (`008:885`, `room-worker.ts:118`). Ten people with hanging jobs still can; documented |
| IN-01 report too large | Yes | Limit computed from the form (`reports.ts:30`), with its own error code |

## Messenger off

Verified. With the flag off, the relay builds no store, starts no timer and makes no Matrix call. All 20 routes of this phase answer 404 (`flag-off.test.ts`). The path rule for logs is off too. Two things do not depend on the flag: migrations 007 to 009 run at the next deployment, and access tokens carry the refresh family.

## Artifacts and links

All 21 artifacts named in plans 01 to 10 exist and are used. The GSD tool confirmed 11 of 16 links. It could not parse the other five, because they name a function or container or use a broken pattern; these were checked by hand and hold. Plan 11 lists none.

## Warnings

**W-1 (medium): a removed person can reopen a group of two.** Ann removes Ben, or blocks him. Until the relay has left the room for her, Ben may still invite and join a second account of his. The room then has three people, Ben can write again, and the clean-up no longer leaves it. This was reproduced with `decide` and `planCleanup`, not on Synapse. The window is usually seconds, but up to an hour if Ann's job keeps failing. After a block, Ann's ignore list hides him; after a removal, nothing does. The README covers a third account that joined *before*, so this adds little for someone who prepared. It does break the rule that the policy never waits for the job.
*Fix:* in `mayEnter`, refuse an invitation or join when the group holds only two people who are no longer contacts.

**W-2 (medium): device messages can carry readable text.** The module refuses readable text in rooms, but `to_device.py:49` passes on any type and content. In a group, a stranger can therefore send something to one member alone. The README's "Hidden text" does not name this path.
*Fix in Phase 3:* allow only the types the client needs (`m.room.encrypted`, `m.key.verification.*`), have the client ignore all others, and add the limit to the README.

**W-3 (medium): CI does not guard these rules.** `pnpm test` runs without a database, and the live suite is started by hand. A later change could break the SQL or the module with CI green.
*Fix:* add Postgres to CI and make a live run a condition for merging.

**W-4 (low): one owner's choice was not asked.** See the second item under human verification.

**W-5 (low): records.** STATE.md says one phase is complete and "Stopped at: Phase 1 complete". ROADMAP.md says 10 plans but lists 11, and marked the phase complete before this check. In `docs/DayFlow-Messenger-Plan.md`, H-6 does not show that the owner has taken the queue.

## Owner's decisions

| Decision | Recorded |
|---|---|
| D-55, review for changes to 18+ | Yes, as confirmed on 2026-12-24 (02-CONTEXT.md) |
| H-6, owner takes the report queue | Yes, in STATE.md; deputy, contact address, response target and role are open |
| D-45, block may be inferred | Yes, as an open question |
| D-30 and D-56, larger adult groups go on | As a decision, but not as a question to the owner (W-4) |
| H-1, H-5, H-7 | Yes, as open |

## Not proven

- Behaviour under load, and with more than one Synapse process or relay
- A message already on its way when a block lands (D-36)
- A policy request whose idle connection closes at that moment
- The cause of the single 403 from Phase 1; it did not return in 1,110 rooms
- W-1 on a real Synapse
- What a real client does with a 503 for room keys, or with dropped keys

## Carry forward

| Phase | What |
|---|---|
| 3 | W-2. Retry after 503. New room key after a block or removal. No warning about the relay's own device. Fix the key query first (03-01) |
| 4 | Report preview and shortened messages. Warnings before a block or removal. Age question. Withdrawn group offers. Encrypted reactions and names |
| 6 | Block stops calls |
| 7 | Guests need their own rule. No guest links under 18 |
| 8 | Apache log paths, ModSecurity exception for reports, single process, kill switch that also stops Synapse, report purge while off, master key change, export and deletion, H-5 to H-7 |
| Merge | main has moved on, with changes to sign-in. Recheck migration numbers (007 to 009 are free at 8dea324) and run the live suite after the rebase |

W-1 fits best as a small fix before Phase 3.


## After this check

- **2026-12-24, plan 02-13:** The product owner answered both open questions. D-45 and D-30 are rejected and replaced by D-62: whoever blocks someone leaves the groups they share. What this report says about shared groups after a block describes the earlier rules.
---

_Verified: 2026-12-24_
_Verifier: Claude (gsd-verifier)_
