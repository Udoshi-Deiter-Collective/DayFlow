# Phase 2: Contacts & Safety Policy - Research

**Researched:** 2026-12-24
**Domain:** Synapse v1.167.1 module callbacks, relay contact/block/age/report rules, child-safety duties
**Confidence:** HIGH for Synapse behaviour; MEDIUM for schema and API design; LOW to MEDIUM for legal facts (counsel needed)

Tags: `[EXP]` experiment in the pinned image (Compose project `dayflow-p2-research`, since removed); `[SRC]` Synapse source from that image (paths under `synapse/`); `[REPO]` worktree; `[DOC]` official or primary page; `[2ND]` secondary page or search summary; `[ASSUMED]` not verified.

## Summary

The design can work, but the Phase 1 callback set cannot carry it. `user_may_*` callbacks see no messages and no ordinary state changes, and `check_event_for_spam` misses membership events and everything `createRoom` and upgrade write. The third-party-rules callback **`check_event_allowed` sees every room event by every route**, including all of these, and must become the main enforcement point [EXP].

Three gaps are outside any callback: **to-device messages** (any user can send to any user ID), typing/receipts, and key queries [EXP]. A small private-API wrapper closes the first [EXP]. The ignore list hides a blocked person's messages but **not** their state events, profile changes, receipts, typing or to-device messages [EXP]; free text also travels in membership `reason` fields [EXP].

A relay call per event costs about 3 ms plus relay time [EXP]. **Do not cache.** A block then takes effect on the next event with nothing to invalidate. A direct room ends by the relay signing in as the blocker and leaving, without admin rights [EXP].

**Primary recommendation:** structural rules (event allowlist, state values) in the module; relationship rules in one relay decision function; block and age rules evaluated at decision time, never materialised into room state.

<user_constraints>
## User Constraints (from CONTEXT.md)

Draft; this research proposes changes under "Corrections to CONTEXT".

### Locked Decisions
#### Carried forward
- **D-01:** Every Phase 1 decision still holds: worktree only, `dayflow-messenger-test` for containers, flag off means unchanged behaviour, fail closed, no Synapse admin user, no message content in the relay, D-20 commit gates.

#### Contacts and invites
- **D-02:** Contact needs mutual acceptance. States: requested, accepted, declined, removed, blocked. No directory, and no lookup by email, phone or name. An API response never reveals whether an account exists.
- **D-03:** A private invite is a random token of at least 128 bits, shown once and stored only as a hash. Single use, 72-hour expiry, revocable. Redeeming it creates a request that the inviter must confirm; it does not connect people by itself. Link and QR code carry the same token.
- **D-04:** In-person code: short-lived (5 minutes), single use, attempt-limited. Required when exactly one of the two is under 18. The documentation says plainly that a code makes remote contact harder but cannot prove that two people are in the same place.

#### Age
- **D-05:** An age band (13-15, 16-17, 18+) is required before messaging can be enabled; without one every policy check is refused. Under 13 is refused. Only the band is stored, never a birth date.
- **D-06:** Changing a band is limited and audited. A change re-evaluates existing contacts, and any pair that is no longer allowed stops working.
- **D-07:** Rules for each pair of bands live in one data table with a full matrix test, because counsel (H-5) may change them.
- **D-08:** Messaging for under-18 bands is built and tested but off unless a separate setting turns it on. That setting defaults to off and waits for counsel. Turning it off later stops messaging for those accounts.

#### Enforcement
- **D-09:** The relay's policy endpoint starts answering for real; anything it does not recognise is refused. The module stays thin, and the shared contract file stays the single definition of the requests.
- **D-10:** Invitation, room creation, join and group size are enforced at the server. Direct rooms hold exactly two accepted contacts. Groups hold up to 50 people; each member is added by one of their own contacts and agrees before joining.
- **D-11:** Public rooms, rooms joinable by room ID, aliases, directory publishing, 3PID invites, guest access and unencrypted rooms are refused, including later state changes such as `m.room.join_rules`. Phase 1 found that `createRoom` with `visibility: public` succeeds.
- **D-12:** Refusals do not say why, so a client cannot learn that it was blocked or that an account is a minor.

#### Blocking and removal
- **D-13:** Blocking takes effect at the server at once, ends shared direct rooms, and stops invitations and future calls. The blocked person is not told, and the API gives them nothing that differs from an ordinary removal.
- **D-14:** If ending a room cannot reach Synapse, it is retried like a Phase 1 revocation. Until then the policy must already refuse new messages.
- **D-15:** Research must settle what a block does in a group both people belong to. Starting position: both stay members, and the blocker's server-side ignore list hides the blocked person's messages.

