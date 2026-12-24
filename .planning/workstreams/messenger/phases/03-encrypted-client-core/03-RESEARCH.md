# Phase 3: Encrypted Client Core - Research

**Researched:** 2026-12-24
**Domain:** Matrix end-to-end encryption in the browser (`matrix-js-sdk` 45.4.0, Rust crypto as wasm) against our closed Synapse 1.167.1
**Confidence:** HIGH for the SDK, Synapse and rule mismatches (source plus a live lab). MEDIUM for browser storage and Safari. No part of this was run in a real browser.

**How claims are marked**
- `[VERIFIED: lab]`: observed in an experiment for this research (setup under Sources). The lab ran the SDK in Node, not in a browser.
- `[VERIFIED: source]`: read in the source of the stated version. Not executed.
- `[VERIFIED: repo]`: read in this repository at `HEAD` (`66faf10`).
- `[VERIFIED: npm registry]`: confirmed with npm.
- `[CITED: ...]`: read in documentation only.
- `[ASSUMED]`: not checked. Listed in the Assumptions Log.

SDK claims refer to `matrix-js-sdk` 45.4.0 with `@matrix-org/matrix-sdk-crypto-wasm` 19.3.1. Server claims refer to Synapse 1.167.1.

<user_constraints>
## User Constraints (from CONTEXT.md)

**There is no `03-CONTEXT.md`.** No Phase 3 discussion has been recorded. The decisions below come from Phases 1 and 2 and still bind. Their wording is shortened; the IDs refer to `01-CONTEXT.md` and `02-CONTEXT.md`, which win if they differ.

### Locked Decisions (carried forward)

Working rules
- **P1 D-01, D-02, D-03:** Work only in `/home/smudoshi/Github/UDC/DayFlow-messenger` on `feature/messenger`. Never touch production, running containers or their ports. Tests use the Compose project `dayflow-messenger-test`. No push, no deploy.
- **P1 D-19, D-20:** Test first. The real-Synapse suite stays opt-in. With the flag off, nothing changes. Gates before each commit: `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`, `pnpm test:relay`.

Sessions
- **P1 D-09, D-10:** The browser never sees the JWT. Matrix user and device IDs are random. Display names are not sent to Synapse.
- **P1 D-13:** No token, JWT, account mapping or invite data in logs.
- **P1 D-21:** No Synapse admin user or admin token, ever.
- **P1 D-23:** `POST /v1/messenger/session` without a body creates a new Matrix device. With `resumeDeviceId` it signs in again as the same device.
- **P1 D-28, D-29:** A Matrix session needs a live DayFlow sign-in family, and ends when that sign-in expires.

Rules on the server
- **P2 D-11, D-26:** The module checks the whole `createRoom` request. Only `private_chat`, the default room version and `guest_access: forbidden` are accepted.
- **P2 D-12:** Refusals do not say why.
- **P2 D-23:** Every decision that is not local calls the relay. Nothing is cached. If the relay cannot answer, the request is refused.
- **P2 D-24:** Every room has an immutable kind, `direct` or `group`.
- **P2 D-27:** `m.reaction`, `m.room.name`, `m.room.topic` and `m.room.message` are refused. Phase 4 decides how to carry them encrypted.
- **P2 D-28, D-42:** To-device messages reach only people who share a room and whom the relay allows. A dropped message still answers 200.
- **P2 D-41:** Membership events and redactions may carry only a short list of keys.

Architecture
- **ADR-0015:** `matrix-js-sdk` with Rust crypto, in a lazily loaded chunk. Keys are backed up under a recovery key that only the person holds. CI refuses AGPL packages in the web bundle.
- **`docs/DayFlow-Messenger-Plan.md`, Phase 3:** `packages/messenger` offers a typed interface, so the interface code never imports the SDK. One tab owns the client. The recovery key is confirmed before messaging activates.

### Claude's Discretion
- Internal structure of `packages/messenger`, naming, and the shape of its interface.
- P2 "Claude's Discretion": table layout, endpoint paths and module structure, following existing patterns.

### Deferred Ideas (OUT OF SCOPE)
- Chat screens, contacts, blocking and reporting interface: Phase 4.
- Board signals and notifications: Phase 5. Calls: Phase 6. Guest links: Phase 7. Deployment: Phase 8.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| MSG-150 | Messenger is optional; DayFlow is fully functional with it off. No messenger code in the initial bundle | Bundle measurement, Pattern 1, budget and composition checks |
| MSG-160 | Every room is encrypted; unencrypted events are refused | Server refusal confirmed in the lab. The client must also flag any clear event it receives (Pattern 6) |
| MSG-161 | The relay never receives message text, files, media or keys. Canary test across relay, homeserver database and logs | Canary scan method with a positive control; to repeat on the full stack |
| MSG-162 | Encrypted key backup with a recovery key, saved before messaging activates; loss explained honestly; no reset backdoor | Setup order (Pattern 3), restore (Pattern 4), reset design (Pattern 5) |
| MSG-163 | Unverified devices are visible to the other person | Device trust confirmed in the lab before and after restore (Pattern 6) |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- The PRD governs. `DESIGN.md` governs every visual surface (ADR-0013). Tokens are edited in `packages/tokens/src`, then `pnpm typecheck` and `pnpm tokens:emit`.
- TypeScript strict. No `any`; use `unknown` and narrow. Named exports only.
- Immutable data. Files of 200-400 lines, 800 at most. Functions under 50 lines.
- Zod at every boundary, including relay answers and `BroadcastChannel` messages.
- Tests first, at least 80% coverage. Unit, integration and end-to-end tests.
- Run `vite build` as well as `tsc`. axe reports zero serious or critical findings. Performance budgets fail the build.
- `packages/core` stays pure TypeScript with no runtime dependencies. The engine never reads the clock.
- Signals never leave the device. No secrets in code or in output.
- Conventional commits. Repository edits go through a GSD workflow.
- Node >= 22.12. The repository pins pnpm 10.28.2; this host has 10.34.10.

