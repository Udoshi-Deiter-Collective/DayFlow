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
   it says it cannot send. The browser remembers which chats it has seen encrypted, and their
   Matrix rooms (`sealedRooms.ts`), and believes no server that says otherwise.
2. **No gate.** Nobody has to save a key before writing.
3. **Say what is covered.** Messages from before, invite cards and call notes stay readable by the
   server, and the screen says so.

## Where it stands (2026-12-26)

`DAYFLOW_CHAT_ENCRYPTION=1` (off by default). `pnpm test:chat:encrypted` passes: two browsers read
each other, reactions arrive, pictures, sound and downloads work from sealed files, two tabs share
one key store and hand it over, a second browser reads new messages at once and earlier messages and
files with the recovery key, and neither database nor the relay's disk holds anything readable.

## Keys

- The first browser makes the account's signing identity and a key backup, without asking.
- **Recovery key** (optional, in the chat's side column): makes the backup openable elsewhere. Shown
  once; making a new one replaces it. Without one, signing out of the only browser loses the earlier
  messages.
- Another browser never makes a new identity or backup over an existing one on its own. It shows
  "Read earlier messages", which takes the recovery key, or "start again" when that is lost.
- A second browser must first be approved as a DayFlow device, as for the rest of chat.

## Files

- Sealed in the browser (`crypto/files.ts`), then uploaded as bytes only. The relay keeps no name and
  no type (`chat_sealed_files`); both travel in the encrypted message with the file's key.
- Pictures and downloads are opened whole. Video and sound are opened part by part: the service
  worker answers `/sealed-media/` by asking the page, which holds the key. Where there is no service
  worker, or the player refuses it, the file is opened whole when asked for.
- A type that could run script (HTML, SVG, PDF) is never shown, only downloaded.

## How a chat becomes encrypted

1. The browser makes the room and tells the relay.
2. The relay has the homeserver accept the invitations for the people of the chat (`join_chat.py`;
   only open invitations). Without this, the keys of someone who is away are not shown, and the
   privacy rule that says so is unchanged.
3. If everyone has a browser with keys, the browser switches encryption on and the relay marks the
   chat. From then on the relay takes nothing readable into it. A file sent first does the same.

A chat where someone has never opened the messenger therefore stays unencrypted, and is not labelled.

## Built

- [x] Encrypted messages in new chats, shown as "Encrypted".
- [x] One tab runs Matrix; the others go through it (`matrix/shared-tabs.ts`).
- [x] No fallback to the relay for an encrypted chat; the relay refuses readable words and files.
- [x] No link is asked of the server in an encrypted chat, whether typed or received, nor in one
      that its next message would encrypt.
- [x] What did not arrive encrypted says "Not encrypted" there, history from before included. A
      message encrypted by a device of someone other than its named sender is hidden.
- [x] Sealed files.

## Still to build, in order

1. [x] **Key backup and the optional recovery key** (`matrix/keys.ts`, `KeySheet.tsx`).
1b. [x] **Approval from another browser** (verification), the second way to earlier messages
    (`matrix/approvals.ts`).
1c. [x] **Start again** for someone with no browser and no key: a new backup, after saying that what
       only the lost key opened is gone. The old backup is removed. The signing identity stays as it
       is, so a browser that started again is not signed by it: verification (1b) has to replace the
       identity, with the relay's permission (`replace_identity`), before it can rely on it.
1d. [x] **A word before signing out** when the only keys are here and no recovery key was saved
       (`leaving.ts`). A device that is revoked from elsewhere gets no warning.
2. [x] **Sealed files, the path.** Tried in Chromium only: Safari and Firefox are still to be
       tried, above all for video.
3. [x] **New group members read earlier messages** (MSC4268: `acceptSharedHistory`; needs 1).
4. [x] **Existing chats.** Encrypted by the room's maker on the next message, once everyone is in.
5. [x] **Policy.** Refuse plaintext messages in an encrypted room.
6. [x] **The way back.** `copy-back` cannot read encrypted messages; the runbook must say so.
7. [x] Review of the whole change for security (2026-12-26). Three findings, fixed: readable text
       could reach the relay, typed links did, and unencrypted messages looked like the others.
       The hiding of a mismatched sender has no end-to-end test: it rests on the library's check.

Deploying any of it restarts Synapse (the policy module changed) and applies migration 026. The new
`push-sw.js` reaches every browser whether or not encryption is on: it takes over at once, and
answers only `/sealed-media/`.

## Not covered

- Reactions are not encrypted: Matrix sends them readable.
- Until devices are verified (1b), whoever runs the server is trusted not to add a device of its own.
- Calls are encrypted to the media server, not end to end.
- Who talks to whom and when is visible to the server.
- Invite card titles and call notes are written by the relay.
- How large a sealed file is, and who uploaded it when, is visible to the server.
- A sealed upload whose message then fails stays on the relay's disk.
- A browser that has not seen a chat before takes the server's word on whether it is encrypted.
- While Matrix is not connected, a chat that was never encrypted still sends readable text to the
  relay, also one that its first message over Matrix would have encrypted. It is not labelled.
- "Not encrypted" is on messages in the chat itself, not in the shared panel or the chat list.

## Open

- A browser whose key backup another browser replaced by starting again cannot hand earlier
  messages to someone it adds to a group. They are invited all the same and read what follows.

- Groups over 50 cannot use Matrix and stay on the relay, unencrypted and unlabelled.