#### Reports
- **D-16:** A report holds exactly the messages the reporter selected, as submitted, plus their stated reason. The server adds nothing from Synapse. Encrypted at rest with the relay's existing envelope encryption, size-limited, with a stated retention period.
- **D-17:** Only an authorised admin can read a report, and every read is audited before the content is returned. Names in a report are the reporter's claim; the record says that it is unverified.

#### Limits
- **D-18:** Limits on invites per day, pending requests, redemption attempts and new accounts. Values are settings with tested defaults.

### Claude's Discretion
- Table layout, endpoint paths and module structure, following existing patterns

### Deferred Ideas (OUT OF SCOPE)
- Interface for contacts, blocking and reporting: Phase 4
- Guest link rules: Phase 7

Also out of scope (domain): encryption client (Phase 3), calls (Phase 6), deployment (Phase 8). Open for a person: H-5 counsel, H-6 report queue owner, H-7 retention period.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research support |
|----|-------------|------------------|
| MSG-155 | No contact without mutual acceptance, enforced by the server | Findings 1, 4, 5 |
| MSG-156 | Block stops messages, calls, invitations; not disclosed | Findings 1-4, 8 |
| MSG-158 | Age band required; drives §18.6 defaults | Findings 5, 7 |
| MSG-159 | Reporting discloses only what the reporter selects | Findings 6, 7 |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

Strict TypeScript, no `any`, named exports, Zod at boundaries, parameterized SQL, immutable patterns, files under 800 lines; Python type hints; test first, 80% floor (ROADMAP quality gates and D-20 apply); conventional commits; new env vars in `.env.example`; never log secrets. ADR-0015 and PRD govern. `DESIGN.md` not engaged.

## Findings

### 1. What each callback covers (HIGH)

| Action | `user_may_*` | `check_event_for_spam` | `check_event_allowed` |
|---|---|---|---|
| Message, encrypted, reaction, redaction | none | yes | **yes** |
| State PUT (join rules, history, encryption, power, guest, name, custom) | `user_may_send_state_event` | yes | **yes** |
| `createRoom` initial state and members | `user_may_create_room`, `user_may_invite` | **no** | **yes** |
| Invite by `/invite` or state PUT | `user_may_invite` | no | **yes** |
| Join | `user_may_join_room` (skipped for new room and admins) | no | **yes** |
| Knock, kick, ban, leave | **none** | no | **yes** |
| Upgrade | `user_may_create_room` | only some copied events | **yes** (sees `m.room.tombstone`) |
| Restricted `join_rules` | state callback | yes | **yes** |
| `m.room.third_party_invite` state event | state callback | yes | **yes** (accepted today) |
| Delayed event at fire time | state callback | yes | **yes** |

All [EXP]. Delayed events are off by default (`max_event_delay_duration` unset) [SRC `config/server.py`].

Behaviour the planner must know:
- **A refusal inside `createRoom` leaves a partial room** (creator only, or full state without the invitee) [EXP]. A refusal by `user_may_create_room` leaves nothing, and its `config` carries `preset`, `invite`, `creation_content`, `initial_state` [EXP]. So validate the whole request there, invitees included.
- **A denied self-leave traps the user** [EXP]. Allow `leave` where sender equals target locally, without calling the relay, so that leaving works while the relay is down.
- Denying `m.room.tombstone` aborts an upgrade cleanly [EXP].
- Refusal is 403 `M_FORBIDDEN` "This event is not allowed in this context" [EXP]. An exception in the callback becomes 500 [SRC `third_party_event_rules_callbacks.py`]: catch everything and return `(False, None)`.
- `private_chat` and `trusted_private_chat` emit **`guest_access: can_join`**; an `initial_state` override to `forbidden` works. An `initial_state` encryption algorithm of `bogus` is accepted [EXP].
- `trusted_private_chat` in room version 12 makes invitees **additional creators** (unremovable power) [EXP]. Refuse that preset and `additional_creators`. Room version 10 can still be requested [EXP]; allow only the default.
- Membership `reason` on invite reaches the invitee before they accept: an unsolicited text channel [EXP]. `enable_set_displayname: false` blocks the profile API but **a member PUT can still set `displayname`** [EXP].
- A profile change calls `user_may_join_room` for every joined room [EXP]. Keep profile changes disabled.