## Summary

The SDK does what the phase needs. In a lab with our real Synapse settings and policy module, two clients exchanged encrypted messages, verified each other by emoji, and a new device restored the full history from its recovery key. No test message appeared in Synapse's database or log. **[HIGH, VERIFIED: lab]**

Five things do not fit yet, and each needs a plan task:

1. **Our key-query rule makes the SDK loop without end.** The module leaves out people whose keys are hidden. The SDK then asks again at once, and never stops. In the lab one client sent about 900 requests per second. It happens whenever an invitation is open under today's default history setting, and again when a client reopens after someone left. The fix is a small change in `lookups.py`: answer with an empty entry, as Synapse itself does.
2. **The SDK does not refresh our tokens.** On expiry it logs the person out. We need our own token keeper.
3. **Key reset is impossible today.** Synapse asks for a confirmation that our closed login cannot give. This also affects people who lost nothing: if the connection drops at the wrong moment during first setup, the account is stuck for good.
4. **Verification inside a chat room is refused,** because the SDK sends it unencrypted. Verification between devices works and gives the same result.
5. **Messages sent before the other person has joined can never be read by them.** The client must not offer sending until someone has joined.

**Primary recommendation:** Build `packages/messenger` as the only importer of `matrix-js-sdk` 45.4.0, pinned exactly. Fix the key-query answer in the module first. Build the reset permission in this phase rather than later, because first setup can also need it.

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `matrix-js-sdk` | 45.4.0 (published 2026-12-17, Apache-2.0) | Matrix client | Chosen in ADR-0015. **45.4.0 is the minimum:** it is a security release for four critical advisories in the crypto module `[VERIFIED: npm registry]` `[VERIFIED: source, changelog]` |
| `@matrix-org/matrix-sdk-crypto-wasm` | 19.3.1 (Apache-2.0) | Rust crypto | Pulled in by the SDK. Do not add it separately |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `fake-indexeddb` | 6.2.9 (Apache-2.0, dev only) | IndexedDB in unit tests | Worked with the Rust store in Node `[VERIFIED: lab]` |
| `@playwright/test` | 1.66.0 (already present) | Two real browsers | End-to-end tests |
| `zod` | as in the repository | Boundary checks | Relay answers, tab messages |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Main entry `matrix-js-sdk` | Deep imports from `matrix-js-sdk/lib/...` | Saves 35 KB gzip (346 to 311), about 2% of the total. Paths can change in any release. **Use the main entry** |
| SDK token refresh | Own token keeper | The SDK refreshes only with an OAuth 2 configuration, which we do not have |
| SDK `IndexedDBStore` for sync data | `MemoryStore` | See Pattern 2. **Use the memory store in this phase** |

**Installation** (in `packages/messenger`; keep the exact version, no caret):
```bash
pnpm --filter @dayflow/messenger add --save-exact matrix-js-sdk@45.4.0
```

### Measured size

A minimal Vite 8.4.6 build with one dynamic import. The repository uses Vite 8.4.3. `[VERIFIED: lab]`

| File | Raw bytes | gzip | brotli |
|------|-----------|------|--------|
| SDK chunk | 1,048,970 | 299,030 | 235,331 |
| Rust glue chunk (loaded by the SDK on demand) | 242,275 | 47,183 | 39,343 |
| Crypto wasm | 4,926,729 | 1,809,089 | 1,322,665 |
| **Total loaded on opening the messenger** | **6,217,974** | **2,155,302** | **1,597,339** |
| Entry chunk of the test build | 2,660 | 1,313 | 1,155 |

- Nothing from the SDK reached the entry chunk. Our own code comes on top.
- For comparison, DayFlow's main budget is 184,320 bytes gzip `[VERIFIED: repo]`.
- The build contains no address that `check-bundle-composition.mjs` refuses. The text `eval(` appears only as a method name in `re2js`, not as JavaScript `eval`.
- The SDK and its 16 runtime packages carry MIT or Apache-2.0 licences. None is AGPL.

## Rule Mismatches: what the SDK sends against what we allow

Checked by running each action against the shipped module and the path rules from `matrix.dayflow.my.conf.example`. The path rules were applied by a script that reads that file, not by Apache. `[VERIFIED: lab]` unless noted.

### Must change on the server

| # | What happens | Fix |
|---|--------------|-----|
| **S1** | **Endless `/keys/query`.** `guard_keys` drops hidden people from the answer. The SDK treats a missing person as "not answered" and asks again immediately. Lab: 4,725 requests in 5 seconds with an open invitation. Also with history set to `joined`: 1,481 in 2 seconds, when a client reopened after the other person had left | In `lookups.py`, return `{}` for every requested person who is hidden. Synapse does the same for a local user it does not know (`query_local_devices`), so it reveals nothing. With this change: 1 to 2 requests in each case, and messages after joining still worked. Update the module tests that expect a missing entry. **Blocking** |
| **S2** | **Replacing cross-signing keys always fails.** Synapse answers 401 with an empty list of ways to confirm | Reset permission, Pattern 5 |

