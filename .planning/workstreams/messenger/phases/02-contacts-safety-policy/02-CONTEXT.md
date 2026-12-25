# Phase 2: Contacts & Safety Policy - Context

**Gathered:** 2026-12-24
**Status:** Ready for planning (corrected after research)
**Source:** PRD Amendment A2 (§15.5, §18.6, DF-155, 156, 158, 159), ADR-0015, docs/DayFlow-Messenger-Plan.md, Phase 1 results

<domain>
## Phase Boundary

Server side only: relay storage, API and rules, plus the Synapse policy module. Two people can become contacts, and the server refuses everyone else, even with a modified client. Includes blocking, age bands, reports and abuse limits.

Not in this phase: any interface (Phase 4), encryption client (Phase 3), calls (Phase 6), guest links (Phase 7), deployment (Phase 8). The messenger flag stays off everywhere.
</domain>

<decisions>
## Implementation Decisions

### Carried forward
- **D-01:** Every Phase 1 decision still holds: worktree only, `dayflow-messenger-test` for containers, flag off means unchanged behaviour, fail closed, no Synapse admin user, no message content in the relay, D-20 commit gates.

### Contacts and invites
- **D-02:** Contact needs mutual acceptance. States: requested, accepted, declined, removed, blocked. No directory, and no lookup by email, phone or name. An API response never reveals whether an account exists.
- **D-03:** A private invite is a random token of at least 128 bits, shown once and stored only as a hash. Single use, 72-hour expiry, revocable. Redeeming it creates a request that the inviter must confirm; it does not connect people by itself. Link and QR code carry the same token.
- **D-04:** In-person code: short-lived (5 minutes), single use, attempt-limited. Required when exactly one of the two is under 18. The documentation says plainly that a code makes remote contact harder but cannot prove that two people are in the same place.

### Age
- **D-05:** An age band (13-15, 16-17, 18+) is required before messaging can be enabled; without one every policy check is refused. Under 13 is refused. Only the band is stored, never a birth date.
- **D-06:** Changing a band is limited and audited. A change re-evaluates existing contacts, and any pair that is no longer allowed stops working.
- **D-07:** Rules for each pair of bands live in one data table with a full matrix test, because counsel (H-5) may change them.
- **D-08:** Messaging for under-18 bands is built and tested but off unless a separate setting turns it on. That setting defaults to off and waits for counsel. Turning it off later stops messaging for those accounts.

### Enforcement
- **D-09:** The relay's policy endpoint starts answering for real; anything it does not recognise is refused. The module stays thin, and the shared contract file stays the single definition of the requests.
- **D-10:** Invitation, room creation, join and group size are enforced at the server. Direct rooms hold exactly two accepted contacts. Groups hold up to 50 people; each member is added by one of their own contacts and agrees before joining.
- **D-11:** Public rooms, rooms joinable by room ID, aliases, directory publishing, 3PID invites, guest access and unencrypted rooms are refused, including later state changes such as `m.room.join_rules`. Phase 1 found that `createRoom` with `visibility: public` succeeds.
- **D-12:** Refusals do not say why, so a client cannot learn that it was blocked or that an account is a minor.

### Blocking and removal
- **D-13:** Blocking takes effect at the server at once, ends shared direct rooms, and stops invitations and future calls. The blocked person is not told, and the API gives them nothing that differs from an ordinary removal.
- **D-14:** If ending a room cannot reach Synapse, it is retried like a Phase 1 revocation. Until then the policy must already refuse new messages.
- **D-15:** Research must settle what a block does in a group both people belong to. Starting position: both stay members, and the blocker's server-side ignore list hides the blocked person's messages.

### Reports
- **D-16:** A report holds exactly the messages the reporter selected, as submitted, plus their stated reason. The server adds nothing from Synapse. Encrypted at rest with the relay's existing envelope encryption, size-limited, with a stated retention period.
- **D-17:** Only an authorised admin can read a report, and every read is audited before the content is returned. Names in a report are the reporter's claim; the record says that it is unverified.

### Limits
- **D-18:** Limits on invites per day, pending requests, redemption attempts and new accounts. Values are settings with tested defaults.