**Not covered by any callback** [EXP]:

| Surface | Behaviour | Action |
|---|---|---|
| `sendToDevice` | 200 to any user ID, delivered, including `m.key.verification.request` | Module wrapper (below) |
| Typing, receipts | Members only; not passed through any callback | Accept; Phase 4 client filters |
| `/keys/query`, `/keys/claim` | A stranger who knows the ID gets the device keys | Accept; IDs are random |
| `/profile/{id}` | Same 403 for non-shared and nonexistent | Nothing |
| User directory | Disabled | Nothing |
| `/rooms/{id}/report`, `/users/{id}/report` | Synapse's own reporting, into its database | Refuse in the proxy rules [REPO: current allowlist passes `/rooms/`] |

**To-device guard** [EXP]: at module start, replace `api._hs.get_device_message_handler().send_device_message` with a wrapper that keeps only targets equal to the sender or in `store.do_users_share_a_room(sender, [target])`, then calls the original. Dropped messages still return 200. Shared room: delivered; after the other side left: dropped. It uses private API, like the existing `_hs.get_clock()`: add a live canary test. Consequence [ASSUMED]: room keys cannot be sent to a merely invited member, so Phase 3 should use `history_visibility: joined` or share keys after join. Phase 6 call keys travel between room members and pass.

### 2. Performance: no cache (HIGH)

One Synapse (Postgres, 20 cores), text sends, stub relay [EXP]:

| Added relay time | Sequential p50 / p95 | 20 rooms in parallel p50, rate |
|---|---|---|
| no call | 19 / 22 ms | 230 ms, 86/s |
| 0 ms | 22 / 28 ms | 259 ms, 76/s |
| 5 ms | 27 / 31 ms | 260 ms, 76/s |
| 20 ms | 42 / 46 ms | 295 ms, 67/s |

(First 0 ms run showed 63 ms; not reproduced, probably a stub TCP artefact.) At alpha scale this is negligible. **Recommendation: call the relay for every non-local decision; one indexed SQL query.** No cache, no invalidation endpoint, fail closed by construction. Costs: relay outage stops sending (correct under MSG-157), and the client cannot tell outage from refusal by the 403, so Phase 4's outbox should check relay health before marking a message refused.

### 3. Ending a direct room without an admin (HIGH)

JWT login as the blocker with a fresh device ID, leave, logout [EXP with password login as stand-in; Phase 1 already proves the JWT path].

| Question | Result [EXP] |
|---|---|
| What the other sees | An ordinary `m.room.member` `leave` by the blocker; also a `device_lists` changed/left entry for them |
| Does it reveal a block | No difference from removal if removal uses the same code path |
| History | Remaining person keeps and can read it |
| Sending afterwards | **Synapse allows it**; the policy must refuse (only one member left) |
| Re-invite the leaver | Synapse allows it; the policy must refuse |
| Ban the leaver | Refused by power levels with `private_chat`; also refuse in module |
| Profile of the leaver | 403 |

- **Leave, do not kick** (a kick is visible as such), and **do not `forget`**: forgetting removes the blocker's history, which they may need for a report.
- Find rooms at run time: `/sync` for joined and invited rooms, then act on rooms whose create content says `direct` and whose membership includes the other person. No room registry in the relay.
- Also reject a pending invite from the blocked person the same way.
- Queue it like `matrix_revocations` (versioned rows, no foreign keys, claim/complete/reschedule functions, same worker shape). Enqueue in the same transaction as the block. Until it runs, the policy already refuses (D-14), because it reads `blocks` on every event.

### 4. Block inside a shared group (HIGH for behaviour)

With `m.ignored_user_list` set [EXP], for the blocker:

| Hidden | Still delivered |
|---|---|
| Messages in `/sync`, `/messages`, `/context`, `/relations`; `/event/{id}` is 404 | **State events** (topic, name) in sync and history |
| Reactions, thread replies, unread counts | **Member events** including a changed `displayname` |
| Invites from the ignored person | Read receipts, typing, to-device, member list |

And the ignore is one-way: the blocked person still sees everything the blocker posts.

**Recommendation:** both stay (keeping D-15), plus: (a) the relay merges the ignore list as the blocker, in the same closure job; (b) the module refuses all post-creation state except membership and, for the group creator only, `m.room.name`; refuses `displayname`/`avatar_url`/`reason` in member events; (c) Phase 4 drops receipts, typing and verification requests from blocked users and offers "leave group" in the block flow, stating that the other person can still see the blocker's group messages. The DSA minors guidelines say blocked accounts should get no information about the user (§7), which this does not meet for groups: counsel question.