### Must be avoided by the client

| # | SDK action | Request | Result | Do this |
|---|-----------|---------|--------|---------|
| C1 | `requestVerificationDM` | `PUT rooms/{id}/send/m.room.message` | 403 module | Use `requestDeviceVerification(userId, deviceId)`. Emoji comparison worked and marked the *person* as verified on both sides |
| C2 | Sending a reaction | `send/m.reaction` | 403 module | Phase 4. See "What Phase 4 needs" |
| C3 | Redaction with a reason | `redact/...` with `reason` | 403 module | Never pass a reason |
| C4 | `setDisplayName`, avatar | `profile/{id}/displayname` | 403 module | Never call. Names come from the relay |
| C5 | `createRoom` with extra fields | `name`, `topic`, `room_version` and others | 403 module `[VERIFIED: source]` | Use the exact body under Code Examples |
| C6 | Inviting someone who has already joined | `rooms/{id}/invite` | 403 module | Check membership first |
| C7 | Plain `m.room.message` | `send/m.room.message` | 403 module | Intended. The wrapper offers no such call |

### Paths refused by the proxy

| # | Path | When | Do this |
|---|------|------|---------|
| P1 | `GET /_matrix/client/v1/rtc/transports` | Every `startClient()` | Harmless. Phase 6 needs it |
| P2 | `GET /_matrix/client/v3/voip/turnServer` | `startClient()` | Set `disableVoip: true`; then it is not sent |
| P3 | `DELETE /_matrix/client/unstable/org.matrix.msc3814.v1/dehydrated_device` | `resetEncryption()`, `disableKeyStorage()` `[second: VERIFIED: source]` | The SDK accepts only the codes `M_UNRECOGNIZED` or `M_NOT_FOUND`. With our HTML 403 it leaves an unhandled rejection, which ended the Node process. The reset itself is not affected |

**Answer P1 and P3 inside our own `fetchFn`** with status 404 and `{"errcode":"M_UNRECOGNIZED"}`. No request leaves the browser. This worked in the lab for P3. The path list stays as it is.

**In a browser, a refused path looks like a network failure.** The page and Matrix are on different origins. Synapse adds the cross-origin headers itself, and our Apache rules add none, so a refusal by Apache has none `[VERIFIED: source, repo]`. The browser then reports a failed fetch, not a 403. Real browser tests must run through the test proxy on port 28081, or they will not see this.

### Works without change

| Action | Requests seen |
|--------|---------------|
| Start | `versions`, `pushrules/`, `user/{id}/filter`, `capabilities`, `sync`, `keys/upload`, `keys/query`, `room_keys/version` |
| Setup | `keys/device_signing/upload`, `keys/signatures/upload`, `account_data/m.cross_signing.*`, `m.megolm_backup.v1`, `m.secret_storage.*`, `POST room_keys/version` |
| Rooms | `createRoom`, `join/{id}`, `rooms/{id}/messages`, `rooms/{id}/event/{id}`, `v1/rooms/{id}/relations/{id}` |
| Sending | `send/m.room.encrypted`, `sendToDevice/m.room.encrypted`, `keys/claim`, redaction of an own message |
| Verification | `sendToDevice/m.key.verification.*`: request, ready, start, accept, key, mac, done |
| Backup | `PUT` and `GET room_keys/keys`, `DELETE room_keys/version/{n}` |
| Other | Replies, edits, receipts, read markers, typing, upload, authenticated media, `devices`, `logout` |

`/pushers` is refused by the path list `[VERIFIED: repo]`. The SDK sends it only when asked. This matters in Phase 5.

### When the relay cannot answer

| Situation | What the SDK shows | Consequence |
|-----------|--------------------|-------------|
| Message key already shared | 403 `M_FORBIDDEN` at once, not retried | **Looks exactly like a refusal by the rules.** Show "Not sent" with a retry button. Never say that the person refused or blocked |
| A new key must be shared first | 503 on `sendToDevice`; still pending after 20 seconds | The SDK repeats it. Show "Sending" and allow cancelling |
| Key message dropped because of a block | The sender sees success. The receiver cannot decrypt (`MEGOLM_UNKNOWN_INBOUND_SESSION_ID`) | Intended by D-42. The receiver's text must not guess at the reason |

## Architecture Patterns

### Recommended Project Structure
```
packages/messenger/src/
├── index.ts             # Types and createMessenger(); no static SDK import
├── contract.ts          # MessengerService, states, errors (no SDK types)
├── session/
│   ├── relay-session.ts # Relay calls, Zod
│   ├── token-keeper.ts  # Renewal, one at a time
│   └── matrix-fetch.ts  # fetchFn: token, local answers, one retry
├── crypto/
│   ├── store-key.ts     # Wrapped key for the Rust store
│   ├── setup.ts         # First setup
│   ├── restore.ts       # New device
│   ├── reset.ts         # Lost recovery key
│   └── trust.ts         # Device and person trust as plain data
├── rooms/               # create, join, send, read
├── owner/               # One owning tab
└── wipe.ts              # Remove everything local
apps/web/src/workspace/messenger/   # Setup, recovery key, verification
deploy/synapse/dayflow_policy/      # S1 fix, reset permission
```

Add a rule to `tools/boundary-rules.cjs`: only `packages/messenger` may import `matrix-js-sdk`.

### Pattern 1: Load nothing until the person opens the messenger
`apps/web` imports only types and one `import()`. The SDK loads its crypto part by itself. `preloadRustCrypto()` can start the wasm download while the setup screen is shown `[VERIFIED: source]`.

