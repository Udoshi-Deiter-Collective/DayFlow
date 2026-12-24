---
phase: 3
slug: encrypted-client-core
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-12-24
---

# Phase 3 — Validation Strategy

Status values: `pending`, `passed`, `failed`, and `manual` for what only a person can check or decide. `manual` stays as it is when the phase ends.

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 5.1.2 (projects `messenger`, `web`, `relay`, `boundaries`); Playwright 1.66.0 (project `a11y`); Python `unittest` in the pinned Synapse image |
| **Config file** | `packages/messenger/vitest.config.ts` (plan 02), `services/relay/vitest.integration.config.ts`, `playwright.config.ts` (never reuses a running server from plan 21 on) |
| **Quick run command** | `pnpm exec vitest run --project messenger --project web --project relay` |
| **Commit gate** | `pnpm lint && pnpm typecheck && pnpm boundaries && pnpm test:relay` |
| **Live command** | `pnpm test:messenger:integration [files]`: own Compose project, Chromium from plan 05 on, removed afterwards |
| **Build gates** | `pnpm build && pnpm test:perf && pnpm test:bundle && pnpm run security:licenses` |

## Sampling Rate

- After every task: its own verify command, then the commit gate
- At the end of every plan with a live test: that file. After plans 07, 11, 17, 20, 24 and 30: the whole live command
- Plan 32: everything, the live command twice
- Run times are measured in plan 06; plan 12 sets the budget from them. Whatever runs longer than 8 minutes goes to the background
- "Unchanged tests" are compared with the commit of the summary before the plan, never with `HEAD`

## Per-Requirement Verification Map

| Requirement | Behaviour | Plan and task | Test type | Status |
|---|---|---|---|---|
| MSG-150 | No SDK and no messenger logic in the initial bundle; growth of both chunks at most 1 KB; budgets for lazy code and wasm | 03 T2, 22 T1, 32 T2 | build gates | pending |
| MSG-150 | AGPL in the web build fails CI | 03 T1 | script test | pending |
| MSG-150 | Messenger off: relay and app unchanged, except one status request when the dialog is opened | 32 T1 | unit, a11y, live | pending |
| MSG-160 | Two browsers exchange an encrypted message; plain events refused and flagged | 05 T3 | live | pending |
| MSG-160 | No sending before another member has joined; keys asked for again | 05 T2, T3 | unit, live | pending |
| MSG-160 | Key queries stay bounded | 01 T2, 05 T3 | live | pending |
| MSG-161 | Canary in no place, with a control in each | 31 T1, T2 | live | pending |
| MSG-162 | No activation before the key is confirmed | 06 T2, 23 T3 | live | pending |
| MSG-162 | History restored on a new device | 06 T2, 24 T3 | live | pending |
| MSG-162 | Interrupted setup recoverable; lost upload answer repeated with the identical body | 06 T3, 12 T3, 23 T3 | live | pending |
| MSG-162 | No reset without fresh proof and permission; a late yes changes nothing | 09 T2, T3; 10 T1; 11 T2 | unit, Postgres, live | pending |
| MSG-162 | No weaker proof without 24 hours, an email and a way to stop it | 14 T1, T2; 15 T1; 17 T1; 29 T2 | unit, Postgres, live | pending |
| MSG-162 | A proof is worth nothing once its passkey, secret or address has changed | 09 T3, 13 T2, 15 T1, T2 | unit | pending |
| MSG-162 | Guessing limited per session across purposes and per account across sessions; a provider sign-in is no fresh proof | 09 T2, T3 | unit | pending |
| MSG-162 | The relay takes only the way the person was shown, checked against fresh facts | 09 T1, 15 T1, T2, 24 T2, 27 T2 | unit | pending |
| MSG-162 | "Nothing was deleted" only when true; a key offered only if one works | 27 T1, 28 T1, 29 T3 | unit, a11y, live | pending |
| MSG-162 | New account, passkey just added, first setup interrupted: finished the same day; earlier setup or unclear answer: normal rules | 15 T2; 16 T1, T2; 17 T2; 29 T3 | unit, live | pending |
| MSG-162 | A passkey added with an email code does not help within 24 hours; afterwards it does (accepted, D-45) | 09 T2 | unit | pending |
| MSG-162 | A lost answer to a sign-in refresh loses no message | 07 T3, 22 T1, 24 T3 | live | pending |
| MSG-162 | Loss is said honestly | 23 T2, 24 T2, 26 T2 | a11y | pending |
| MSG-163 | Unconfirmed device visible to the other person and unable to read, with the counter-test | 19 T1, 25 T3 | live | pending |
| MSG-163 | Emoji comparison confirms only with both sides; different, stopped, lost and parallel comparisons confirm nobody | 19 T2, 25 T3 | live | pending |
| MSG-163 | Changed identity of a confirmed contact stops the sending | 19 T1 | live | pending |

