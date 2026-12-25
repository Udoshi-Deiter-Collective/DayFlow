# Requirements — DayFlow Messenger (workstream `messenger`)

Scope: PRD Amendment A2 (§15.5, §18.6) and ADR-0015. Normative source: `docs/DayFlow-PRD.md` Appendix A.7. `MSG-n` is `DF-n`.

Phase numbers here belong to this workstream only and are unrelated to the main roadmap's phases.

## v1 Requirements

### Homeserver & Sessions

- [x] **MSG-151**: Sign-in to the homeserver is possible only through the relay, from an approved DayFlow device — *Public login and registration return 403/404; pending and revoked devices are refused* (DF-151)
- [x] **MSG-152**: Revoking a DayFlow device or account ends its messenger session within 60 s — *Integration test against a real homeserver* (DF-152)
- [x] **MSG-153**: Homeserver identifiers reveal no email, name, account ID or sign-up time — *Random localpart and device ID; unit test* (DF-153)
- [x] **MSG-154**: Federation, public rooms, user directory and server link previews are off — *Configuration assertion and live probe* (DF-154)
- [x] **MSG-157**: Policy checks fail closed — *Relay-down test: invites refused* (DF-157)

### Contacts & Safety Policy

- [ ] **MSG-155**: No contact without mutual acceptance, enforced by the server — *Direct-API test bypassing the client is refused* (DF-155)
  - Shown for the server on 2026-12-24 (`contacts.itest.ts`, `create-room.itest.ts`, `room-attacks.itest.ts`, `strangers.itest.ts`). Open: inviting and accepting on the screen (Phase 4)
  - Shown on the screen on 2026-12-25: inviting by link and by code, and accepting (`browser-app-three.itest.ts`)
- [ ] **MSG-156**: Block stops messages, calls and invitations at the server and is not disclosed — *Two-account integration test* (DF-156)
  - Shown for the server: messages, invitations and room keys (`contacts.itest.ts`, `shared-rooms.itest.ts`, `to-device.itest.ts`). Open: calls (Phase 6). Known limit: the person who blocked leaves all shared groups at once, and nobody can bring the two together again; both can be noticed (D-62)
  - Shown on the screen on 2026-12-25: what the blocked person sees and hears in the chats equals an ordinary leave (`browser-app-three.itest.ts`). Still open: calls
- [ ] **MSG-158**: Age band is required to enable messaging and drives §18.6 defaults — *Policy matrix test* (DF-158)
  - Shown for the server: every pair of bands by link and code (`minors-and-groups.itest.ts`, `safety-store-cases.ts`). Open: the question on the screen, no guest links under 18 (Phase 7), and counsel's review of bands and rules (H-5). Messaging for minors stays off by default
- [ ] **MSG-159**: Reporting discloses only what the reporter selects — *Payload equals the on-screen preview* (DF-159)
  - Shown for the server: the stored report equals the bytes sent (`reports.itest.ts`). Open: the preview itself (Phase 4)
  - Shown on the screen on 2026-12-25: the opened report equals the preview (`browser-app-three.itest.ts`)

### Encrypted Client Core

- [ ] **MSG-150**: Messenger is optional; DayFlow is fully functional with it off — *Messenger-off E2E; no messenger code in the initial bundle* (DF-150)
- [ ] **MSG-160**: Every room is encrypted; unencrypted events are refused — *Server and client tests* (DF-160)
- [ ] **MSG-161**: The relay never receives message text, file contents, media or their keys. The single exception is text a person selects for a report (§15.5, DF-159) — *Canary-plaintext test across relay, homeserver database and logs* (DF-161)
- [ ] **MSG-162**: Encrypted key backup with a recovery key, saved before messaging activates; loss is explained honestly — *New-device restore E2E; no reset backdoor* (DF-162)
- [ ] **MSG-163**: Unverified devices are visible to the other person — *Cross-signing test* (DF-163)