### Pattern 2: Session and tokens
**Keep on the device:** homeserver address, user ID, device ID and the wrapped store key. **Never store tokens.**

1. **On load:** call the relay with `resumeDeviceId`. The device's keys survived a repeated sign-in in the lab.
2. **Renewal:** at about two thirds of the 15 minutes, call Synapse's `/v3/refresh`. If that fails, use `resumeDeviceId`. Allow only one renewal at a time. The old token kept working after a refresh in the lab, so requests in flight survive.
3. **Apply the token twice:** `client.setAccessToken()` and in `fetchFn`. `uploadContent` uses `XMLHttpRequest` and skips `fetchFn` `[VERIFIED: source]`.
4. **On 401 `M_UNKNOWN_TOKEN`:** renew once and repeat inside `fetchFn`. Otherwise the SDK emits `Session.logged_out`, as seen in the lab.
5. **If renewal fails:**

| Relay answer | Meaning | Local data |
|--------------|---------|------------|
| 401 `MESSENGER_SESSION_ENDED` | Sign-in ended | Wipe |
| 409 `MESSENGER_DEVICE_MISMATCH` | This device was replaced | Wipe, then new device and restore |
| 409 `MESSENGER_SESSION_REPLACED` | Another request won | Try once more, then treat as a mismatch |
| 403 | Not allowed now | Stop; keep the data |
| 503, no network | Temporary | Keep the data; retry later |

**Never wipe on a 503 or a network failure.**

**A new device ID needs a new store.** Opening a store with another device ID fails: "the account in the store doesn't match" `[VERIFIED: lab]`. Put the device ID in `cryptoDatabasePrefix`, and never use the email address.

**Sync data:** use the memory store. The SDK's IndexedDB store has no encryption option and would keep room lists, members and message metadata readable on disk `[VERIFIED: source]`. The cost is a full first sync on each load, limited by `initialSyncLimit`. Phase 4 can revisit this.

**Wipe order:** stop the client; delete both crypto databases (`clearStores` with the same prefix); delete the wrapped key and the stored IDs; tell the other tabs. Deleting hangs while another tab has the database open, so the owning tab does it. Connect this to `signOut()` in `authStore.tsx` and to its cross-tab signal. Call `DELETE /v1/messenger/session` before the DayFlow sign-out, while the sign-in is still valid.

### Pattern 3: First setup
The order matters. A recovery key must exist, and the person must have confirmed it, before anything reaches the server.

1. Check `userHasCrossSigningKeys(undefined, true)`. If the server already has keys, go to Pattern 4 or 5. **Never call `bootstrapCrossSigning` here:** without a readable secret storage it silently tries to create new keys `[VERIFIED: source]`.
2. `createRecoveryKeyFromPassphrase()` without a passphrase. It gives 32 random bytes, shown as 59 characters including spaces.
3. Show the key once, with copy and download. The person confirms by entering it, or a part of it, again.
4. Only now `bootstrapCrossSigning({})`, then `bootstrapSecretStorage({ createSecretStorageKey, setupNewKeyBackup: true })`.
5. Messaging becomes active when `isCrossSigningReady()`, `isSecretStorageReady()` and an active backup version all hold.

Secret storage on the server then proves that the key was confirmed. No extra marker is needed.

**The gap between steps.** The SDK uploads the public keys first and saves the private keys afterwards `[VERIFIED: source, CrossSigningIdentity.resetCrossSigning]`. If the page closes or the answer is lost in between, the server has a key that nobody holds. The next attempt creates another key and gets the 401 with no way to confirm. **Such an account cannot use the messenger until it is reset.** This follows from the source plus the lab result for replaced keys; the interruption itself was not simulated. A test should do that.

### Pattern 4: Restore on a new device
Confirmed in the lab, in this order:
1. New Matrix device from the relay, then `initRustCrypto`, then start.
2. The person enters the recovery key. A wrong key failed with "bad MAC" and changed nothing.
3. `bootstrapCrossSigning({})` imports the keys and signs the new device.
4. `loadSessionBackupPrivateKeyFromSecretStorage()`, then `restoreKeyBackup({ progressCallback })`.

All earlier messages became readable, and the other person saw the device change from unsigned to signed.

Offer verification from another signed-in device as a second way (`requestOwnUserVerification`). This path was read, not run.

### Pattern 5: Lost recovery key
**Case A: another device still works.** Create a new recovery key there with `bootstrapSecretStorage({ setupNewSecretStorage: true, ... })`. Nothing is lost `[VERIFIED: source]`. Always offer this first.

**Case B: no device and no key.** The history is gone. Say so before the person continues. They can start again only with a reset.

**Reset design (recommended):**
1. The person signs in to DayFlow again with their strong factor. The relay has no such recent-sign-in check today `[VERIFIED: repo, by search]`; it must be built.
2. The relay stores a permission for this account: one use, about 10 minutes.
3. The module wraps `check_cross_signing_setup` on the handler it already wraps, and asks the relay through a new contract action. If the relay says yes, Synapse treats the upload as a first upload. If the relay cannot answer, it refuses.
4. The client calls `resetEncryption()`, then sets up a new recovery key as in Pattern 3.
5. The relay informs the person by email and on their other devices.
6. Contacts see that the identity has changed.

**Lab result:** without permission, 401, and the backup and secret storage stayed intact. With permission, the reset worked and a new backup was created. The other person then saw `needsUserApproval = true`. The lab simulated the relay's answer; steps 1, 2 and 5 were not built.