The ignore list is client-writable account data: a client must merge, not overwrite. That is the blocker's own choice, not an attack path.

### 5. Room kind, members, size (HIGH)

- Kind: require `creation_content["my.dayflow.room_kind"]` = `direct` | `group`. `m.room.create` is immutable and custom keys survive [EXP]. A room without it gets nothing but self-leave. Do not rely on `is_direct` (only an invite hint).
- Creator: sender of the create event. Members: `check_event_allowed` receives the current state [EXP]; pass every member event as `{userId, membership}`.
- Partially created rooms: they have kind from the create event, so the same rules apply; harmless.
- **Size limit holds under concurrency:** 12 simultaneous invites against a limit of 5 gave exactly 4 successes, by `/invite` and by state PUT, with a 200 ms delay between count and insert [EXP]. Synapse serialises membership per room in one process. This breaks with workers: record that as a deployment constraint. Count `join`, `invite` and `knock`.
- Rules that follow from state:
  - direct: members plus target at most 2; **a send needs exactly 2 in join/invite** who are accepted contacts. This makes removal and block effective with no knowledge of the other's identity.
  - group: at most 50; invite needs contacts(inviter, invitee); join needs contacts(inviter, joiner), where the inviter is the sender of the joiner's invite event, and `invited`.
  - **group with a minor (gap in D-10):** an adult's contact B can be added to a group holding the adult's in-person minor contact, giving B a channel to the minor. Require every adult-minor pair among members and target to be accepted contacts, checked on invite, join and send.

### 6. Reports with existing code (HIGH)

`encryptSecret(config.masterKey, body, reportId, 'abuse-report')` is enough, as `admin/ai-store.ts` does [REPO]. Do not use the reporter's account DEK: it dies with the account. `appendAdminAudit` exists and throws on failure, but `dayflow_app` holds UPDATE and DELETE on `admin_audit_log` (004), so it is not immutable, and the only admin role is `superuser`; the PRD's "safety role" does not exist [REPO].

**Smallest addition:** table `messenger_reports` with **no grant** to `dayflow_app`; `SECURITY DEFINER` functions to insert, list metadata, and `read`, which inserts into an append-only `messenger_report_access` row and returns the ciphertext in the same transaction. Auditing before return is then enforced by the database. Also write the normal admin audit entry.

- `reporter_account_id` and resolved `reported_account_id` without cascading foreign keys: reports outlive deletion.
- Body: strict Zod; up to 50 messages, 8 KB each; route `bodyLimit` 256 KB (global is 64 KB). Store the submitted bytes and return them unchanged; the MSG-159 test compares byte for byte.
- **Text only.** No attachment bytes, media URLs with keys, or room keys, so the relay never stores imagery.
- Fields: `category` including `child_safety` (sorted first), `closed_at`, `legal_hold_until`. Purge at `closed_at` + 180 days unless held.
- Same 202 whether or not the reported Matrix ID resolves.

### 7. Practice and law (facts only; not legal advice)

All links opened or searched 2026-12-24.

