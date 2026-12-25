---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: executing
stopped_at: Phase 2 complete
last_updated: "2026-12-24T14:34:51.215Z"
last_activity: 2026-12-24 -- Phase 2 complete, two owner questions open
progress:
  total_phases: 8
  completed_phases: 2
  total_plans: 61
  completed_plans: 36
  percent: 25
---

# Project State

## Project Reference

See: .planning/PROJECT.md, docs/DayFlow-Messenger-Plan.md

**Core value:** Someone learns from the board that a person is waiting, answers them privately, and leaves.
**Current focus:** Phase 3 — encrypted-client-core

## Current Position

Phase: 3 (encrypted-client-core) — EXECUTING
Plan: basics done; now 03-24 (restore), 03-26, half of 03-19 and 04-01, in the order of ROADMAP.md and 04-OVERVIEW.md
Status: Executing Phase 3. The owner rejected D-45 and D-30/D-56 on 2026-12-24; instead, the person who blocks leaves the shared groups (gap plan 02-13, before 03-02)
Last activity: 2026-12-24 -- Phase 2 complete

Progress: [██░░░░░░░░] 2 of 8 phases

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
- [Limits, plan 02-08]: Receipts and typing are not checked with the relay; whoever shares a group with someone sees their devices and keys

- [H-6]: Open reports are never deleted: the 180 days start when a report is closed. Any admin can open reports and release a legal hold alone until a report role exists
- [H-7]: The record of who opened a report has no end date. Deleted reports stay in database backups until those expire
- [Phase 8]: Changing the relay's master key makes stored reports unreadable; plan re-encryption. The proxy log must also leave out /v1/messenger/reports

- [Phase 4]: When a minor turns 18, minors in a shared group who know them only by link, or not at all, cannot write there until that person has left. The group screen must explain it
- [Limits]: After a relay crash, room cleanup can take just over 60 seconds. Messages are refused meanwhile
- [Phase 2, 02-09]: The unexplained 403 of Phase 1 did not return in 1,110 allowed rooms. Cause unknown; failed live tests now keep their logs

#### Hand-over from Phase 2 (plan 02-10)

The full list of limits is under "Known limits" in `deploy/synapse/README.md`.

- [Phase 2, D-37 and D-41]: A membership event may carry only `membership` and, as `displayname`, the person's own random Matrix name, which Synapse writes itself. No free text gets in, also not when leaving
- [Phase 2, D-38]: Sending checks only the sender's own pairs. Invitations and joins check all pairs of the newcomer. Otherwise one block could silence a whole group
- [Phase 2, D-42]: Room keys from a blocked person to the blocker are dropped, but the sender gets 200. Without an answer from the relay, the request gets 503 and nothing is delivered
- [Phase 2, 02-10]: Ending Matrix sessions takes the account lock first too (extends D-52). Without it, a sign-out could deadlock with a starting relay; fixed in 9f505c2
- [Phase 3]: To leave a room, the relay signs in for a moment as the person who acted, with a Matrix device that has no encryption keys. The client must not warn about that device
- [Phase 3]: After a 503 the client must send the same key message again. Research found that matrix-js-sdk 45.4.0 does; confirm it in our own client
- [Phase 3]: After a block or a removal the client should start a new outbound room key, because the other person still holds the old one
- [Phase 3]: After an unblock, messages sent in between stay unreadable for the person who had blocked, because their keys were dropped (D-42)
- [Phase 3]: Joining a room one is already in is refused with 403
- [Phase 3]: The key query leaves out people whose keys are hidden, and matrix-js-sdk then repeats it without end. Fix the module first (03-CONTEXT D-02)
- [Phase 4]: Reactions, room names and message relations must travel encrypted (D-27). The server refuses the first two but cannot judge `m.relates_to`
- [Phase 4, D-62]: Before a block, the client lists the groups the person will leave. It knows them from its own room list: every room that both have joined, and invitations to rooms that hold the other
- [Phase 4]: A group can hold people who are not one's contacts. No path returns their names yet
- [Phase 4, D-62]: If an adult and a minor are contacts, whichever ends the contact leaves their shared groups. The screen must list them before a removal. After a change of age band without a contact, neither can write until one has left
- [Phase 4]: After a removal, contact needs a new invite. The creator of a group cannot delete what others wrote
- [Phase 4]: One request can create a group with at most 10 invitees. A person can receive about 5 invitations in quick succession; Synapse then answers 429
- [Phase 7]: Guests need a rule of their own, because the module refuses them
- [Phase 8, D-35]: Synapse must stay a single process, and only one relay may run. The group limit and the key guard were built and tested only that way
- [Phase 8, D-40]: Switching the messenger off also stops the report purge, the room jobs and the policy. So the runbook must stop Synapse as well and purge old reports by hand
- [Phase 8, D-39]: Anyone with the relay's database password could fetch an encrypted report and undo the access record. Consider a stronger separation than one app role
- [Phase 8]: Export and deletion must cover the age band, messaging name, contacts, invites, blocks and reports. Reports of a deleted account stay on purpose until 180 days after closing
- [Phase 8]: Maintenance mode answers Synapse with 503 too, so it stops messaging, blocking and reporting
- [Merge]: The messenger uses migrations 007, 008 and 009. All three were free on main at ab7bc31. Recheck after the rebase on main