**This is not a backdoor.** It never gives access to old messages, because the server has no keys. It does let someone who has taken over a DayFlow account appear as that person. That is why the strong sign-in, the notice and the visible change are all needed.

**A consequence to handle:** after the reset, the other person could still send without any prompt from the SDK. Our interface must stop and ask before the next message to someone who was verified and changed.

| Rejected | Why |
|----------|-----|
| Custom login type in Synapse | Adds a public login flow; our tests demand exactly the present ones |
| New Matrix identity for the person | Breaks rooms and contacts |
| Matrix Authentication Service | Rejected in ADR-0015. Synapse's own setting for allowing key replacement works only with it `[VERIFIED: source]` |

### Pattern 6: Trust as plain data

| State | Source | Lab result |
|-------|--------|------------|
| Device not confirmed by its owner | `getDeviceVerificationStatus().signedByOwner === false` | Seen for a new device before restore |
| Confirmed by its owner | `signedByOwner === true` | Seen after restore |
| Person verified by me | `getUserVerificationStatus().isCrossSigningVerified()` | Seen after emoji comparison |
| Identity changed | `needsUserApproval`, `wasCrossSigningVerified()` | Seen after reset |

Refresh on `CryptoEvent.DevicesUpdated`, `UserTrustStatusChanged` and `KeysChanged`. For messages, use `getEncryptionInfoForEvent`. Flag any message event that arrived without encryption, and never show it as normal.

**Recommendation:** set `OnlySignedDevicesIsolationMode`. Messages then go only to devices their owner has confirmed `[VERIFIED: source]`. An attacker who adds a device through the server gets no keys. Every DayFlow device is confirmed during setup, so the cost is small. The lab ran with the default mode, so this needs its own test.

### Pattern 7: One owning tab
Follow `engine/leader.ts`: a Web Lock, for example `dayflow-messenger:<userId>`, plus a `BroadcastChannel` with Zod-checked messages. Only the owner opens the crypto store. If the owner closes, the next tab takes over.

- Use a lock separate from `dayflow-store`. The board must not depend on the messenger.
- Messages between tabs contain decrypted text. The channel is limited to the same origin and is not written to disk. Never copy them to `localStorage`.
- `leader.ts` runs as a degraded leader without `navigator.locks`. **Do not copy that.** Two owners could damage the encryption state. Without locks, show the messenger as unavailable.

### Pattern 8: Encrypt the local crypto store
Without a key, the Rust store is unencrypted `[VERIFIED: source]`. Use the pattern in `sync/keyStore.ts`: 32 random bytes as `storageKey`, wrapped by a non-extractable AES-GCM key in IndexedDB.

- **Protects against:** a copy of the stored data being enough on its own.
- **Does not protect against:** code running in the page, or someone using the unlocked browser profile. The comment in `keyStore.ts` already says this.
- A wrong or missing key fails with an "unpickling" error `[VERIFIED: lab]`. Treat this as lost local data: new device, then restore.
- DayFlow's own SQLite store has no encryption that I could find `[VERIFIED: repo]`. The messenger would be better protected than the board.

### Anti-Patterns to Avoid
- **SDK types outside `packages/messenger`:** they pull the SDK into other chunks.
- **`bootstrapCrossSigning` as a repair step:** it can try to replace the person's identity.
- **`resetEncryption` behind a simple button:** it deletes every backup on the server.
- **The SDK's default logger:** it writes user, device and room IDs. Pass a silent `logger`. The SDK also logs through its global `logger` (seen in the lab), so silence that too.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Encryption, key sharing, key rotation | Anything of our own | Rust crypto in the SDK | Years of specialist work |
| Recovery key format | Own encoding or word list | `encodedPrivateKey`, `decodeRecoveryKey` | Includes a check for typing errors |
| Backup and restore | Own key export | `restoreKeyBackup` and the automatic loader | Batches, versions, missing keys |
| Emoji comparison | Own code or own emoji list | `VerifierEvent.ShowSas` | The list and order are fixed |
| Send queue | Own queue | `MatrixScheduler` | Keeps order and encrypts at the right time |
| Tab election | `localStorage` heartbeat | Web Locks as in `leader.ts` | The browser frees the lock on a crash |
| Lock file analysis for licences | New parser | Functions in `check-no-postinstall.mjs` | Already resolves the runtime packages |

**Key insight:** our own code should handle tokens, order of steps, tabs and honest wording. It should contain no cryptography except wrapping the store key.

## Common Pitfalls

### Pitfall 1: The endless key query (S1)
**What goes wrong:** one open invitation keeps a browser and Synapse busy without pause.
**Why it happens:** the module's answer lacks a person the SDK asked about.
**How to avoid:** the module fix. Add a live test that counts `/keys/query` calls for an open invitation and after someone leaves.
**Warning signs:** high CPU, a busy network tab, a growing Synapse log.

### Pitfall 2: Messages sent into a room nobody has joined
**What goes wrong:** the invited person sees the message but can never read it.
**Why it happens:** keys are hidden until both have joined, so the sender cannot share the message key.
**How to avoid:** set `history_visibility: joined` in `createRoom`; the module allows it. Allow sending only when another member has joined.
**Warning signs:** `MEGOLM_UNKNOWN_INBOUND_SESSION_ID` or `OLM_UNKNOWN_MESSAGE_INDEX` right after joining. Both appeared in the lab.