| Source (date) | Fact | Tag |
|---|---|---|
| [18 U.S.C. 2258A](https://www.law.cornell.edu/uscode/text/18/2258A) (amended 2024-05-07, 2025-12-18) | On actual knowledge, a provider must report to NCMEC's CyberTipline "as soon as reasonably possible". A submitted report is a preservation request for **1 year**; preserved material kept secure with limited access. No duty to monitor or scan. Fines for knowing and willful failure up to USD 600,000 first time for providers under 100M monthly users, 850,000 after | [DOC, Cornell LII] |
| [UK SI 2026/268](https://www.legislation.gov.uk/uksi/2026/268/made); [Commencement No. 7](https://www.legislation.gov.uk/uksi/2026/262/made) (in force 2026-04-07) | UK user-to-user services report child sexual exploitation content to the NCA (those already reporting to NCMEC generally exempt); register before first report; timing "immediately" to "without undue delay" by priority; report content and user data kept 1 year, reference number 5 years | [DOC]; commencement and exemption [2ND search summary] |
| [COPPA 16 CFR 312.2](https://www.law.cornell.edu/cfr/text/16/312.2), [312.10](https://www.law.cornell.edu/cfr/text/16/312.10); [2025 amendments](https://www.federalregister.gov/documents/2025/04/22/2025-05904/childrens-online-privacy-protection-rule) | Child is under 13. No indefinite retention; written retention policy. Amendments effective 2025-06-23, compliance 2026-04-22 | [DOC]; dates [2ND] |
| [GDPR Art. 8](https://eur-lex.europa.eu/eli/reg/2016/679/oj) (2016) | Where consent is the basis for an online service offered to a child: parental authorisation below 16; Member States may lower to no less than 13 | [2ND: read on gdpr.eu] |
| [DSA](https://eur-lex.europa.eu/eli/reg/2022/2065/oj/eng) recital 14 (2022) | Private messaging among a finite number chosen by the sender is not an "online platform" | [2ND] |
| [EU Art. 28 minors guidelines](https://www.agcom.it/sites/default/files/media/allegato/2025/EU%20Guidelines_for_minors_online_28%20DSA.pdf) (C(2025) 4764, 2025-07-14; OJ C/2025/5519) | For online platforms; micro and small enterprises exempt from Art. 28(1). Recommends: minors contactable only by previously accepted accounts, regardless of settings; join groups only after accepting; anonymous block/mute; blocked accounts get no information about the user; report on any user or content; suggests a message with connection requests to minors | [DOC, regulator's copy] |
| [UK Children's Code](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/childrens-information/childrens-code-guidance-and-resources/age-appropriate-design-a-code-of-practice-for-online-services/) | 15 standards: best interests; high privacy by default; geolocation and profiling off by default | [2ND search of ico.org.uk] |
| [Apple guideline 1.2](https://developer.apple.com/app-store/review/guidelines/) | UGC apps need filtering, reporting with timely response, blocking, published contact | [DOC] |
| [Apple age assurance](https://developer.apple.com/support/age-assurance/) | Age categories shared through Declared Age Range API: Texas accounts from 2026-06-04, California from 2027-01-01; others pending | [DOC] |
| [Google Play Child Safety Standards](https://support.google.com/googleplay/android-developer/answer/14747720) | Social and dating apps: published CSAE standards, in-app feedback, CSAM handling and reporting, child-safety contact | [2ND search summary] |
| Platform defaults: [Meta](https://about.fb.com/news/2024/01/introducing-stricter-message-settings-for-teens-on-instagram-and-facebook/) (2024-01-25), [Snap](https://newsroom.snap.com/friends-only-way-to-create-and-share-for-snapchatters-under-16) (2026-06-10) | Teens cannot be messaged by people they are not connected to | [DOC] |

**Open questions for counsel:**
1. Is DayFlow a provider under 2258A, and who registers with NCMEC, before anyone outside the team can report? (Recommend: before launch, with H-6.)
2. Does a reporter's disclosure give "actual knowledge" at submission or at first read?
3. Legal hold length and preservation controls; how they override deletion requests and the 180-day purge.
4. Do DSA, the UK Online Safety Act, or US state minor laws apply to this service at this size?
5. Under-13 refusal: may a refusal marker be stored to stop an immediate retry with another age?
6. Is self-declaration enough; do app-store age signals bind later mobile clients? (California's brackets appear to match ours [ASSUMED]; bill text not fetched.)
7. Parental consent below 16 in the EU if consent is the legal basis.
8. Should adults be able to contact 13-15 at all, even in person?
9. What may a request show about the other person before acceptance?

Not researched: US state social-media and app-store statutes beyond Apple's page, Australia's and Brazil's age laws.

### 8. Side channels (MEDIUM)

| Channel | Mitigation |
|---|---|
| Invite redemption: blocked, minor mismatch, expired, used, unknown, own, limit | One status, code and body; one SQL function; **do not consume** the invite on refusal (the inviter would see it used) |
| Redeemer infers "a valid link refused = age or block" | Partly unavoidable; uniformity limits certainty. Never a "needs a code" response |
| Contact list after block | Identical to removal: same fields, same `updated_at` behaviour; `blocks` readable only by the blocker |
| Synapse refusals | Same text per action whatever the reason [EXP]; unknown and existing targets refused before lookup |
| Counters | Refused attempts count the same for every reason |
| Room leave and device-list change | Same path for block and removal [EXP] |
| Own session endpoint | Age refusals concern only the caller |
| Residual | Blocked person who knows the ID can still query keys and so see new devices; shared groups (finding 4) |

## Standard Stack

No new dependency. Relay: Fastify, Zod, `pg`, existing `crypto/envelope.ts`, `crypto/tokens.ts`; tokens stored as `hmacDigest(tokenHmacKey, ...)` [REPO]. Module: Synapse's `register_third_party_rules_callbacks` plus the existing spam checker. Tests: Vitest, `unittest` in the pinned image.

## Architecture

```
client -> Synapse -> module --local: structure, event allowlist, state values, self-leave
                       |--HTTP--> relay /v1/internal/messenger/policy -> SQL facts -> pair-rule table
client -> relay /v1/messenger/* (age, invites, contacts, blocks, reports)
relay worker -> Synapse as the blocker (leave direct rooms, merge ignore list)
```

### Module rules (local, deny by default)
- Event types: `m.room.encrypted`; `m.reaction` (only `m.relates_to`, key at most 16 characters); `m.room.redaction` (no `reason`); `m.room.member` (no `reason`, `displayname`, `avatar_url`; `invite`, `join`, `leave`; kick only by the group creator; no ban or knock); creation state, each only if that type is not already in state: create, power_levels, join_rules `invite`, history_visibility in {`joined`,`invited`,`shared`}, guest_access `forbidden`, encryption `m.megolm.v1.aes-sha2`; `m.room.name` (group creator). Everything else refused, including `m.room.message`.
- `user_may_create_room`: preset `private_chat` only; no `visibility: public`, `room_alias_name`, `invite_3pid`, `additional_creators`, non-default `room_version`; kind present; then ask the relay about all invitees.
- Alias, publish, 3PID: refuse locally. Keep `user_may_invite` and `user_may_join_room` as second checks.
- Config: `enable_set_displayname: false`, `enable_set_avatar_url: false`.

### Contract additions
`send_event {userId, roomId, roomKind, eventType, membership?, targetUserId?, members[]}`; `create_room` gains `roomKind`, `invitees[]`. Strict schemas; contract JSON stays the single definition; unknown shape denies.

### Schema (next migration)

| Table | Columns | Access for `dayflow_app` |
|---|---|---|
| `messaging_profiles` | account, `age_band` check, changed_at | own row SELECT; writes by function |
| `messaging_band_changes` | account, old, new, at, actor | insert by function only |
| `messenger_invites` | inviter, kind `link`/`code`, token_hmac unique, expires, used_at, revoked_at | own SELECT; redeem by function |
| `contacts` | `account_low < account_high` PK, status, requested_by, method, updated_at | SELECT where either side is current account; no write grant |
| `contact_blocks` | blocker, blocked PK | SELECT only for blocker; writes by function |
| `messenger_limits` | account, action, day, count | function only |
| `messenger_room_jobs` | actor localpart, other localpart, version, attempts, next_attempt_at | function only, as 007 queue |
| `messenger_reports`, `messenger_report_access` | finding 6 | function only |

- Two-account rows: writes only through `SECURITY DEFINER` functions (pinned `search_path`, `REVOKE ... FROM PUBLIC`) that take the caller from `current_setting('app.current_account_id')`, not a parameter. Follow 007's queue: RLS enabled, **not forced**, where the owner's functions must cross accounts [REPO].
- Each pair transition first takes `pg_advisory_xact_lock(hashtextextended(low || ':' || high, 0))`.
- Decision is evaluated live: enabled profiles, account open, contact `accepted`, no block either way, stored `method` satisfies the current band pair. D-06 then needs no sweep: a disallowed pair stops at once.
- The pair table is one typed constant in the relay: minor+minor allows link or code; adult+adult link or code; minor+adult code only; any minor requires the minors setting. SQL returns facts, TypeScript applies the table (matrix test).
- Both sides need a `matrix_identities` row before acceptance (today created on first session): create it when the age band is set. Accepted contacts return each other's Matrix ID.
- Band refusal also applies to `POST /v1/messenger/session`; turning the minors setting off queues their revocations.

### API
`GET|PUT /v1/messenger/age-band`; `POST|GET /v1/messenger/invites`, `DELETE .../:id`, `POST .../redeem`; `GET /v1/messenger/contacts`, `POST .../:id/accept|decline`, `DELETE .../:id`; `GET|POST /v1/messenger/blocks`, `DELETE .../:id`; `POST /v1/messenger/reports`; `GET /v1/admin/messenger/reports`, `POST .../:id/read|close|hold` (POST for read, since it writes). All 404 with the flag off.

Tokens: link 32 random bytes; code 10 Crockford base32 characters (50 bits), 5 minutes, 5 wrong tries per account per hour plus a global cap. Limits live in Postgres per account; the existing route limiter is keyed by IP [REPO].

## Common Pitfalls

1. Enforcing with spam-checker callbacks only: knock, kick, ban, `createRoom` state and membership slip past.
2. Refusing late in `createRoom`: partial rooms. Validate in `user_may_create_room`.
3. Denying self-leave, or asking the relay for it.
4. Letting the module raise: 500, not 403.
5. Passing the current user as a SQL function parameter: cross-account forgery.
6. `forget` after leaving: destroys the blocker's evidence.
7. Block racing accept: without the pair lock, accept can commit after the block's update.
8. Phase 1 live tests create rooms without kind and send `m.room.message`; `policy.itest.ts` and the contract tests must change with the rules.
9. Synapse workers would break the size limit.
10. MSG-161 ("relay never receives message text") conflicts with reports: the canary test must name the report endpoint as the only exception, and report bodies must never be logged.
11. The closure login counts against `rc_login` (account 1/s, burst 30): honour `retry_after_ms` as the revocation worker does.

## Environment Availability

Docker and the pinned images are present. Gap: Phase 1's live tests use a stub as the relay. MSG-155/156 need the **real relay** answering Synapse: run it as a container on the test Compose network (`Dockerfile.relay`), with its throwaway Postgres [ASSUMED feasible]. Do not bind a host relay to `0.0.0.0`. Production reachability stays Phase 8 (D-27).

Phase 1 moved during research: HEAD `f435862` (01-05 done); 01-06 open. The policy route still denies everything [REPO].

## Validation Architecture

### Test framework
| Property | Value |
|---|---|
| Framework | Vitest (project `relay`), `*.pg.test.ts` for SQL, Python `unittest` in the pinned image, `*.itest.ts` live |
| Quick run | `pnpm test:relay` |
| Full | `pnpm lint && pnpm typecheck && pnpm boundaries && pnpm test:relay` |
| Live | `pnpm test:messenger:integration` (own Compose project) |

### Requirement to check map
| Req | Behaviour | Type | Command | Exists |
|---|---|---|---|---|
| MSG-155 | Invite lifecycle: hashed, single use, 72 h, revoke, confirm needed; double redemption gives one request; crossing requests give one pair; RLS hides others | unit + pg | `pnpm test:relay` (pg suite with database) | Wave 0 |
| MSG-155 | Direct Matrix calls by a non-contact: createRoom+invite, invite by both routes, join, knock, state changes, upgrade, message, to-device, all refused; contacts succeed | live | integration | Wave 0 |
| MSG-155 | Module allowlist, create validation, deny on every failure; 51st member; concurrent invites | unittest + live | both | extend |
| MSG-156 | Block against accept in both orders; block row invisible to blocked; job retry with Synapse down | pg + unit | `pnpm test:relay` | Wave 0 |
| MSG-156 | Two accounts: send refused at once (also with worker stopped), room left, re-invite refused; blocked side's API and sync identical to removal; group ignore list; to-device dropped | live | integration | Wave 0 |
| MSG-158 | Full matrix: bands x bands x method x minors setting x block x status; no band refuses everything; under-13 refused; band change stops pairs; minor group rule | unit | `pnpm test:relay` | Wave 0 |
| MSG-158 | Minor-adult pair by link refused, by code allowed, through live Synapse | live | integration | Wave 0 |
| MSG-159 | Stored and returned body equals submitted bytes; extra fields rejected; no ciphertext SELECT for app role; read without audit impossible; purge and hold; canary not in logs | unit + pg | `pnpm test:relay` | Wave 0 |

(Phase 2 cannot test "equals the on-screen preview": Phase 4 must assert the preview is built from the same object that is sent.)

**Sampling:** quick run per commit; live per wave; both at the phase gate. **Wave 0:** real-relay live stack; contract fixtures for new actions; role-based pg fixtures with two accounts; matrix fixture.

Race tests: double redemption; block during accept; crossing requests (A redeems B's link while B redeems A's); concurrent group invites; block during an in-flight send (one event may pass: document); band change during accept.

## Security Domain

| ASVS | Applies | Control |
|---|---|---|
| V2 Authentication | yes | Existing device sessions; policy secret constant-time |
| V4 Access control | yes | RLS, definer functions, module allowlist, admin auth |
| V5 Validation | yes | Zod strict; module checks event content |
| V6 Cryptography | yes | Existing envelope and HMAC; `randomBytes` |
| V7 Logging | yes | No tokens, IDs-to-account or report content |
| V11 Business logic | yes | Pair lock, DB limits, single use |

| Threat | STRIDE | Mitigation |
|---|---|---|
| Modified client reaching a stranger | Elevation | `check_event_allowed` plus to-device guard |
| Code or token guessing | Spoofing | Entropy, attempt limits |
| Grooming through a mutual adult's group | Elevation | Minor group rule |
| Unsolicited text in reason/name/reaction fields | Harassment | Field allowlist |
| Report store disclosure | Information disclosure | Encryption, function-only access, audit |
| Band self-misstatement | Spoofing | Change limits, audit; residual risk, documented |

## Corrections to CONTEXT

1. **D-02:** "blocked" is not a state of the shared pair; it would be readable by the blocked person. Use a one-sided `contact_blocks` table.
2. **D-03/D-04:** a link must never connect an adult with a minor, and no response may ask for a code. Refusal does not consume the invite. "In-person code exchange" (PRD) may mean mutual; one-way code plus inviter confirmation is proposed, for counsel.
3. **D-05:** also refuse the session endpoint without an allowed band. Under-13 retry handling is undecided (§7 q5).
4. **D-06:** define "limited": lowering is immediate; raising at most once per 365 days self-service, otherwise by admin [ASSUMED values].
5. **D-09:** "module stays thin" cannot hold as written. Structural rules belong in the module; add the `send_event` contract action.
6. **D-10:** enforcement must use `check_event_allowed`; the spam checker is not enough. Add the room-kind marker and the **minor-in-group rule**.
7. **D-11:** as written, every `private_chat` room would be refused: the preset sets `guest_access: can_join`, so the client must override it. Add refusals for `trusted_private_chat`, non-default room versions, non-allowlisted event types and `m.room.third_party_invite`.
8. **New decision needed:** to-device filtering (private-API wrapper). No current decision covers this channel.
9. **D-13:** end rooms by the blocker leaving, without kick or forget; block and removal share one job. Membership `reason` must be refused.
10. **D-15:** the ignore list alone is insufficient (finding 4). It also does not stop the blocked person seeing the blocker.
11. **D-16:** text only. Record the exception to D-01 and MSG-161 (the relay receives message text that a reporter discloses). Resolving a reported Matrix ID to an account uses relay data.
12. **D-17:** there is only `superuser`, and `admin_audit_log` can be altered by the app role. Use the function-enforced access log; record the missing safety role for H-6.
13. **H-7:** PRD §13.8 already states 180 days after closure, legal minimum applies. Use it and add legal hold.
14. **D-18:** "new accounts" is undefined. Propose a lower invite limit for accounts younger than 7 days; suggested defaults: 10 invites/day (3 when new), 20 pending, 5 wrong codes/hour, 10 reports/day [ASSUMED].

## Assumptions Log

| # | Claim | Risk if wrong |
|---|---|---|
| A1 | Real relay runs in the test Compose network | Live tests need another route |
| A2 | Key sharing to invitees is lost under the to-device guard; `joined` history avoids it | Undecryptable messages in Phase 3 |
| A3 | Limit and band-change defaults | Tune |
| A4 | California bracket match | Band redesign for mobile |
| A5 | JWT login behaves like password login for leave/logout side effects | Extra observable; live test covers it |

Not tested: the real relay under load; a real Matrix client (does it tolerate refused state and member fields?); sliding sync with the closure job; Synapse restart with the wrapper (test at each upgrade).

## Open Questions (RESOLVED: 1 by D-19 and D-43, 2 by D-30, 3 by D-27; 4 is with counsel, H-5)

1. What does each side see before accepting (display name only is proposed, never email or band)? Needs a person.
2. May a blocker and blocked adult be added to the same new group by a third person? Proposed: allow for adults (refusing tells the third person), refuse if either is a minor.
3. Should group creators keep `m.room.name`? It is unencrypted on the server. Alternative: no names until Phase 3/4 decide.
4. Counsel questions in §7.

## Sources

Primary: Synapse 1.167.1 source (`handlers/message.py`, `room.py`, `room_member.py`, `devicemessage.py`, `module_api/callbacks/*`, `visibility.py`); experiments in the pinned image; worktree code; links in §7. Secondary entries are tagged in the table.

**Valid until:** Synapse findings until the image digest changes; legal facts 30 days.
