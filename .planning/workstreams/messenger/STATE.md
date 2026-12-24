---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: executing
stopped_at: Completed 01-06-PLAN.md
last_updated: "2026-12-24T14:34:51.215Z"
last_activity: 2026-12-24 -- Phase 2 execution started
progress:
  total_phases: 8
  completed_phases: 1
  total_plans: 17
  completed_plans: 16
  percent: 12
---

# Project State

## Project Reference

See: .planning/PROJECT.md, docs/DayFlow-Messenger-Plan.md

**Core value:** Someone learns from the board that a person is waiting, answers them privately, and leaves.
**Current focus:** Phase 2 — contacts-safety-policy

## Current Position

Phase: 2 (contacts-safety-policy) — EXECUTING
Plan: 10 of 10
Status: Executing Phase 2
Last activity: 2026-12-24 -- Phase 2 execution started

Progress: [█░░░░░░░░░] 1 of 8 phases

## Accumulated Context

### Decisions

- [Init]: Matrix, closed homeserver, relay-brokered sign-in, server-enforced contact policy (ADR-0015, proposed; development authorized 2026-12-24)
- [Init]: No bridges to outside networks: PRD §18.1 makes them non-mergeable. Handoff links only
- [Init]: Synapse v1.167.1 verified to accept EdDSA `org.matrix.login.jwt` tokens; exchange stays server-side because tokens are replayable until expiry plus 120 s leeway
- [Init]: Production runs from `/home/smudoshi/Github/UDC/DayFlow`; all messenger work stays in the `feature/messenger` worktree
- [Phase 1, D-27]: Production reachability between the Synapse container and the systemd relay (127.0.0.1:8787) is deferred to Phase 8. SYNAPSE_POLICY_URL is configurable; until it is wired, policy checks fail closed.
- [Phase 1, D-21]: No Synapse admin user exists and none may be created: admins bypass the contact policy. The relay ends a session by signing in as that user and logging out
- [Phase 1]: Turning the messenger flag off does not stop Synapse, and queued revocations are then not processed. Disabling the messenger means stopping Synapse too (Phase 8 kill switch and runbook)
- [Phase 1]: The proxy path list comes from the specification and must be checked against matrix-js-sdk in Phase 3
- [Phase 1]: Replacing cross-signing keys needs an auth flow that does not exist yet (research pitfall 7). Phase 3 must design it for a lost recovery key
- [Phase 1]: main (with Spotify) merged at 8de1200; migration 007 is still free there. Recheck before merging
- [Phase 1, D-28 to D-30]: Access tokens carry the refresh family; expired sign-ins end Matrix sessions; the session DELETE reports failure
- [Phase 8]: The Compose relay loads the whole `.env`, so it also receives the `SYNAPSE_*` secrets. Separate them

- [Phase 8]: The proxy log for www.dayflow.my must leave out requests to /v1/messenger/profile, as the relay's own logs do: status, size and time beside a review could show who answered under 13 (D-44)
- [H-5, counsel]: Someone without a profile who answers under 13 can try again with another age at once, because nothing is stored about them

- [Push phase, MSG-168]: The proxy refuses /pushers. When push is designed, allow only DayFlow's own gateway, and enforce that in the module, not only at the proxy
- [Phase 3]: A client gets no keys for someone who is only invited. It must ask again after they join
- [Phase 8]: A client can trigger an internal Synapse error that logs the room ID and what it sent
- [Limits, plan 02-08]: Receipts and typing are not checked with the relay; a blocked person in a shared group still sees the other's devices and keys

- [H-6]: Open reports are never deleted: the 180 days start when a report is closed. Any admin can open reports and release a legal hold alone until a report role exists
- [H-7]: The record of who opened a report has no end date. Deleted reports stay in database backups until those expire
- [Phase 8]: Changing the relay's master key makes stored reports unreadable; plan re-encryption. The proxy log must also leave out /v1/messenger/reports

- [Phase 4]: When a minor turns 18, minors in a shared group who know them only by link, or not at all, cannot write there until that person has left. The group screen must explain it
- [Limits]: After a relay crash, room cleanup can take just over 60 seconds. Messages are refused meanwhile
- [Phase 2, 02-09]: The unexplained 403 of Phase 1 did not return in 1,110 allowed rooms. Cause unknown; failed live tests now keep their logs

### Pending Todos

None yet.

### Blockers/Concerns

- Human decisions H-1 to H-8 in docs/DayFlow-Messenger-Plan.md. None blocks Phase 1. H-2 (server name) must be settled before any real account; H-5 (counsel) is long-lead
- The DayFlow sign-out/refresh race is fixed on main (2cdbb8b), live since 2026-12-24, and merged here
- One live run got an unexplained 403 on creating a room (policy.itest.ts). It refused access, and 16 repeats did not reproduce it
- GitHub CI on main is green again at ab7bc31

## Session Continuity

Stopped at: Phase 1 complete; next 02-01-PLAN.md
Resume file: None