### Pitfall 3: Nobody signed in means nobody can read
**What goes wrong:** messages sent while a person has no signed-in device can never be read by them, even with the recovery key.
**Why it happens:** message keys go to the devices that exist at the time of sending. The backup holds only keys that some device received. This follows from the protocol and matches Pitfall 2; I did not run this exact case.
**Why it matters here:** D-29 ends the Matrix session when the DayFlow sign-in expires, so this will be common.
**How to avoid:** Matrix has an unfinished extension for this (dehydrated devices, MSC3814). Our path list blocks it. In this phase, explain it honestly and record the decision (O3).

### Pitfall 4: The token expires and the SDK signs out
**How to avoid:** Pattern 2. Test with a token that has already expired, and during an upload.

### Pitfall 5: Interrupted first setup
**How to avoid:** Pattern 3 and the reset permission. Test by dropping the answer to `/keys/device_signing/upload`.

### Pitfall 6: The browser deletes the store
**What goes wrong:** the keys are gone while the server still has the device.
**Why it happens:** Safari deletes script-written data after seven days of browser use without a click or tap on the site, when cross-site tracking prevention is on. Browsers under storage pressure delete all data of a site at once `[CITED: developer.mozilla.org, Storage quotas and eviction criteria]`. Private windows usually lose their data when closed `[same source]`.
**How to avoid:** ask for `navigator.storage.persist()`; `StorageNotice.tsx` already does. Detect "IDs stored but store missing" and go to restore. Recommend that private windows show a warning before setup.
**Not confirmed:** whether apps added to the iOS home screen are exempt. My sources did not settle it.

### Pitfall 7: Wasm blocked or served wrongly
- `apps/web/server.mjs` serves `.wasm` as `application/wasm`, which streaming needs, and caches `/assets/` for a year `[VERIFIED: repo]`. It does not compress. This host's Apache has `mod_deflate` enabled for `application/wasm` `[VERIFIED: host configuration, read only]`, so gzip is the relevant size, not brotli.
- DayFlow sends no Content-Security-Policy today, so nothing blocks wasm. If one is added, it needs `script-src 'self' 'wasm-unsafe-eval'` `[CITED: developer.mozilla.org, CSP script-src]` and `connect-src` for the Matrix origin.
- There is no service worker. Offline, the browser's cache may still hold the chunk, but the page itself is `no-cache`. Offline start is not part of this phase.

### Pitfall 8: The canary test that proves nothing
**What goes wrong:** a search finds no plaintext because it searched the wrong place. This happened to me: one database scan ran after the lab had been reset, and its result was worthless. I repeated it on the right database.
**How to avoid:** every search needs a positive control. Check that the same scan finds the room ID or `m.megolm.v1.aes-sha2`.

## Code Examples

### Creating the client
```typescript
// Options as run in the lab, except storageKey with a named store, which was tested separately.
const client = createClient({
  baseUrl, userId, deviceId, accessToken,
  fetchFn: matrixFetch,          // token, local answers for P1 and P3, one retry
  logger: silentLogger,
  disableVoip: true,
  scheduler: new MatrixScheduler(),
  cryptoCallbacks: { getSecretStorageKey, cacheSecretStorageKey },
});
await client.initRustCrypto({ cryptoDatabasePrefix: `dayflow-messenger-${deviceId}`, storageKey });
await client.startClient({ initialSyncLimit: 20 });
```

### The only accepted room body
```typescript
// Accepted by the shipped module in the lab.
await client.createRoom({
  preset: Preset.PrivateChat,
  visibility: Visibility.Private,
  is_direct: true,
  invite: [contactUserId],
  creation_content: { 'my.dayflow.room_kind': 'direct' },
  initial_state: [
    { type: 'm.room.guest_access', state_key: '', content: { guest_access: 'forbidden' } },
    { type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
    { type: 'm.room.history_visibility', state_key: '', content: { history_visibility: 'joined' } },
  ],
});
```

### The module fix (S1)
```python
# lookups.py, end of query(). This form was tested through a wrapper, not in this file.
hidden = {user_id: {} for user_id in asked if user_id not in allowed}
return {**answer, "device_keys": {**hidden, **devices}}
```

### Verifying another person
```typescript
const request = await crypto.requestDeviceVerification(userId, deviceId);
// The other side accepts the request from CryptoEvent.VerificationRequestReceived.
const verifier = await request.startVerification('m.sas.v1');
verifier.on(VerifierEvent.ShowSas, (sas) => showEmoji(sas.sas.emoji, sas.confirm, sas.mismatch));
await verifier.verify();
```

## What Phase 4 Needs From This Layer

| Need | Finding |
|------|---------|
| Names and IDs | The relay's contact list already returns each contact's Matrix `userId` and display name `[VERIFIED: repo]` |
| Timeline | Offer immutable snapshots with a decryption state. Text can change from "waiting for key" to readable |
| Local echo | The SDK creates pending events with states from "encrypting" to "sent" or "not sent". `resendEvent` and `cancelPendingEvent` exist |
| Offline queue | The scheduler keeps order but lives in memory. A queue that survives a reload is new work and must be encrypted at rest |
| Replies and edits | Accepted. **The relation stays readable for the server:** type and target event ID were in clear in the lab database. The text was not |
| Reactions | `m.reaction` is refused, and the SDK never encrypts it. A custom encrypted event type is possible, but keep the emoji out of `m.relates_to`, because that part is not encrypted |
| Room names | Refused as state. Must be carried as encrypted messages |
| Attachments | Upload and authenticated download work. The SDK does not encrypt files; Phase 4 must do that before upload |
| Receipts and typing | Both are allowed today and visible to the server. Receipts must be switchable (PRD §15.5) |
| Blocks | A refusal and an outage give the same 403. The wording must fit both |

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| First key upload needs confirmation | None needed for the first upload (MSC3967) | In Synapse 1.167.1 | Setup works with closed login `[VERIFIED: lab]` |
| `resetEncryption` deletes first | Replaces keys first; a refusal leaves the backup intact | SDK 45.3 | A failed reset loses nothing `[VERIFIED: lab]` |
| Send to all devices | Only to devices confirmed by their owner (MSC4153) | Recommended by the Matrix project | Pattern 6 |