## Success Criteria of the Phase

| # | Criterion | Plan and task | Status |
|---|---|---|---|
| 1 | Two browsers exchange a message; unencrypted refused | 05 T3 | pending |
| 2 | Canary absent from relay storage, Synapse database and all logs | 31 T2 | pending |
| 3 | History restored with the recovery key; no activation before it is confirmed | 06 T2, 23 T3, 24 T3 | pending |
| 4 | Unverified device visible to the other person | 19 T1, 25 T3 | pending |
| 5 | Initial bundle: no SDK, no messenger logic, at most 1 KB of switch code (D-37); CI refuses AGPL | 03 T1, T2, 32 T2 | pending |

## Decisions

All are planned in full.

| Decision | Subject | Plan and task | Status |
|---|---|---|---|
| D-01 | Rules of Phases 1 and 2, flag off unchanged | all plans; 32 T1 | pending |
| D-02 | Empty entry for hidden people, live count | 01 T1, T2 | pending |
| D-03 | Reset permission, fail closed | 08 T1; 09 T1, T3; 10 T1; 11 T1, T2 | pending |
| D-04 | One package imports the SDK | 02 T1, T2 | pending |
| D-05 | Lazy, budgets, no AGPL | 03 T1, T2 | pending |
| D-06 | Tokens in memory; old store kept and rescued | 04 T2, T3; 07 T2 | pending |
| D-07 | One owning tab, no degraded mode | 04 T2, 05 T3 | pending |
| D-08 | Encrypted local store, limits documented | 04 T1, 32 T3 | pending |
| D-09 | Silent loggers, no IDs in console or telemetry | 04 T2, 31 T2 | pending |
| D-10 | Key confirmed before anything reaches the server | 06 T2, 23 T3 | pending |
| D-11 | Other device first | 18 T2, 24 T2, 25 T1 | pending |
| D-12 (provisional) | Start again; contacts see it; question before the next message | 12 T1, 19 T1, 24 T2, 25 T2 | pending |
| D-13 (corrected by D-40) | Fresh proof with the strongest factor, email, other devices, audit | 08 T2; 09 T1 to T3; 10 T1, T2; 30 T1, T2 | pending |
| D-14 | Interrupted first setup | 06 T3; 12 T1; 15 T2; 16 T1, T2; 17 T2; 23 T3 | pending |
| D-15 (confirmed) | Messages while signed out everywhere | 23 T2 (K4), 24 T1 (R3), 32 T3 | pending |
| D-16 (provisional) | Sign-out deletes; lifetime measured | 07 T3, 26 T1, T3 | pending |
| D-17 | History `joined`; sending waits for a member | 05 T2, T3 | pending |
| D-18 | Refusal looks like an outage | 05 T2, 19 T1, 22 T2, 25 T2 | pending |
| D-19 | Unencrypted event flagged | 05 T2, T3; 25 T2 | pending |
| D-20 | Keys only to confirmed devices | 04 T3, 19 T1 | pending |
| D-21 | Emoji, no QR | 19 T2, 25 T2 | pending |
| D-22 | Two real browsers before any screen | 05 T3 | pending |
| D-23 | Canary everywhere, control in each place | 31 T1, T2 | pending |
| D-24 | Refused paths answered in our fetch function | 04 T2, 05 T3 | pending |
| D-25 (confirmed) | About 2.2 MB at first opening, with progress | 03 T2, 22 T2 (G1) | pending |
| D-26 | Order of sign-out | 26 T1, T3 | pending |
| D-27 | Every sign-out and "Delete account" ask | 26 T2, T3 | pending |
| D-28 | Key counts after opening four secrets; lost and seen | 06 T1, 18 T1, T2; 25 T1 | pending |
| D-29 | New key before the identity check, interrupted everywhere | 12 T1, T3; 17 T1; 24 T2 | pending |
| D-30 | Finish without a reset if the keys are here | 06 T3, 12 T3 | pending |
| D-31 | Audit, mark and email from the relay | 10 T1, T2; 11 T2; 30 T2 | pending |
| D-32 | Finishing signs this device | 06 T1, T3; 12 T3 | pending |
| D-33 (provisional) | Only a certain end deletes; otherwise kept up to 7 days | 04 T1, T2; 07 T3; 22 T1; 24 T3 | pending |
| D-34 | Shared identity check, stricter choice of the method | 08 T2; 09 T1 to T3; 24 T2 | pending |
| D-35 | Unclear answer voids the permission; the email is true | 10 T1, T2; 11 T1, T2 | pending |
| D-36 | Identical body again after a lost answer | 06 T3, 11 T2, 12 T3 | pending |
| D-37 (provisional) | At most 1 KB more in both initial chunks together | 03 T2; 22 T1; 28 T2; 29 T1; 32 T2 | pending |
| D-38 | One status request when the dialog is opened | 22 T1, 32 T1 | pending |
| D-39 | Replaced by D-41; an email code alone is refused at every step | 08 T2, 09 T2 | pending |
| D-40 | Strongest factor lost: the next one, after 24 hours | 08 T2; 13 T1, T2; 14 T1, T2; 15 T1; 17 T1; 27 T1, T2; 28 T1, T2; 29 T1, T2 | pending |
| D-41 | Only email: 24 hours; exception for a first setup that never was complete | 13 T1, T2; 14 T1, T2; 15 T1, T2; 16 T1, T2; 17 T1; 27 T2; 28 T1, T2; 29 T1, T2 | pending |
| D-43 | Withdrawn by D-45 | 08 T2 (origin plays no part) | pending |
| D-45 | Passkey or authenticator: no wait; accepted risk shown by a test and listed | 08 T2; 09 T2; 32 T3 | pending |
| D-46 | Interrupted first setup, proven with certainty: no wait, no age rules, fresh check with the strongest method | 08 T2; 09 T2; 15 T2; 16 T1, T2; 17 T2; 24 T2; 29 T3 | pending |
| D-44 (provisional) | 7 days, 3 waits in 30 days, one step after another, honest total time | 13 T1, T2; 14 T1, T2; 15 T1; 17 T1; 27 T2; 28 T1; 29 T2; 32 T3 | pending |
| D-42 | Named person who helps after "that wasn't me" | recorded in 32 T3; named: the product owner. Open: deputy, contact address, response target | manual |