### Added after research (these win over anything above)
- **D-19 (corrects D-02):** A block is a separate one-sided record that only the blocker can read. The shared contact row shows an ordinary removal. Before acceptance each side sees the other's display name only, never email or age band.
- **D-20 (corrects D-03, D-04):** An invite link never connects an adult with a minor; that pair needs the short-lived code plus the inviter's confirmation. Every refused redemption returns the same answer, never hints that a code is needed, and does not consume the invite.
- **D-21 (corrects D-05):** `POST /v1/messenger/session` is also refused without an allowed band. Turning the minors setting off ends those accounts' sessions. An under-13 answer is refused and not stored; retry handling waits for counsel.
- **D-22 (corrects D-06):** One self-service band change per 365 days. Moving from 18+ to a younger band takes effect at once, but turns messaging off until an admin reviews it, because an adult could otherwise pass as a minor to reach minors. Other changes go through an admin.
- **D-23 (corrects D-09, D-10):** `check_event_allowed` is the main enforcement point; the Phase 1 callbacks stay as second checks. Structural rules (event allowlist, state values, self-leave) are decided inside the module, relationship rules by the relay. Every non-local decision calls the relay; nothing is cached. The contract gains `send_event`, and `create_room` gains the room kind and invitees. Self-leave is always allowed without asking the relay.
- **D-24:** Every room carries an immutable kind, `direct` or `group`, in its create event. A room without one allows nothing but leaving. Sending in a direct room needs exactly two members who are accepted contacts with no block between them.
- **D-25 (closes a gap in D-10):** In a group, every adult and minor among the members must be accepted contacts of each other. Checked on invite, join and send.
- **D-26 (corrects D-11):** The module validates the whole `createRoom` request before a room exists, so refusals leave no partial room. Only `private_chat`, the default room version and `guest_access: forbidden` are accepted. The request must set guest access itself, because the preset would allow guests.
- **D-27 (narrows research finding "module rules"):** Matrix sends reactions and room names unencrypted, and the PRD does not tell people that the operator could read them. So `m.reaction`, `m.room.name`, `m.room.topic` and `m.room.message` are all refused in this phase. Phase 4 decides how to carry them encrypted.
- **D-28:** To-device messages reach only users who share a room with the sender, through a wrapper in the module. It uses a private Synapse interface, so a live canary test must fail if an upgrade breaks it, and the module refuses to start if the interface is missing.
- **D-29 (corrects D-13, D-14):** Block and removal use the same job: the relay signs in as the person who acted and leaves the direct room. No kick, no `forget`. The job is queued in the same transaction as the block, and the policy refuses at once without waiting for it. Free text in membership events (`reason`, `displayname`, `avatar_url`) is refused.
- **D-30 (corrects D-15):** Two adults stay in a shared group after a block, and the job merges the ignore list. It cannot hide the blocker's own group messages from the blocked person; the README and the Phase 4 block flow must say so. If either is a minor, their shared group stops accepting messages from the person who was blocked, and the two cannot be added to a group together.
- **D-31 (corrects D-16):** Text only: no files, keys or media links. This is the single exception to "no message content in the relay" and is written into PRD §15.5 and DF-161. Retention is 180 days after closure (PRD §13.8), with a legal hold that stops the purge.
- **D-32 (corrects D-17):** The app's database role cannot read reports directly. One database function records the access and returns the ciphertext in the same transaction. Only `superuser` exists as an admin role today; a dedicated safety role belongs to H-6.
- **D-33 (defines D-18):** Defaults: 10 invites a day (3 for accounts younger than 7 days), 20 pending requests, 5 wrong codes an hour, 10 reports a day. Kept in Postgres per account.
- **D-34:** Synapse's own report endpoints are refused at the proxy, so reports take one path.
- **D-35:** Live tests run the real relay as a container on the test network, not only the stub. Synapse stays a single process, because the group size limit depends on it; record that for Phase 8.
- **D-36:** An event already being processed when a block lands may still be delivered. Document it; do not claim otherwise.