**Outdated:** guides that use `initCrypto()` or libolm. This version uses `initRustCrypto()`.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Everything seen in Node behaves the same in real browsers | All lab results | Medium. The first browser test should come early |
| A2 | The wasm loads and starts fast enough on a phone. Not measured | Standard Stack | A slow first opening; needs a progress display |
| A3 | `OnlySignedDevicesIsolationMode` works with our setup order | Pattern 6 | Messages missing on a new device until it is confirmed |
| A4 | A 10-minute, single-use reset permission is right | Pattern 5 | Too strict or too loose; a setting makes it easy to change |
| A5 | Existing DayFlow sign-in can be repeated as a strong check | Pattern 5 | More work in the relay |
| A6 | Real load from the endless key query is lower than in the lab, which had no network delay | S1 | None for the plan; it must be fixed anyway |

## Open Questions

### Only the product owner can decide

| # | Question | Recommendation |
|---|----------|----------------|
| O1 | May a person who lost everything start again, with the loss of all history and a visible warning to contacts? | **Yes,** as in Pattern 5. Without it, a lost key or an interrupted setup ends messaging for that account forever |
| O2 | How strong must the check before a reset be, and who is told? | Fresh sign-in with the strongest factor the account has, plus email and a notice on other devices. No waiting period at first |
| O3 | Messages sent while someone is signed out everywhere can never be read by them. Accept this at launch? | Accept for now and say so in the interface. Examine dehydrated devices before launch. Consider a longer sign-in |
| O4 | Is about 2.2 MB on first opening acceptable? | Yes. It loads only when the messenger is opened, and is then cached |
| O5 | Does signing out delete the messages' keys from this browser? | Yes, always. Warn first if the backup is not complete |

### The planner can decide

| # | Question | Recommendation |
|---|----------|----------------|
| Q1 | Emoji or QR code? | Emoji only. QR needs a camera and another library. The plan allows either |
| Q2 | Where does the reset permission live? | Relay table plus one new action in the shared contract file |
| Q3 | Budget for the messenger | Two rows: 360 KB gzip for the SDK and glue code plus our own code measured separately, and 1.9 MB gzip for the wasm. Add both to `perf-budgets.json` and `docs/PERFORMANCE.md`. The present check measures only JavaScript, so the wasm needs a new measurement |
| Q4 | How is the recovery key confirmed? | Enter the last two groups again. Full entry invites copy and paste and proves little more |
| Q5 | Does the setup interface need a UI specification? | Yes, a short one. `ui_phase` is on, and this phase has setup, recovery key, restore, verification and warning screens |

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | All | Yes | 22.22.1 | - |
| pnpm | All | Yes | 10.34.10 (pinned: 10.28.2) | corepack |
| Docker | Integration tests | Yes | 29.2.0 | - |
| Chromium for Playwright 1.66.0 | Two-browser tests | Yes | revision 1259 | - |
| Firefox and WebKit for Playwright | Safari-like tests | **No** | - | `playwright install`; needs approval on this host |
| Real Safari on iOS and macOS | Storage rules | **No** | - | Manual test by a person |

**Missing with no fallback:** none for the Chromium path. Safari's storage behaviour cannot be proven here.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.1.2; Playwright 1.66.0; Python `unittest` for the module |
| Config file | Vitest projects per package; `services/relay/vitest.integration.config.ts`; Playwright config with `testDir` `apps/web/e2e` |
| Quick run command | `pnpm vitest run --project messenger` (project to be created) |
| Full suite command | `pnpm run ci`, plus `pnpm test:messenger:integration` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| MSG-150 | No messenger code in the initial bundle | build check | `node scripts/check-bundle-composition.mjs`, `node scripts/check-perf-budgets.mjs` | Scripts exist; rows missing, Wave 0 |
| MSG-150 | No AGPL package in the web build | build check | `node scripts/check-web-licenses.mjs` | Missing, Wave 0 |
| MSG-150 | DayFlow works with the messenger off | e2e | Existing Playwright suites with the flag off | Exists |
| MSG-160 | Two browsers exchange an encrypted message | e2e, opt-in | Integration script with a Playwright step | Missing, Wave 0 |
| MSG-160 | A clear event is refused by the server and flagged by the client | integration, unit | `pnpm test:messenger:integration`; messenger unit tests | Server part exists; client part missing |
| MSG-161 | Canary absent, control present | e2e, opt-in | Same run, then a scan of both databases, Redis and all logs | Missing |
| MSG-162 | Restore on a new device; wrong key; no activation before confirmation | e2e and unit | Same run | Missing |
| MSG-162 | Reset refused without permission; single use; refused if the relay is down | integration | `pnpm test:messenger:integration` | Missing |
| MSG-163 | An unconfirmed device is visible; a changed identity is visible | e2e | Same run | Missing |
| S1 | `/keys/query` stays within a small number | integration | `pnpm test:messenger:integration` | Missing |

