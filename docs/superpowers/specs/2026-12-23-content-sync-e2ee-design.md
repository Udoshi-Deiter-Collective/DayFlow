# Encrypted sync for tasks and notebook pages

Phase 4 of `2026-12-23-hub-tasks-notebook-design.md`. Follows ADR-0007 and PRD 14.3. Covers tasks, notebook pages and their files. Boards and preferences are not part of it.

## 1. What it promises

- The relay stores ciphertext only. It never receives the passphrase, the recovery code, or any key.
- A database leak or a curious operator cannot read content. They can see how many documents and files there are, their sizes, and when they change.
- Losing both the passphrase and the recovery code makes the synced copy unreadable for good. Content already on a device stays there.
- Sync is off until the user turns it on.

**It does not protect against:** someone with access to an unlocked browser profile (content on the device is not encrypted), a relay that serves altered application code, or a relay that withholds or replays old changes. The first two are true of any web app. Replayed changes cannot corrupt anything, because applying a change twice has no effect.

## 2. Keys

| Item | How |
|---|---|
| Vault secret | 32 random bytes, made on the device that turns sync on |
| Passphrase lock | Argon2id, 64 MiB, 3 passes, 4 lanes, 16-byte random salt, over the NFKC passphrase. At least 12 characters |
| Recovery lock | 30 random base-32 characters (150 bits), through HKDF-SHA-256 |
| Working keys | HKDF-SHA-256 from the vault secret: one each for changes, files and names |
| Encryption | XChaCha20-Poly1305 with a random 24-byte nonce |

The vault secret is stored on the relay twice, locked once by the passphrase and once by the recovery code. The Argon2id settings are fixed in the client; the relay cannot ask for weaker ones. Every ciphertext is bound to its vault, its kind and its document, so the relay cannot swap one for another.

On each device the vault secret is kept in IndexedDB, locked by a non-extractable browser key. It stays after sign-out, as the content itself does.

**Changes from PRD 14.3**

- The passphrase locks a random secret instead of being the root key, so that a recovery code can exist at all.
- New devices join with the passphrase or recovery code. X25519 pairing with a six-word phrase is not built. Device approval (DF-141) still applies first.
- Transport is HTTPS polling, every 15 seconds while the page is visible and shortly after each edit. Neither the relay nor the proxy has WebSocket support today.

## 3. Replacing the vault

One action covers a new passphrase, a lost passphrase and a removed device. A device that can still open the old vault first takes in everything from it, files included, and asks before continuing if anything there cannot be read; whatever can be read is taken in first. It then makes a new vault with new keys, uploads this device's content, and deletes the old vault. Every other device is then asked for the new passphrase; its own content is kept and merged when it is given.

A removed device is refused by the relay at once. It keeps what it had already downloaded, and still knows the old keys until the vault is replaced. The dialog says so.

## 4. Relay

Migration `006`: `sync_vaults` (one per account), `sync_items`, `sync_files`, all under forced row-level security and deleted with the account.

| Route | Purpose |
|---|---|
| `GET /v1/sync/vault` | The locked secrets, or null |
| `PUT /v1/sync/vault` | Create, or replace the vault named in `replaces` |
| `DELETE /v1/sync/vault/:id` | Delete the synced copy |
| `GET /v1/sync/:vault/items?after=` | Changes after a position, about 4 MB at a time |
| `POST /v1/sync/:vault/items` | Append changes |
| `POST /v1/sync/:vault/snapshot` | Add a whole document and delete the changes it covers |
| `GET /v1/sync/:vault/files`, `GET`, `PUT`, `DELETE .../files/:tag` | Files |

Positions are assigned while the vault row is locked, so a reader never sees a later change before an earlier one. A request naming an old vault gets 409. Each account may store 500 MB (`DAYFLOW_SYNC_QUOTA_MB`), counting 512 bytes for each row besides its data. A session is checked before a request body is read. Creating, replacing and deleting are written to the audit log; replacing and deleting also send a security email.

## 5. Device

- **Queue.** A database trigger copies every local change to `sync_outbox` in the same transaction. A trigger, because an older DayFlow tab can still own the database and would not know to do it. Changes from the relay are not queued again.
- **Order.** Download and apply, delete removed files, upload, then files: downloads before uploads, so a full account can still make room and still gets its files. A document over 8 MB waits alone; the others go on. Rows leave the queue only after the relay has confirmed them. Sending twice is harmless.
- **Turning on** queues the full state of every document in the account. Guest content is never synced.
- **Files** upload when a page uses them, and download when a page names one this device lacks. Deleting an unused file also deletes its synced copy; a device that still uses it uploads it again.
- **A relay that went back in time,** as after a restored backup, is recognized when its last position is lower than the device's. The device then sends everything again and reads everything again. If other devices have already written past that position, it cannot be recognized; turning sync off and on does the same.
- **One tab at a time** runs a sync, under a Web Lock.
- **A change that fails verification** stops sync with a message. Nothing from that batch is applied.

## 6. Merging

Different fields of one task or page both survive. For the same field, one edit wins on every device. Page text merges by character. If two offline devices each start a note about the same event, the texts are joined into one page.

## 7. Verification

- Crypto: known Argon2id vector, round trips, and a failure for every altered byte region, wrong vault, wrong document and wrong secret.
- Convergence: three devices, 200 random orders of edits and syncs, against the real content database (PRD test plan).
- Relay: isolation between accounts, stale vaults, quota, pending and revoked devices, and the same suite against PostgreSQL 17.
- Browser: two devices against the real relay code, checking that no title, text or file name appears in any request body.
