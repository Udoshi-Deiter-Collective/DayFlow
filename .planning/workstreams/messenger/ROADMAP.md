# Roadmap: DayFlow Messenger

## Overview

Private chat, files, calls and video conferences between DayFlow users, end-to-end encrypted on a DayFlow-run Matrix homeserver. Sessions and safety policy come before any interface, so that contact rules are enforced by servers from the first message. Everything ships behind a flag. Governing documents: `docs/DayFlow-PRD.md` §15.5 and §18.6, `docs/adr/README.md` ADR-0015, `docs/DayFlow-Messenger-Plan.md`.

Phase numbers belong to this workstream. Work happens on `feature/messenger` in its own worktree; production runs from the main checkout and is not touched before Phase 8.

## Phases

- [x] **Phase 1: Homeserver & Sessions** - An approved DayFlow device can obtain a messenger session on a closed Matrix homeserver, and a revoked device loses it (completed 2026-12-24)
- [x] **Phase 2: Contacts & Safety Policy** - Two people can choose to become contacts, and nobody else can reach them, even with a modified client (completed 2026-12-24)
- [ ] **Phase 3: Encrypted Client Core** - A browser can send, read and restore encrypted messages, and no server ever sees plaintext
- [ ] **Phase 4: Chat & Files** - People can hold direct and group conversations and exchange files safely
- [ ] **Phase 5: Board & Alerts** - The board says who is waiting without revealing what they said
- [ ] **Phase 6: Calls & Conferences** - Contacts can hold encrypted one-to-one calls and conferences of up to 12 people
- [ ] **Phase 7: Guests & Handoff** - Someone without an account can join one call from a link shared through any app
- [ ] **Phase 8: Launch Readiness** - The messenger is safe to operate, and that has been shown by test and review

## Phase Details

### Phase 1: Homeserver & Sessions
**Goal**: An approved DayFlow device can obtain a messenger session on a closed Matrix homeserver, and a revoked device loses it
**Depends on**: Nothing (first phase of this workstream)
**Requirements**: MSG-151, MSG-152, MSG-153, MSG-154, MSG-157
**Success Criteria** (what must be TRUE):
  1. With `DAYFLOW_MESSENGER_ENABLED` unset the relay behaves exactly as before; with a partial messenger configuration it refuses to boot and names the missing variable
  2. An approved device receives a working Matrix session from `POST /v1/messenger/session`; pending and revoked devices are refused
  3. Public registration, password login, federation, user directory, public rooms and link previews are refused by a live Synapse, and the reverse-proxy rules block public login and admin paths
  4. Revoking a DayFlow device ends its Matrix session within 60 seconds, including after a Synapse outage
  5. With the relay stopped, a direct invitation request to Synapse is refused (fail closed)
**Plans**: 6 plans

Plans:
- [x] 01-01-PLAN.md — Relay settings, key script, migration 007 with revocation triggers, and the store (wave 1)
- [x] 01-02-PLAN.md — Closed Synapse in Compose and the fail-closed policy module (wave 1)
- [x] 01-03-PLAN.md — Matrix client, revocation worker and session service (wave 2)
- [x] 01-04-PLAN.md — Real-Synapse test harness, closed-server and fail-closed probes, proxy rules (wave 2)
- [x] 01-05-PLAN.md — Endpoints, wiring, every revocation path, policy endpoint, log canary (wave 3)
- [x] 01-06-PLAN.md — End-to-end session and outage tests, full run, records (wave 4)
- [x] 01-07 (gap closure, no plan file; see 01-07-SUMMARY.md) — Fixes from code review and verification

### Phase 2: Contacts & Safety Policy
**Goal**: Two people can choose to become contacts, and nobody else can reach them, even with a modified client
**Depends on**: Phase 1
**Requirements**: MSG-155, MSG-156, MSG-158, MSG-159
**Success Criteria** (what must be TRUE):
  1. Two accounts become contacts through a private invite that expires and works once
  2. A direct Matrix API call that skips the client cannot invite, message or add a non-contact
  3. Blocking stops messages, calls and invitations at the server, and the blocked person is not told
  4. Messaging cannot be enabled without an age band, and the under-18 defaults of PRD §18.6 hold for every pairing
  5. A report contains exactly the messages the reporter selected, and every read of it is audited
**Plans**: 12 plans