### Chat & Files

- [ ] **MSG-164**: Direct and group chat: send, reply, react, edit, delete, receipts — *Two-browser E2E* (DF-164)
  - Shown for text on 2026-12-25 with two and three people (`browser-app-three.itest.ts`, `browser-app-chat.itest.ts`). Stays open until Part B of Phase 4
- [ ] **MSG-165**: Encrypted file exchange up to 100 MB with safe handling — *Ciphertext at rest; HTML/SVG never rendered inline* (DF-165)
- [ ] **MSG-166**: Offline sends queue and deliver once, in order — *Airplane-mode E2E* (DF-166)
  - Shown for text (`browser-offline.itest.ts`). Stays open until Part B of Phase 4

### Board & Alerts

- [ ] **MSG-167**: Messages reach the engine only as device-derived state without text — *Signal schema test; no body, sender name or room name* (DF-167)
- [ ] **MSG-168**: Message alerts obey tiers, budgets and quiet hours; push payloads carry no content — *Payload assertion; budget tests* (DF-168)

### Calls & Conferences

- [ ] **MSG-169**: Calls: 1:1 and up to 12 people with audio, video and screen share, media E2EE — *Encrypted-frame check at the SFU; load test* (DF-169)
- [ ] **MSG-170**: Camera and microphone need a user action each call and always show an indicator — *E2E: no capture before the action; tracks stop at hang-up* (DF-170)

### Guests & Handoff

- [ ] **MSG-171**: Guest links expire, need host admission and expose no other conversation — *Expiry, replay and denied-admission tests* (DF-171)
- [ ] **MSG-172**: Outside networks are handoff only — *No bridge code or credentials in the repository* (DF-172)

### Launch Readiness

- [ ] **MSG-173**: Export and deletion cover messages, files, contacts and homeserver account — *Deletion verified in homeserver storage* (DF-173)
- [ ] **MSG-174**: Counsel sign-off, staffed report queue, external security review and restore drill before any public release — *Signed launch record* (DF-174)

## Out of Scope

- Bridges or a unified inbox for WhatsApp, Messenger, Instagram or iMessage — PRD §18.1, ADR-0015
- Federation, public rooms, people search, bots, call recording, phone-number calling
- AI access to message content
- Native mobile call integration — needs the M3 mobile client

## Traceability

| Requirement | Phase | Status |
|---|---|---|
| MSG-150 | Phase 3 | Pending |
| MSG-151 | Phase 1 | Complete |
| MSG-152 | Phase 1 | Complete |
| MSG-153 | Phase 1 | Complete |
| MSG-154 | Phase 1 | Complete |
| MSG-155 | Phase 2 | Server and screens shown; close with Phase 4 |
| MSG-156 | Phase 2 | Server shown; calls open (Phase 6) |
| MSG-157 | Phase 1 | Complete |
| MSG-158 | Phase 2 | Server shown; screens, guest links and H-5 open |
| MSG-159 | Phase 2 | Server and preview shown; close with Phase 4 |
| MSG-160 | Phase 3 | Pending |
| MSG-161 | Phase 3 | Pending |
| MSG-162 | Phase 3 | Pending |
| MSG-163 | Phase 3 | Pending |
| MSG-164 | Phase 4 | Shown for text; Part B open |
| MSG-165 | Phase 4 | Pending |
| MSG-166 | Phase 4 | Shown for text; Part B open |
| MSG-167 | Phase 5 | Pending |
| MSG-168 | Phase 5 | Pending |
| MSG-169 | Phase 6 | Pending |
| MSG-170 | Phase 6 | Pending |
| MSG-171 | Phase 7 | Pending |
| MSG-172 | Phase 7 | Pending |
| MSG-173 | Phase 8 | Pending |
| MSG-174 | Phase 8 | Pending |

**Coverage:** 25 of 25 requirements mapped. MSG-150's relay half is proven in Phase 1 and closed in Phase 3.
