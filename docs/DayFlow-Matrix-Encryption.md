# Matrix chat: end-to-end encryption (M5)

Started 2026-12-26 on `feature/matrix-encryption`. Follows [DayFlow-Matrix-Restart.md](DayFlow-Matrix-Restart.md).
Chat over Matrix is live without encryption. Nothing here reaches production until all of it works
and the owner says so.

## Decided by the owner (2026-12-26)

| Question | Choice |
|---|---|
| A new browser | No setup step. New messages work at once. Earlier ones appear after entering a saved recovery key or approving from a signed-in device. |
| What ships first | Messages **and** files together. |

## Rules

1. **No silent downgrade.** A chat marked encrypted never sends readable text or a readable file, over
   Matrix or the relay. Today's "the relay takes whatever Matrix cannot" must end for such a chat:
   it says it cannot send.
2. **No gate.** Nobody has to save a key before writing.
3. **Say what is covered.** Messages from before, invite cards and call notes stay readable by the
   server, and the screen says so.

## Where it stands (2026-12-26)

`DAYFLOW_CHAT_ENCRYPTION=1` (off by default). `pnpm test:chat:encrypted` passes: two browsers read
each other, reactions arrive, two tabs share one key store and hand it over, a second browser reads
new messages at once and earlier ones with the recovery key, and neither database holds the words.

## Keys

- The first browser makes the account's signing identity and a key backup, without asking.
- **Recovery key** (optional, in the chat's side column): makes the backup openable elsewhere. Shown
  once; making a new one replaces it. Without one, signing out of the only browser loses the earlier
  messages.
- Another browser never makes a new identity or backup over an existing one. It shows "Read earlier
  messages", which takes the recovery key.
- A second browser must first be approved as a DayFlow device, as for the rest of chat.

## How a chat becomes encrypted

1. The browser makes the room and tells the relay.
2. The relay has the homeserver accept the invitations for the people of the chat (`join_chat.py`;
   only open invitations). Without this, the keys of someone who is away are not shown, and the
   privacy rule that says so is unchanged.
3. If everyone has a browser with keys, the browser switches encryption on and the relay marks the
   chat. From then on the relay takes nothing readable into it.

A chat where someone has never opened the messenger therefore stays unencrypted, and is not labelled.

## Built

- [x] Encrypted messages in new chats, shown as "Encrypted".
- [x] One tab runs Matrix; the others go through it (`matrix/shared-tabs.ts`).
- [x] No fallback to the relay for an encrypted chat; the relay refuses words and files.
- [x] No link cards in an encrypted chat.
- [x] Sealed file format (`crypto/files.ts`), not wired yet.

## Still to build, in order

1. [x] **Key backup and the optional recovery key** (`matrix/keys.ts`, `KeySheet.tsx`).
1b. [ ] **Approval from another browser** (verification), the second way to earlier messages.
1c. [ ] **Start again** for someone with no browser and no key: today their backup stays closed for
       good and new messages are not backed up. The relay's permission for a new identity
       (`replace_identity`) is what this would use.
1d. [ ] **A word before signing out** when no recovery key was saved.
2. [ ] **Sealed files, the path.** Upload sealed bytes, send name, type, size and key inside the
       encrypted message, open them through the service worker so that video seeks. Until then an
       encrypted chat takes no files.
3. [ ] **New group members read earlier messages** (MSC4268: `acceptSharedHistory`; needs 1).
4. [ ] **Existing chats.** They stay unencrypted. Upgrading needs the room's creator.
5. [ ] **Policy.** Refuse plaintext messages in an encrypted room.
6. [ ] **The way back.** `copy-back` cannot read encrypted messages; the runbook must say so.
7. [ ] Review of the whole change for security before it is merged.

Deploying any of it restarts Synapse (the policy module changed) and applies migration 026.

## Not covered

- Reactions are not encrypted: Matrix sends them readable.
- Until devices are verified (1b), whoever runs the server is trusted not to add a device of its own.
- Calls are encrypted to the media server, not end to end.
- Who talks to whom and when is visible to the server.
- Invite card titles and call notes are written by the relay.

## Open

- Groups over 50 cannot use Matrix and stay on the relay, unencrypted and unlabelled.