Plans:
- [x] 02-01-PLAN.md — Settings, the table of age-band pairs, and the pure decision functions (wave 1)
- [x] 02-02-PLAN.md — Migration and stores for messaging profiles, invites, contacts, blocks and room jobs (wave 2)
- [x] 02-03-PLAN.md — API for profile, invites, contacts and blocks; session gate; band review (wave 3)
- [x] 02-04-PLAN.md — Room job: leave direct rooms and keep the ignore list after a block or removal (wave 4)
- [x] 02-05-PLAN.md — Policy on: contract, relay endpoint, module rules and to-device guard (wave 5)
- [x] 02-06-PLAN.md — Live attacks on the module with direct Matrix calls, and the proxy rule (wave 6)
- [x] 02-07-PLAN.md — Reports: intake, audited reading, legal hold and purge (wave 7)
- [x] 02-08-PLAN.md — Documents: the exception for reports and the known limits (wave 8)
- [x] 02-09-PLAN.md — Live proof with the real relay image, Postgres and Synapse (wave 9)
- [x] 02-10-PLAN.md — Flag-off test, full run and records (wave 10)
- [x] 02-11-PLAN.md — Close the findings of the code review (wave 11)
- [x] 02-12-PLAN.md — Close the warnings of the goal verification (wave 12)
- [x] 02-13-PLAN.md — The person who blocks leaves the shared groups (wave 13)

### Phase 3: Encrypted Client Core
**Goal**: A browser can send, read and restore encrypted messages, and no server ever sees plaintext
**Depends on**: Phase 1
**Requirements**: MSG-150, MSG-160, MSG-161, MSG-162, MSG-163
**Success Criteria** (what must be TRUE):
  1. Two browsers exchange an encrypted message through the real homeserver; unencrypted events are refused
  2. Canary plaintext is absent from relay storage, the Synapse database and all logs
  3. History is restored on a new device with the recovery key, and messaging cannot activate until that key is confirmed
  4. An unverified device is visible to the other person
  5. The initial web bundle does not grow, and CI refuses AGPL packages in the web build
**Plans**: 32 plans

Plans:
**Order changed on 2026-12-24 (speed):** first the basics: 03-02 to 03-07, 03-18 (new key only), 03-19, 03-20 (device list only), 03-21 to 03-23, 03-24 (restore only), 03-25, 03-26. Then Phase 4 for test accounts. Then start again and the wait: 03-08 to 03-17, the rest of 03-18, 03-20 and 03-24, 03-27 to 03-32. Phase 3 closes only after those, and the messenger opens to users only after Phase 3 is closed. This order overrides `depends_on` in the plans. See BOOKMARKS.md.

- [x] 03-01-PLAN.md — Key-query fix and start conditions (wave 1)
- [x] 03-02-PLAN.md — Package and its boundary (wave 2)
- [x] 03-03-PLAN.md — Licences and size budgets (wave 3)
- [x] 03-04-PLAN.md — Local records and tokens (wave 4)
- [x] 03-05-PLAN.md — Two browsers, one message (wave 5)
- [x] 03-06-PLAN.md — Recovery key (wave 6)
- [x] 03-07-PLAN.md — Backup and rescue (wave 7)
- [ ] 03-08-PLAN.md — Permission store and method (wave 8)
- [ ] 03-09-PLAN.md — Identity check and attacks (wave 9)
- [ ] 03-10-PLAN.md — Use of the permission, mark, emails (wave 10)
- [ ] 03-11-PLAN.md — Synapse guard (wave 11)
- [ ] 03-12-PLAN.md — Start again, with interruptions (wave 12)
- [ ] 03-13-PLAN.md — Waiting period (wave 13)
- [ ] 03-14-PLAN.md — Attacks on the wait (wave 14)
- [ ] 03-15-PLAN.md — Use of a wait and the first-setup way (relay) (wave 15)
- [ ] 03-16-PLAN.md — What Synapse knows (wave 16)
- [ ] 03-17-PLAN.md — Both ways in live browsers (wave 17)
- [ ] 03-18-PLAN.md — New recovery key and other devices (wave 18)
- [ ] 03-19-PLAN.md — Trust and emoji (wave 19)
- [ ] 03-20-PLAN.md — Device list and warnings (wave 20)
- [x] 03-21-PLAN.md — Shared interface and routing (wave 21)
- [x] 03-22-PLAN.md — Connect app, relay and package (wave 22)
- [x] 03-23-PLAN.md — Key screens (wave 23)
- [ ] 03-24-PLAN.md — Restore and start again (wave 24)
- [ ] 03-25-PLAN.md — Devices, emoji and contact screens (wave 25)
- [x] 03-26-PLAN.md — Sign-out (wave 26)
- [ ] 03-27-PLAN.md — What may be said, W0 (wave 27)
- [ ] 03-28-PLAN.md — W1 and the notice (wave 28)
- [ ] 03-29-PLAN.md — Stop page, wait in the real app (wave 29)
- [ ] 03-30-PLAN.md — Started again elsewhere (wave 30)
- [ ] 03-31-PLAN.md — Canary (wave 31)
- [ ] 03-32-PLAN.md — Messenger off, full run, records (wave 32)