### The two-browser setup
- Use two separate browser contexts, one per person, and a third for the new device. Contexts do not share IndexedDB or locks.
- The test relay allows the origin `http://127.0.0.1:5173` `[VERIFIED: repo]`. Serve the **built** app there. The normal Playwright preview runs on 4173, so one of the two must change.
- Set the public Matrix address to the test proxy, `http://127.0.0.1:28081`. Today it points straight at Synapse on 28008, which would hide every path refusal.
- `127.0.0.1` counts as a secure context, so Web Crypto and Web Locks are available.
- Use a separate canary text per place: message, reply, edit and room content.
- Scan the relay's Postgres, Synapse's Postgres, Redis, media storage, and the logs of relay, Synapse, proxy and the browser console. The lab covered only Synapse's database (SQLite) and log.

### Sampling Rate
- **Per task commit:** the messenger unit tests plus `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`
- **Per wave merge:** `pnpm run ci`
- **Phase gate:** full suite plus the integration suite green before `/gsd-verify-work`

### Wave 0 Gaps
- [ ] `packages/messenger` with its Vitest project and boundary rule
- [ ] `scripts/check-web-licenses.mjs` with tests, added to `ci-local.mjs` and `ci.yml` under the same name
- [ ] Budget rows, a wasm measurement and a lazy surface entry with a marker
- [ ] Module fix S1 with unit and live tests
- [ ] Playwright project for the messenger, started by the integration script
- [ ] Canary scan helper with a positive control

## Suggested Order of Work

1. **First:** S1 module fix, package skeleton, boundary rule, licence check, budgets.
2. **Then:** session, token keeper, `fetchFn`, store key, wipe, owning tab.
3. **Early proof:** two real browsers exchange one message through the proxy. This tests assumption A1 before the screens are built.
4. **Then:** setup and restore. In parallel: the reset permission in relay and module.
5. **Then:** trust states and emoji comparison, then the screens.
6. **Last:** canary, restore and reset tests across the whole stack.

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | Relay-brokered session; fresh strong sign-in before a reset |
| V3 Session Management | yes | Tokens in memory only; wipe on sign-out and revocation |
| V4 Access Control | yes | Synapse module and relay; reset permission is single use and bound to the account |
| V5 Input Validation | yes | Zod for relay answers, tab messages and decrypted content |
| V6 Cryptography | yes | Rust crypto from the SDK; Web Crypto only for wrapping the store key |
| V7 Logging | yes | Silent SDK logger; canary test |
| V14 Configuration | yes | Exact version, licence check, existing install-script check |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Server adds a device to read along | Spoofing | Send only to confirmed devices; show unconfirmed ones |
| Taken-over DayFlow account resets the identity | Spoofing | Strong sign-in, notice, visible change, no old messages |
| Script injection in the page | Information disclosure | React escaping; never render message HTML. No storage encryption helps here. A Content-Security-Policy would; DayFlow has none today |
| Copy of the browser profile | Information disclosure | Wrapped store key; reduces the risk, does not remove it |
| Plaintext in logs | Information disclosure | Silent loggers; canary with control |
| Endless requests from a normal client | Denial of service | S1 fix and a request-count test |
| Two tabs using one crypto store | Tampering | Web Lock; no operation without locks |
| Harmful dependency update | Tampering | Exact version, lock file, `--ignore-scripts` check |
| Decrypted content from a modified client | Tampering | Treat it as untrusted; check with Zod and limit the size |

## Sources

### Primary (HIGH confidence)
- **Lab, 2026-12-24.** Synapse 1.167.1 from PyPI with the shipped entrypoint settings and policy module from `HEAD`, on a Unix socket. Differences from production: SQLite instead of Postgres; the relay's answers were simulated; Apache's rules were applied by a script; the clients ran in Node 22. No container and no port was used. The server has been stopped.
- `matrix-js-sdk` 45.4.0 source: `client.ts`, `rust-crypto/*`, `http-api/*`, `store/indexeddb.ts`, changelog
- Synapse 1.167.1 source: `rest/client/keys.py`, `handlers/e2e_keys.py`, `http/server.py`
- This repository at `66faf10`: relay messenger routes, policy module, Apache example, web server, `leader.ts`, `keyStore.ts`, check scripts, test harness
- npm registry: versions, dates and licences

### Secondary (MEDIUM confidence)
- [MDN: Storage quotas and eviction criteria](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)
- [MDN: CSP script-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src)
- [WebKit: Updates to Storage Policy](https://webkit.org/?p=14403), read only through a search summary

### Tertiary (LOW confidence)
- Reports about iOS home-screen apps losing data after seven days ([WebKit bug 237350](https://bugs.webkit.org/show_bug.cgi?id=237350)). Not resolved here

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH. Versions, licences and sizes were checked or measured.
- Rule mismatches: HIGH for the actions that were run. The own-device verification path and `OnlySignedDevicesIsolationMode` were only read.
- Architecture: MEDIUM. The SDK and Synapse parts were tested; token keeper, tab ownership and the relay side of the reset are designs.
- Pitfalls: HIGH for 1, 2, 4 and 8. MEDIUM for 3, 5, 6 and 7.

**Research date:** 2026-12-24
**Valid until:** 2027-01-07 for the SDK, which releases often and had a security release a week ago. 30 days for the rest, as long as the Synapse version stays pinned.