#### After the code review (plan 02-11)

- [H-6, 2026-12-24]: The product owner takes the report queue and helps people who answer "that wasn't me". Open: a deputy, a contact address, a response target, and a role so that only the named people open reports (`canReadReports`). Releasing a legal hold by two people needs the deputy first
- [Phase 2, D-54 and D-55]: A band set by an admin is locked for the person without an end date, and a change to or from 18+ always waits for an admin. The app offers no way to ask for a change yet; that needs the contact address of H-6. Someone locked as a minor who turns 18 needs it too
- [Phase 2, D-56 and D-62]: A group that holds only two people follows the rules of a direct room and is left after a removal or a block. A larger group is left after a block, and stays after a removal between two adults or two minors
- [Phase 4]: Before a removal, the screen must say that a shared group of three or more goes on for two adults or two minors, and that a group of two ends
- [Phase 4, D-57]: The client shortens a message of more than 8192 characters for a report, sets `isShortened: true`, and says so. On `MESSENGER_REPORT_TOO_LARGE` it asks for fewer messages
- [Phase 8, D-58]: The proxy log for www.dayflow.my must also leave out /v1/messenger/contacts, /invites and /blocks, with everything below them
- [Phase 8, D-57]: ModSecurity is active on the host and could refuse large reports or reports by their words. Make an exception for /v1/messenger/reports and test it with a real report

#### After the goal verification (plan 02-12)

- [Phase 2, D-60]: Once the contact of two people has ended, nobody can enter a group that holds only them. Two people who never were contacts and are the last in a larger group cannot add anyone either; one of them has to leave
- [Phase 3, D-61]: Device messages to other people pass only in the exact form that matrix-js-sdk 45.4.0 sends. Anything else is dropped without an error, so a new version of the SDK needs a check of `deploy/synapse/dayflow_policy/device_messages.py` first
- [Phase 6, D-61]: Calls send device messages of their own (MatrixRTC keys). They must be added to that file

#### After the owner's decision on blocks (plan 02-13)

- [Phase 2, D-62]: Whoever blocks someone leaves every group they share. The blocked person is refused nothing in a group of three or more, also not before the job has run. Nobody can bring the two together again
- [Phase 2, D-62]: The relay asks the policy module which rooms two people share (`/_synapse/dayflow/shared_rooms`). Update Synapse's module before the relay, and never open that path in a proxy
- [Phase 3, D-62]: A room can disappear from the person's own list because the relay left it for them. The client must take that as an ordinary leave, and drop what it has open for that room
- [Phase 4, D-62]: In a group whose creator has left, nobody can remove others. The client must not offer it

#### After the first trial build (plan 04-07)

- [Phase 4, 04-07]: Synapse's memory of first syncs is off (`sync_response_cache_duration: 0s`). With it, a page reloaded within two minutes encrypted without a key for whoever had joined since
- [Phase 4, 04-07]: The web build goes live with `scripts/deploy-web-dist.mjs`, never by building into `apps/web/dist`
- [Phase 8]: The site sends no Content-Security-Policy yet. When it gets one, it must allow the homeserver, WebAssembly and the workers

### Pending Todos

None yet.

### Blockers/Concerns

- Human decisions H-1 to H-8 in docs/DayFlow-Messenger-Plan.md. None blocks the code of Phase 3. H-2 (server name) must be settled before any real account; H-5 (counsel) is long-lead
- The DayFlow sign-out/refresh race is fixed on main (2cdbb8b), live since 2026-12-24, and merged here
- [Merge]: CI runs the relay's tests on Postgres 17 (job `relay-database`, plan 02-12), but not the live suite. Run `pnpm test:messenger:integration` by hand before merging
- [H-5, counsel]: Confirm the age bands, the pair rules, the launch countries, retries after an answer under 13, and whether a stated age is enough. Messaging for minors stays off until then
- [H-6]: The product owner takes the report queue (2026-12-24). Still needed before a launch: a deputy, a contact address, a response target, and a safety role
- [H-7]: Confirm 180 days after closing, the length of a legal hold, and how long access records are kept
- [Counsel]: Who registers to report child sexual abuse material, and when does a report count as knowledge?
- [Product owner, answered 2026-12-24]: D-45 is rejected. A blocked person must not learn of the block from refusals, also not in a group with a minor. The person who blocks leaves the groups they share, for all ages (D-62)
- [Product owner, answered 2026-12-24]: D-30 is rejected: after a block the two are not kept apart inside one group. After a plain removal between two adults or two minors, a group of three or more goes on, as D-56 says
- [Product owner, D-62]: For information. When the person who made a group leaves it by a block, nobody there can remove others any more, as today when they leave by themselves. Handing the right to someone would show the others that something happened, and give one of them power that nobody chose
- [H-1]: ADR-0015 and Amendment A2 are aligned with what was built, but still proposed
- [Not proven in Phase 2]: Behaviour under load, an event already on its way when a block lands (D-36), and a policy request whose idle connection closes at that moment

## Session Continuity

Stopped at: Phase 2 plans complete, with gap plan 02-12; next Phase 3, 03-01-PLAN.md
Resume file: None