### Added after planning (these win over anything above)
- **D-37 (corrects D-29):** Synapse writes a `displayname` into member events itself. It is accepted only when it equals the user's random Matrix localpart; any other value is refused, as are `reason` and `avatar_url`.
- **D-38 (corrects D-25, D-30):** On send, only the sender's own adult-minor pairs are checked; on invite and join, all of the newcomer's pairs. Otherwise one block could silence a whole group. A minor who blocks an adult can still write; that adult cannot.
- **D-39 (limits D-32):** The access record is reliable for reads through the admin interface. Someone holding the app role's database password could read a report and roll the record back. Documented as a limit; stronger separation is considered in Phase 8.
- **D-40:** With the messenger flag off, the report purge does not run. Phase 8's runbook must cover it.

### Added after the plan check (these win over anything above)
- **D-41 (completes D-29, D-37):** One content allowlist covers every membership event, including self-leave and kick: `membership`, plus `displayname` only when it equals the random localpart of the user the event is about. Any other key is refused. Redactions allow only the key Synapse needs to name the redacted event. Self-leave stays local and `/leave` with `{}` keeps working.
- **D-42 (replaces the rule in D-28):** After the shared-room check, the to-device guard asks the relay, through a new contract action holding the sender and the targets. From a blocked person to the blocker: dropped. Where either is a minor and the pair is blocked or not an accepted adult-minor contact: dropped both ways. A dropped message still answers 200, like one that was delivered. If the relay cannot answer, nothing is delivered and the request fails with a retryable 503, so that a client does not lose encryption keys silently.
- **D-43 (corrects D-19):** The name shown before acceptance is one the person typed for messaging. It is required when messaging is turned on, stored in the messaging profile, length-limited, and refused if it contains `@`. The account's display name is never used, because it can be derived from the email address.
- **D-44 (completes D-21):** If an account that already has a band answers under 13, messaging turns off at once pending admin review. Only the review state is stored, not the answer. Without an existing band nothing is stored.
- **D-45:** Accepted limit: in a shared group with a minor, a blocked person may work out that they were blocked, because their sends fail in a way a removal would not. Safety outweighs secrecy here. Listed under known limits and in STATE.md for a person to confirm.
- **D-46:** Person-facing database functions take the caller only from the session setting. The purge function refuses a retention below 180 days.
- **D-47:** Live tests use the Postgres stores throughout. Every refused `createRoom` variant has a live test, not only a unit test.

### Added during execution
- **D-48:** `PolicyFacts` names deleted accounts explicitly (`deleted: readonly string[]`). A group member who is neither in `people` nor in `deleted` causes a refusal, so a faulty or partial lookup can never loosen a rule. The database function answers for every localpart it was asked about.

- **D-49 (02-03):** `openDevice` does not check the band. Read the profile again after the Matrix login and end the new session if messaging is no longer allowed.
- **D-50 (02-05):** A name the relay never issued also comes back as `deleted`. The policy route refuses malformed names and names from other servers before it asks for facts, and logs well-formed names it never issued.
- **D-51 (02-06):** If a room job says both blocked and unignore, the block wins.
- **D-52:** Anything that ends or refreshes DayFlow sessions takes the account lock first (`lockAccountSessions`), then devices, then refresh sessions.

- **D-53 (02-05):** Synapse hides open invitations from people someone ignores, so the cleanup job may miss them. The policy must refuse such a join by itself after a block or removal. The room cleanup tests of 02-04 must run against the real policy, not the stub.