### Phase 4: Chat & Files
**Goal**: People can hold direct and group conversations and exchange files safely
**Depends on**: Phase 2, Phase 3
**Requirements**: MSG-164, MSG-165, MSG-166
**Success Criteria** (what must be TRUE):
  1. Two people can send, reply, react, edit, delete and see read receipts in direct and group chats
  2. A file up to 100 MB is encrypted before upload, and HTML or SVG is never rendered inline
  3. Messages written offline arrive once and in order after reconnecting
  4. Block, report and leave are reachable within two actions of any message, by keyboard and by screen reader
  5. The message list is bounded and the conversation list is ordered by who is waiting
**Plans**: 10 plans, order and state in phases/04-chat-and-files/04-OVERVIEW.md. The first trial is 04-01 to 04-07, on the live site for listed accounts only.
- [x] 04-01-PLAN.md — Relations inside the encryption, read marks
- [x] 04-02-PLAN.md — Names in groups, test accounts, limits
- [x] 04-03-PLAN.md — Waiting messages, groups, order
- [ ] 04-04-PLAN.md — Page /messages, contacts, invites
- [ ] 04-05-PLAN.md — List, chat, message, writing
- [x] 04-06-PLAN.md — Dialogs for groups, block, remove, report
- [ ] 04-07-PLAN.md — Connect, three accounts live, trial files (end of Part A)
- [ ] 04-08-PLAN.md — Files in the package
- [ ] 04-09-PLAN.md — Files and pictures
- [ ] 04-10-PLAN.md — Voice notes, renaming, QR code (end of Part B)
**UI hint**: yes

### Phase 5: Board & Alerts
**Goal**: The board says who is waiting without revealing what they said
**Depends on**: Phase 4
**Requirements**: MSG-167, MSG-168
**Success Criteria** (what must be TRUE):
  1. Messenger signals carry counts and ages only; the schema refuses message text, sender names and room names
  2. The People waiting Watch explains its placement and has a baseline and a table view
  3. Messages create no push by default; raised conversations respect T1 budgets and quiet hours
  4. Push payloads contain no content or names
**Plans**: TBD
**UI hint**: yes

### Phase 6: Calls & Conferences
**Goal**: Contacts can hold encrypted one-to-one calls and conferences of up to 12 people
**Depends on**: Phase 4
**Requirements**: MSG-169, MSG-170
**Success Criteria** (what must be TRUE):
  1. A documented spike result selects the native interface or isolated Element Call
  2. Two browsers complete an audio, video and screen-share call through LiveKit, which carries only encrypted frames
  3. The camera and microphone never start before a user action, and stop at hang-up
  4. A load test on the reference host sets the published participant limit
  5. Someone who leaves or is removed cannot decrypt later media
**Plans**: TBD
**UI hint**: yes

### Phase 7: Guests & Handoff
**Goal**: Someone without an account can join one call from a link shared through any app
**Depends on**: Phase 6
**Requirements**: MSG-171, MSG-172
**Success Criteria** (what must be TRUE):
  1. A guest joins only after the host admits them, and sees nothing except that call
  2. Expired, revoked and replayed links are refused
  3. Handoff links open the other app or explain why they cannot
  4. CI fails if bridge code or credentials enter the repository
**Plans**: TBD
**UI hint**: yes

### Phase 8: Launch Readiness
**Goal**: The messenger is safe to operate, and that has been shown by test and review
**Depends on**: Phase 5, Phase 7
**Requirements**: MSG-173, MSG-174
**Success Criteria** (what must be TRUE):
  1. Export and deletion cover messages, files, contacts and the homeserver account, verified in storage
  2. A timed restore drill succeeds from backup
  3. Counsel sign-off, a staffed report queue and an external security review with no open high findings are recorded
  4. The rollout advances team, 10 invited users, then the alpha group, and each stop rule has been exercised
**Plans**: TBD

## Progress

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Homeserver & Sessions | 7/7 | Complete | 2026-12-24 |
| 2. Contacts & Safety Policy | 12/12 | Complete   | 2026-12-25 |
| 3. Encrypted Client Core | 0/32 | Not started | - |
| 4. Chat & Files | 0/TBD | Not started | - |
| 5. Board & Alerts | 0/TBD | Not started | - |
| 6. Calls & Conferences | 0/TBD | Not started | - |
| 7. Guests & Handoff | 0/TBD | Not started | - |
| 8. Launch Readiness | 0/TBD | Not started | - |