## UI-SPEC Section 9

| Row | Need | Proven by | On screen in | Status |
|---|---|---|---|---|
| 1 | Messaging devices with DayFlow names | 20 T1 | 25 T1, T3 | pending |
| 2 | Fresh identity check, one method, wait | 08 T2; 09 T1 to T3; 13 T2; 15 T1, T2; 16 T1 | 24 T2, 27 T2 | pending |
| 3 | Order for starting again, interrupted after each step | 12 T3 | 24 T3 | pending |
| 4 | Mark, audit and email from the relay | 10 T1, T2; 11 T2; 20 T1 | 30 T1, T2 | pending |
| 5 | State of the backup | 07 T1 | 25 T1, 26 T2 | pending |
| 6 | One sign-out question, failures after each step | 26 T1, T3 | 26 T2 | pending |
| 7 | "No setup" told apart from "no answer" | 06 T1 | 21 T2 | pending |
| 8 | Cold start without a sign-in | 21 T2, 22 T1 | 22 T2 | pending |
| 9 | Unconfirmed device, in the package and on E1 | 19 T1 | 25 T2, T3 | pending |
| 10 | New key on a partly restored device, both ways | 18 T2, 06 T3 | 25 T1, T3 | pending |
| 11 | Messages on other devices after a start again | 18 T3 | 30 T1, T2 | pending |
| 12 | Result record | 04 T1, 06 T3, 12 T2, T3 | 23 T1, T2 | pending |
| 13 | Old store kept and rescued | 07 T2 | 23 T2, 24 T1, 26 T2 | pending |
| 14 | Times from the relay | 10 T1, 13 T1, 20 T1 | 28 T1, 30 T1 | pending |
| 15 | Facts about the wait | 13 T1, T2; 15 T1; 21 T2 | 27 T2; 28 T1, T2; 29 T2, T3 | pending |
| 16 | "Has not begun" only after a clear answer; new proof after a failed email | 13 T2 | 27 T2, 29 T2 | pending |
| 17 | Announcement names no exact end | 13 T2 | 29 T2 | pending |