### Added after the code review (plan 02-11; these win over anything above)
- **D-54 (corrects D-22):** A band set by an admin is locked for the person, without an end date. Their own change is refused like any other refusal (D-12). Only an admin changes it again. An answer under 13 (D-44) still turns messaging off, and leaves the lock.
- **D-55 (corrects D-22; confirmed by the product owner on 2026-12-24):** A person's own change from a minor band to 18+ turns messaging off until an admin has reviewed it, as the change from 18+ to a younger band does. Otherwise someone refused as a minor could answer 18+ at once. The answer to the client is the same as for the other review.
- **D-56 (completes D-30, D-38):** A room that holds only two people follows the rules of a direct room, whatever its kind: they must be contacts. Cleanup leaves it as it leaves a direct room. Deleted accounts do not count as people. A person alone in a room may write; every later invitation is checked anyway. A group of three or more adults stays as D-30 says, after a removal too, and the README says so. Settled during execution, on the stricter side: once two people have joined, open invitations to others do not make it a larger group. Otherwise one invitation that nobody accepts would keep the line open.
- **D-57 (corrects D-31, whose text-only rule had been built as a refusal):** A report is never refused because of what the reported message says. Text with a link to a file is taken as text. A text over the limit is taken shortened, with `isShortened: true` set by the client and shown to the admin. The admin view returns text only and resolves nothing. If the whole report is too large, the answer has a code of its own. The body limit fits the schema.
- **D-58:** No contact, invite or block route appears in the request log or in `http_request_logs`.
- **D-59:** The room worker takes at most one job per person at a time and takes the next as soon as one ends. The delay for a job that keeps failing grows to one hour at most. A person's new block is never delayed by the backoff of their older jobs. Settled during execution: while Synapse itself does not answer, the delay stays at 30 seconds at most, so that a block still takes effect within 60 seconds of its return (D-14).

### Added after the goal verification (plan 02-12; these win over anything above)
- **D-60 (completes D-56):** If exactly two living people have joined a group and their contact has ended, by a removal, a block or a rule on age bands, nobody can be invited to it or join it, also not with an older invitation. Whoever is only invited does not count, or an open offer could freeze a group. A pause, such as a suspension or a review, does not count as an end. The refusal is the same 403 as every other.
- **D-61 (completes D-28, D-42):** Device messages to other people pass only in the types and the exact form that matrix-js-sdk 45.4.0 sends to them. Everything else is dropped without an error and before the relay is asked. Messages to one's own devices stay as they are. Comparing emoji between two people is included, because Phase 3 plan 03-19 needs it.
- **D-62 (product owner, 2026-12-24; replaces D-30, D-45 and the parts of D-38 and D-56 that keep two people apart inside one group):** Whoever blocks someone leaves every room they share, direct or group, whatever the ages, and declines open invitations from them and to rooms that hold them. In a group of three or more, the blocked person is refused nothing because of the block, also not before the relay has done this. The blocker can no longer write there. Every invitation and join that would bring the two together again is refused, whoever invites. An unblock brings nobody back. A removal changes nothing in groups of three or more adults, or of minors. An adult and a minor must be contacts to share a group, so whichever of them ends the contact leaves, and the other is refused nothing until then. Rooms of two stay as in D-56 and D-60. Settled during execution:
  - Two people *share* a room if both have joined it. If the blocked person is only invited to a larger group, the blocker stays, and the join is refused.
  - Who is leaving whom comes from the queue of room jobs. An adult and a minor without a contact for any other reason, such as a change of age band, both cannot write until one has left (D-38). "The contact was removed" would not do as a sign: two adults may have parted long before one of them turned out to be a minor.
  - Each job runs a second time 10 seconds after it succeeded, to find an invitation or join that was already on its way when the block landed.
  - The policy module lists the shared rooms. A sync shows neither who is in a room that one is only invited to, nor invitations from ignored people (this ends the gap of D-53).
  - The ignore list stays. It is written at the same time as the rooms are left, and hides new messages if a room cannot be left.
  - When the creator of a group leaves, the group goes on, and nobody can remove others. No right is handed over: that would show the block, and give one person power over the others. It is the same after an ordinary leave.

### Claude's Discretion
- Table layout, endpoint paths and module structure, following existing patterns
</decisions>

<specifics>
## Open for a person
- H-5: counsel confirms bands, pair rules and launch countries. Nothing under 18 goes live before that.
- H-6: a named owner for the report queue. No owner, no launch.
- H-7: confirm 180 days after closure, and the length of a legal hold.
- Before launch, counsel settles who registers to report child sexual abuse material and when a report counts as knowledge (research section 7).
</specifics>

<deferred>
## Deferred Ideas
- Interface for contacts, blocking and reporting: Phase 4
- Guest link rules: Phase 7
</deferred>
