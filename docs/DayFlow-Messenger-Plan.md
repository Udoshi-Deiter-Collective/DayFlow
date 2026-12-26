# DayFlow Messenger: development plan and checklist

| Field | Value |
|---|---|
| Status | Development authorized behind a flag, 2026-12-24. Public release needs every gate in Phase 8 |
| Scope | [PRD Amendment A2, §15.5](DayFlow-PRD.md), DF-150 to DF-174 |
| Architecture | [ADR-0015](adr/README.md#adr-0015) |
| Tracking | GSD workstream `messenger`: `.planning/workstreams/messenger/` |
| Branch | `feature/messenger`, in its own worktree |

This plan covers private chat, files, calls and video conferences between DayFlow users. WhatsApp, Messenger, Instagram and iMessage are handoff links only.

Tick a box here only when the work is merged and its test passes. GSD holds the task-level detail.

---

## 1. Decisions needed from people

Code cannot settle these. Start the long ones now.

| # | Decision or action | Owner | Needed before | Recommendation |
|---|---|---|---|---|
| H-1 | Accept ADR-0015 and Amendment A2 | Product owner | Phase 8 | Accept |
| H-2 | Permanent homeserver name. It becomes part of every user ID and cannot change | Product owner | First real account | `dayflow.my`, served from `matrix.dayflow.my` |
| H-3 | DNS records for `matrix.` and `rtc.dayflow.my`, plus certificates | Operator | Phase 6 on the public host | Two records to the existing host |
| H-4 | Router and firewall: forward UDP 7882 and TCP 7881 to the host | Operator | Phase 6 on the public host | One multiplexed UDP port, not a wide range |
| H-5 | Counsel review: online-safety duties, child-safety reporting, age bands, launch countries, AGPL | Product owner | Phase 8; **start now** | Launch in one country first |
| H-6 | Abuse reports. Decided 2026-12-24: the product owner takes the queue. Open: a deputy, a contact address, a response target, and a safety role so that only the named people open reports | Product owner | Phase 8 | One business day; immediate for child safety or threat to life |
| H-7 | Retention defaults (Q-12) and pricing (Q-13) | Product owner | Phase 8 | 365 days for messages, 90 for files |
| H-8 | External security reviewer | Product owner | Phase 8; **book during Phase 4** | Cover sign-in, policy module and calls |

---

## 2. Architecture

```
 Browser (DayFlow PWA)                         Host
 ┌───────────────────────────┐
 │ Board  ◄── state signals ─┐│  /v1/*   ┌──────────────────┐
 │ Messenger chunk (lazy)    ││─────────►│ Relay (Fastify)  │ accounts, devices,
 │  matrix-js-sdk            ││          │  session broker  │ contacts, blocks,
 │  Rust crypto (WASM)       ││          │  contact policy  │ reports, age band
 │  livekit-client (lazy)    ││          └───┬──────────▲───┘
 └───┬───────────────┬───────┘│   sign-in,   │          │ may A invite B?
     │               │            revoke     ▼          │ (fail closed)
     │ /_matrix/*    │                   ┌──────────────┴───┐
     ├───────────────┼──────────────────►│ Synapse          │ ciphertext only
     │               │                   │  + policy module │
     │               │                   └───┬──────────────┘
     │ encrypted media                       │ own Postgres database
     │               │                   ┌───┴──────────────┐
     └───────────────┴──────────────────►│ LiveKit SFU      │ cannot decrypt media
                                         │  + lk-jwt-service│
                                         └──────────────────┘
```

**Who knows what**

| Component | Knows | Never has |
|---|---|---|
| Relay | Accounts, contacts, blocks, age band, the name typed for messaging, reports the user chose to send | Messages (except text in a report), files, call media, their keys |
| Synapse | Rooms, membership, times, sizes, ciphertext | Plaintext, email addresses, DayFlow account IDs |
| LiveKit | Who is in a call, media volume, IP addresses | Decrypted media |
| Browser | Everything the person can see | Other people's IP addresses |

### Sign-in

1. The browser calls `POST /v1/messenger/session` with its normal DayFlow token.
2. The relay checks that messaging is on, the account has enabled it, and the device is approved.
3. It finds or creates the random Matrix localpart and device ID for this account and device.
4. It signs a 60-second token with the dedicated messenger key and exchanges it with Synapse over the internal network.
5. The browser receives a short-lived access token and a refresh token, and talks to Synapse directly from then on.
6. Revoking the DayFlow device deletes the Matrix device, which ends the session. If Synapse is unreachable, the deletion is queued and retried.

### Rules for the code

- The relay's contact table is the only source of contact truth. The Synapse module asks; it holds no copy.
- The module allows an invitation only on an explicit yes. Timeout, error or odd answer means no.
- The messenger is one lazy chunk; call code is a second. Neither may be reachable from the initial bundle.
- Errors and logs carry IDs and codes, never message text, display names, tokens or invite codes.
- Everything is off unless `DAYFLOW_MESSENGER_ENABLED=1`. A partial configuration refuses to boot.

---

## 3. Phases

| Phase | Outcome | Depends on | Requirements |
|---|---|---|---|
| 1. Homeserver and sessions | An approved device gets a messenger session; a revoked one loses it | — | DF-150 (server), 151, 152, 153, 154, 157 |
| 2. Contacts and safety policy | Two people can become contacts; nobody else can reach them | 1 | DF-155, 156, 158, 159 |
| 3. Encrypted client core | A browser can send and read encrypted messages and restore them on a new device | 1 | DF-150 (client), 160, 161, 162, 163 |
| 4. Chat and files | People can hold direct and group conversations and exchange files | 2, 3 | DF-164, 165, 166 |
| 5. Board and alerts | The board says who is waiting, without showing what they said | 4 | DF-167, 168 |
| 6. Calls and conferences | One-to-one calls and conferences of up to 12 | 4 | DF-169, 170 |
| 7. Guests and handoff | Someone without an account joins a call from a link sent through another app | 6 | DF-171, 172 |
| 8. Launch readiness | Safe to operate, and proven so | 5, 7, H-1 to H-8 | DF-173, 174 |

Phases 2 and 3 can run in parallel after Phase 1, and so can 5 and 6 after Phase 4.

---

## 4. Development checklist

### Phase 1: Homeserver and sessions

Ticked items pass on feature/messenger; not yet merged.

- [x] Synapse and its own Postgres database in Compose, behind an optional `messenger` profile, pinned by digest, bound to loopback
- [x] Homeserver configuration generated from environment values, with no secret committed
- [x] Federation, registration, password login, directory, public rooms and link previews off
- [x] Relay configuration: flag, homeserver URLs, server name, dedicated signing key and policy secret; no admin secret, because no Synapse admin exists; partial configuration refuses to boot; secrets redacted from logs
- [x] `.env.example` and a key-generation script
- [x] Migration: Matrix identities, Matrix devices, pending revocations, with row-level security
- [x] Session endpoints: status, start, end; approved devices only; rate limited
- [x] Device and account revocation ends the session; retries survive a Synapse outage
- [x] Policy module that fails closed, denying everything until Phase 2 supplies contacts
- [x] Reverse-proxy rules that block public login, registration and admin paths
- [x] Unit tests, plus an integration test against a real Synapse
- [x] Messenger-off test: the relay behaves exactly as before

### Phase 2: Contacts and safety policy

Ticked items pass on feature/messenger; not yet merged. They cover the server only. The test behind each tick is in `02-10-SUMMARY.md`.

- [ ] Research pass on minors, age assurance and grooming prevention, reviewed by counsel (H-5)
- [x] Private invites on the server: single use, 72-hour expiry, revocable
- [ ] Invite shown as a link and as a QR code. The server side is done; the interface comes in Phase 4
- [x] Contact between a minor and an adult only by a 5-minute in-person code. The code makes distant contact harder, but cannot prove that two people are in one place
- [x] Contact states: requested, accepted, declined, removed, blocked
- [x] No messaging without an age band; editing it is limited and audited. The question on the screen comes with the interface
- [x] Policy decision endpoint for the Synapse module, authenticated, internal only
- [x] Invitation, room creation, join and group-size rules enforced in the module
- [x] Blocking ends shared direct rooms and stops messages and invitations
- [ ] Blocking stops calls. The server refuses the room that a call would need; calls themselves come in Phase 6
- [x] Report intake: stores exactly the bytes sent, encrypted at rest; every read through the admin pages leaves a record
- [ ] A report equals the preview on the screen (Phase 4)
- [x] Abuse limits: invites per day, pending requests, new-account limits
- [x] Policy test matrix, including direct API calls that skip the client

### Phase 3: Encrypted client core

Ticked items pass on feature/messenger; not yet merged. They were run on `messenger/together`, the branch that joins the lanes of feature/messenger. The test behind each tick is in `03-32-SUMMARY.md`.

- [x] `packages/messenger`: typed service interface, so the interface never imports `matrix-js-sdk` directly
- [x] Lazy chunk with a bundle budget; AGPL package check in CI
- [x] Session start, token refresh and sign-out, including clearing local crypto data
- [x] One owning tab at a time, reusing the board engine's Web Locks approach
- [ ] Rust crypto store in IndexedDB, with a clear message when storage is unavailable or evicted. The encrypted store in IndexedDB is shown. No test names the message for storage that is unavailable or was evicted, so this stays open
- [x] Recovery key created and confirmed before messaging activates; restore on a new device
- [x] Cross-signing and device verification by emoji. A QR code is not part of this phase (D-21)
- [x] Rooms always created encrypted; unencrypted events refused and flagged
- [x] Canary test: known plaintext never appears in the relay, Synapse database or logs

### Phase 4: Chat and files

- [ ] UI specification reviewed against `DESIGN.md` before any interface code
- [ ] `/messages` route, command palette actions and keyboard access
- [ ] Conversation list ordered by who is waiting, not by most recent
- [ ] Direct and group chat: send, reply, react, edit, delete, read receipts
- [ ] Files encrypted before upload, 100 MB limit, expiry stated; images, documents, voice notes
- [ ] Safe rendering: text and allowlisted formatting only; no inline HTML or SVG
- [ ] Offline queue: delivered once, in order, with visible failures and retry
- [ ] Bounded history with an explicit "show earlier"; no infinite scroll
- [ ] Block, report and leave within two actions of any message
- [ ] The block step lists the groups the person will leave, before they confirm. Before removing a contact, an adult and a minor see the same list
- [ ] Reactions and room names travel encrypted; until then the server refuses both, because Matrix sends them readable
- [ ] Turning messaging on asks for a name as well as an age band, and says that other people see that name
- [ ] Privacy Curtain hides names, text and files
- [ ] Two-browser end-to-end tests; axe with zero serious or critical findings; screen-reader pass

### Phase 5: Board and alerts

- [ ] State signals: people waiting, oldest wait, missed calls; schema refuses text and names
- [ ] "People waiting on you" Watch with a personal baseline and a table view
- [ ] Why text explains the placement without revealing the message
- [ ] Alert tiers: messages T2, raised conversations T1, budgets and quiet hours respected
- [ ] Web Push with content-free payloads, decrypted on the device; honest guidance for iOS Safari
- [ ] Glance can open a conversation; it does not read messages or send them to an AI provider
- [ ] Replay check: adding messenger signals does not lower hero precision

### Phase 6: Calls and conferences

Built on `feature/messenger-calls`, not merged, so nothing is ticked. It uses no MatrixRTC state events and no `lk-jwt-service` ([ADR-0015](adr/README.md#adr-0015), decision 6). Still open: TURN over TLS, a separate device check screen, Firefox and Safari, a direct look at the SFU's frames, and the load test. Switching it on: [CALLS.md](../deploy/synapse/CALLS.md).

- [ ] **Spike, five working days at most:** own interface on MatrixRTC and LiveKit with media encryption and key rotation in Chrome, Firefox and Safari. If it fails, use isolated Element Call
- [ ] LiveKit and `lk-jwt-service` in Compose, pinned, with TURN over TLS for restrictive networks
- [ ] Call access limited to current room members, checked at the server
- [ ] One-to-one voice and video; ring for 45 seconds at most; quiet hours and per-contact settings
- [ ] Device check, mute, camera, speaker choice, screen share, reconnect after network loss
- [ ] Conferences up to 12, with an active-speaker layout and keyboard controls
- [ ] No capture before a user action; capture indicator always visible; tracks stop at hang-up
- [ ] Keys rotate when someone leaves; the SFU is shown to carry only encrypted frames
- [ ] Content Security and Permissions Policy updated for calls only
- [ ] Load test on the real host, which sets the published participant limit

### Phase 7: Guests and handoff

- [ ] Guest links: 128-bit secret in the URL fragment, 24-hour limit, revocable
- [ ] Waiting room: the host admits or refuses each guest
- [ ] Guest page that loads without an account, board data or telemetry
- [ ] Guest name labelled as unverified; guest links off for people under 18
- [ ] "Message on WhatsApp", Messenger, Instagram and iMessage links with graceful fallback
- [ ] Share a call link through the system share sheet
- [x] CI check that no bridge code, session-cookie scrapers, or external messaging credentials enter the repository (`pnpm security:bridges`; aligned with [ADR-0016](adr/README.md#adr-0016))

### Phase 8: Launch readiness

- [ ] Export and deletion cover messages, files, contacts, reports and the homeserver account
- [ ] Retention jobs for messages, media and reports, verified in storage
- [ ] Safety console: report queue, account limits, audited access, no message access
- [ ] Health, capacity and error monitoring without content
- [ ] Backups for Synapse, media and signing keys; timed restore drill
- [ ] Runbooks: outage, key rotation, abuse, legal request, version upgrade, kill switch
- [ ] Update `PRIVACY.md`, `SAFETY.md`, `SECURITY.md`, `SELF_HOSTING.md` and the threat model
- [ ] Accessibility audit of chat and calls, including captions as a stated gap or a delivered feature
- [ ] External security review with no open high findings
- [ ] Decisions H-1 to H-8 recorded
- [ ] Staged rollout: team, then 10 invited users, then the alpha group, with stop rules at each step

---

## 5. Done means

A phase is finished when:

- Its requirements have passing automated tests, run against real services where a server enforces the rule.
- `pnpm run ci` passes, and relay branch coverage for new files is at least 80%.
- With the flag off, existing tests pass unchanged and the initial bundle does not grow.
- Code review and `/gsd-secure-phase` have no open high findings.
- This checklist and the GSD state are updated.

**Stop rules.** Pause the rollout if hero precision falls below its §23.2 guardrail, session length rises above its ceiling, any message text reaches a server outside a report, or a block or contact rule can be bypassed.

## 6. Main risks

| Risk | What we do | Where |
|---|---|---|
| Media encryption is unreliable in one browser | Spike first, with a ready fallback | Phase 6 |
| Legal review changes the age or reporting rules | Start now; keep rules in one policy file | Phase 2 |
| The chat client is too heavy for the performance budget | Lazy chunks and a budget from the first commit | Phase 3 |
| Browser storage eviction loses keys | Recovery key required before activation | Phase 3 |
| Home-hosted network cannot carry conferences | Load test sets the limit; the media server can move to a cloud host without client changes | Phase 6 |
| A Matrix upgrade breaks sign-in | Pinned versions and a real-Synapse integration test | Phase 1 onward |

## 7. Not in this plan

Bridges or a unified inbox, federation, public rooms or channels, call recording, phone-number calling, bots, AI reading of messages, and native mobile call integration. That last one needs the M3 mobile client.