| Unconfirmed risk | Plan and task | Status |
|---|---|---|
| Age review, and an own change of the age group, end the session before the backup | 07 T2 (two of the four causes) | pending |
| Dialog on K1 and K2 stays open while the app believes it is | 23 T2 | pending |

| Check for the finished screens | Plan and task | Status |
|---|---|---|
| axe, both themes, every screen | 21 to 30, all in 30 T3 | pending |
| Whole paths by keyboard: setup, restore, start again, sign-out | 23 T3, 24 T3, 26 T2 | pending |
| 320 px, 200% zoom, forced colours | 23 T2; 24 T2; 25 T1, T2; 28 T1; 30 T3 | pending |
| U1 equal for every cause | 22 T2 | pending |
| R1 after a mismatch and R3 equal for every cause | 24 T1 | pending |
| W0, W1 and S1: keyboard, 320 px, 200% zoom, both themes; WN at 320 px | 27 T2; 28 T1, T2; 29 T1 | pending |
| S1 without scripts, without a token, after a reload | 29 T1 | pending |
| W1 with a browser clock that is wrong by a day | 28 T1 | pending |
| "Already used" and "no key works" on W0, W1, P1, P2, X1, WN and S1; the wrong sentence is absent | 24 T2; 27 T1, T2; 28 T1, T2; 29 T1, T3 | pending |
| Emails: only the link to S1, times in UTC | 10 T2, 13 T2, 29 T2 | pending |
| Escape in O1 and D3 closes only the question | 25 T1, 26 T2 | pending |
| Recovery key in no storage, console, telemetry or address | 06 T2, 23 T3, 31 T2 | pending |

## Untested Designs, and What Happens if One Fails

Each is tested live before a screen depends on it. If it fails, the executor stops and reports; no rule is loosened.

| Design | Tested in | Needed from |
|---|---|---|
| Real browsers through the proxy | 05 T3 | 06 |
| Identical body after a lost upload answer | 06 T3 | 12, 23 |
| Finishing an interrupted setup | 06 T3 | 23 |
| Rescue of the old store, also after an unclear end of the sign-in | 07 T2, T3 | 23, 24, 26 |
| The shared identity check names credential and method | 08, 09 (start condition) | 09 |
| Replacing the check inside Synapse | 11 T1, T2 | 12 |
| Refusal overtakes a late yes | 10 T1, 11 T2 | 12 |
| Start again in the new order | 12 T1, T3 | 23, 24 |
| Start again after a wait | 14 T2, 17 T1 | 27, 28, 29 |
| Synapse's rows show an earlier recovery setup even after deletion | 16 T1, T2 | 17, 24. If not: the normal rules apply to all |
| New key on a partly restored device | 18 T2 | 25 |
| Other devices after a start again | 18 T3 | 30 |
| Trust and emoji comparison between two browsers | 19 T1, T2 | 25 |

## Wave 0 Requirements

Created by the plan that first uses them, before the code they test.

- [ ] Vitest project `messenger`, boundary fixture (plan 02)
- [ ] Growth check for both initial chunks (plan 03)
- [ ] `fake-indexeddb` as a dev dependency (plan 04)
- [ ] `useBrowsers`, `interruptAt`, mail sink, test page (plan 05)
- [ ] Shared cases for both reset stores (plan 08)
- [ ] Stub mode `allow_reset` (plan 11)
- [ ] States page for the screens (plan 21)
- [ ] Tests that fix the present behaviour of `authStore` (plan 22)
- [ ] `browser-app.ts` for the built app (plan 23)
- [ ] `PLACES` with controls (plan 31)

## Manual-Only Verifications

| Behaviour | Why manual | Who | Status |
|---|---|---|---|
| Screen reader pass for K1, K2, R1, E3, W0, W1 and S1 | Hearing and judging it needs a person | A tester with a screen reader | manual |
| Back gesture on K1 and K2 in Chrome on Android | Needs a device | A tester | manual |
| Safari storage, Firefox | Safari needs a real device; Firefox is not installed for the tests | Phase 8 | manual |
| Confirm D-12, D-16, D-33, D-37, D-44 | Product decision | Product owner | manual |
| Open rows of UI-SPEC section 10 | Product and legal decision | Product owner, counsel for row 7 | manual |
| 24 hours of further use after the first success of a wait | D-44 does not name it | Product owner | manual |

None blocks the code. All block a launch.

**Approval:** pending
