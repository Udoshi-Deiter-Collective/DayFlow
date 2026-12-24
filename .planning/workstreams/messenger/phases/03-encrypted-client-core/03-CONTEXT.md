# Phase 3: Encrypted Client Core - Context

**Gathered:** 2026-12-24
**Status:** Ready for planning
**Source:** PRD Amendment A2 (DF-150, 160 to 163), ADR-0015, docs/DayFlow-Messenger-Plan.md, 03-RESEARCH.md, results of Phases 1 and 2

<domain>
## Phase Boundary

A browser can send, read and restore encrypted messages, and no server ever sees plaintext. Contains `packages/messenger`, the server changes it needs, and only these screens: turning messaging on, saving and confirming the recovery key, restoring on a new device, starting again after losing everything, device trust and emoji comparison, and errors.

Not in this phase: chat screens, contact, block and report screens, files, reactions (Phase 4); board signals and push (Phase 5); calls (Phase 6); deployment (Phase 8). The messenger flag stays off everywhere.
</domain>

<decisions>
## Implementation Decisions

### Carried forward
- **D-01:** The decisions of Phases 1 and 2 hold: this worktree only, Compose project `dayflow-messenger-test`, flag off means unchanged behaviour, fail closed, no Synapse admin user, no message content in the relay except reports, the commit gates, no push and no deploy.

### Server fixes first
- **D-02:** Finding S1 comes first: the module returns an empty entry for every requested person whose keys are hidden, and gives the same answer for a name that does not exist. A live test counts `/keys/query` with an open invitation and after someone has left.
- **D-03:** Resetting an identity needs a permission from the relay: bound to the account, single use, 10 minutes, asked through a new action in the shared contract. If the relay cannot answer, the reset is refused. An ordinary first setup needs none.

### The package
- **D-04:** `packages/messenger` is the only importer of `matrix-js-sdk`, pinned exactly to 45.4.0; a boundary rule enforces it. Its interface contains no SDK types. It holds no cryptography of its own except wrapping the store key.
- **D-05:** Nothing of it is in the initial bundle. Budgets cover the lazy JavaScript and the wasm. CI refuses AGPL packages in the web build.
- **D-06:** Tokens live in memory only. Our own token keeper renews them. A 503 or a network failure never deletes local data. Only an ended session or a sign-out does. On a device mismatch the old store is kept, whatever the reason, until its keys that were never backed up have been rescued, or the person has been told that some could not be (03-UI-SPEC section 9, row 13).
- **D-07:** One tab owns the client, by a Web Lock of its own. Without Web Locks the messenger is unavailable; there is no degraded mode.
- **D-08:** The local crypto store is encrypted with a wrapped key, following `keyStore.ts`. Sync data stays in memory. The documentation says plainly what this does not protect against.
- **D-09:** SDK loggers are silent. No user, device or room IDs and no message text in the console or in telemetry.

### Recovery key
- **D-10:** Messaging activates only after the person has confirmed the recovery key, by entering its last two groups. Nothing reaches the server before that. Setup never overwrites keys that already exist on the server.
- **D-11:** With another working device, a new recovery key is created there and nothing is lost. That is always offered first.
- **D-12 (provisional, O1):** Someone who lost every device and the key may start again. The screen says first that all earlier messages are lost for good. Contacts see that the identity changed, and the app asks before the next message to someone who had been verified.
- **D-13 (provisional, O2):** Before a reset the person proves again who they are, with the strongest factor the account has. An existing session is not enough. They are told by email and on their other devices. Every reset is audited. If the account has no way to prove it afresh, the reset is refused.
- **D-14:** An interrupted first setup must be recoverable, through the same reset. A test drops the answer to the key upload.

### Honest behaviour
- **D-15 (provisional, O3):** Messages sent while a person has no signed-in device cannot be read by them later. Accepted for development. The interface says so. Whether to solve it is decided before launch.
- **D-16 (provisional, O5):** Signing out deletes the local keys, always. If the backup is incomplete, the person is warned first. When a sign-in expires, the local keys are deleted too, and the person enters the recovery key at the next sign-in. The planner measures how often this happens with the present sign-in lifetime and records it; no key that opens the backup is kept on the device after sign-out.
- **D-17:** `history_visibility` is `joined`. Sending is blocked until another member has joined, and the client then asks for that member's keys again.
- **D-18:** A refusal and an outage look the same to the client. The text fits both and never says or suggests that someone blocked the person.
- **D-19:** An event that arrives unencrypted is flagged and never shown as a normal message.

- **D-26:** Sign-out order: the question, a local mark, DayFlow sign-out, and only then deletion. If sign-out fails, or the app cannot tell whether the person is signed in, nothing is deleted. `DELETE /v1/messenger/session` is not called before a sign-out, because a failed sign-out would then look like a replaced device.
- **D-27:** Every sign-out and "Delete account" ask first while messages are on in this browser, also when the backup is complete.
- **D-28:** A new recovery key counts as saved only after it has opened all four stored secrets. "I lost my key" keeps the backup; "someone may have seen my key" makes a new one.
- **D-29:** When starting again, the new recovery key is confirmed before the identity check, so that the 10-minute permission puts nobody under pressure. This order is untested and needs an early live test, with an interruption between every two steps.
- **D-30:** An interrupted first setup is finished without a reset if this device still holds the matching identity keys. Only without them does it need D-03.

- **D-31:** The relay writes the audit entry and sends the email when the reset permission is used, always, also if Synapse then refuses. If the refusal is certain, the email says that someone passed the identity check and tried to start again, and that nothing was changed. The mark for other devices is set unless the refusal is certain.
- **D-32:** Finishing an interrupted setup signs this device with its owner's key. A path counts as done only if the new key opens all four secrets and the device is signed.

### Trust
- **D-20:** Message keys go only to devices that their owner has confirmed (`OnlySignedDevicesIsolationMode`), with a test of its own. An unconfirmed device is visible to the other person.
- **D-21:** Emoji comparison between devices. No QR code in this phase.

### Proof
- **D-22:** Two real browsers exchange one message through the test proxy before any screen is built. The research ran in Node only.
- **D-23:** The canary search covers both databases, Redis, media storage, and the logs of relay, Synapse, proxy and browser. Every search has a positive control in the same place.
- **D-24:** Paths that our proxy refuses and the SDK asks for (`rtc/transports`, `dehydrated_device`) are answered inside our fetch function. The proxy list is not widened.
- **D-25 (provisional, O4):** About 2.2 MB compressed at the first opening is accepted, with visible progress. It loads only when the messenger is opened.

### Claude's Discretion
Package structure, endpoint paths, table layout, names, and test structure, following existing patterns.
</decisions>

<owner_decisions>
Provisional decisions are built as written, because each can be changed before launch. They need the product owner's confirmation: D-12, D-13, D-15, D-16, D-25.
</owner_decisions>

<deferred>
- A send queue that survives a reload, encrypted reactions, room names and attachments: Phase 4
- Dehydrated devices (messages while signed out): decide before launch
- Manual Safari storage test on real devices: Phase 8 launch checklist
- A Content-Security-Policy for DayFlow, with `wasm-unsafe-eval`: Phase 8
</deferred>
