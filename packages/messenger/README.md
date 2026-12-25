# @dayflow/messenger

The encrypted client of DayFlow Messenger (ADR-0015). The only package that may import the Matrix
SDK; `matrix-sdk-only-in-messenger` in `tools/boundary-rules.cjs` enforces it.

| Entry                       | Holds                                                        | Weight                                  |
| --------------------------- | ------------------------------------------------------------ | --------------------------------------- |
| `@dayflow/messenger`        | The interface (`contract.ts`): types only, none of the SDK's | none                                    |
| `@dayflow/messenger/local`  | What this browser knows about the messenger, without the SDK | light                                   |
| `@dayflow/messenger/client` | `createMessengerClient`                                      | about 2.2 MB compressed; load it lazily |

No cryptography of its own, except wrapping the key of the local store.

## What the app builds on

`createMessengerClient` answers with one object. The app never sees the SDK, a Matrix event or a token.

| Part                                            | Holds                                                                                                                                                                                                                                         |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conversations.list`                            | Chats, those that wait for me first. `blockedBy` says why one cannot be written to now                                                                                                                                                        |
| `conversations.timeline(roomId)`                | Items in order, bounded; `showEarlier` adds at least 30. Each has a `key` that stays the same from the moment it is written until it is sent                                                                                                  |
| `send`, `retry`, `discard`                      | A message is stored on this device first and shown at once (`delivery`: waiting, sending, sent, refused). It is sent once, in order, also after a reload or a lost answer. `retry` and `discard` are for the refused ones                     |
| `sendFile`, `openFile`                          | A file is locked on this device, uploaded, and then named in a message. Up to 100 MB. The upload and the download go to Synapse directly: they do not pass through the fetch function that answers refused paths, and they carry no file name |
| `react`, `deleteForEveryone`, replies and edits | Relations travel inside the encrypted content (`my.dayflow.relation`), so the server cannot tell an answer from a reaction. It refuses Matrix's own readable ones                                                                             |
| `createGroup`, `renameGroup`, `invite`, `leave` | Groups of up to 10 people. The name travels encrypted                                                                                                                                                                                         |
| `draft`, `setDraft`, `unsent`                   | Text that was not sent, and what a deletion of the local data would lose                                                                                                                                                                      |
| `keys`                                          | Setup, restore, a new recovery key, starting again, and the rescue of an older store                                                                                                                                                          |
| `trust`                                         | Who is confirmed, whose identity changed, my own devices, and the comparison of seven emoji. No QR code (D-21)                                                                                                                                |
| `backup`                                        | Whether every message key is on the server                                                                                                                                                                                                    |

The waiting messages and the drafts are in the encrypted store of this device, so they last through a reload and are lost with a sign-out. The sign-out counts them first.

## What the local encryption does not protect against

Messages, keys and drafts in this browser are stored encrypted. The key for that store is kept in the same browser, in a form that scripts cannot read out, but that the browser itself can use. So the encryption helps against someone who copies the files of the browser profile without being able to run it. It does **not protect** against:

- someone who controls the device or the browser profile while the person is signed in. They can open DayFlow and read.
- scripts that run on the DayFlow origin, for example after a successful attack on the web app or a harmful browser extension. They can ask the store for everything, as the app does.
- an unlocked computer. Whoever sits at it reads what the owner could read.

Signing out is what removes the messages from a browser (D-08).

Three more things that are true and easy to miss:

- **After an unclear end of the sign-in the store stays.** Only a certain end (the person signed out, the device was removed, the account is gone) deletes the local data. After any other end it is kept, still encrypted, for up to 7 days, so that a new sign-in can rescue it. It is deleted at the first opening of DayFlow after those 7 days, not by itself: a browser that is never opened again keeps it (D-33).
- **Messages sent while a person is signed out everywhere cannot be read by them, ever.** No device of theirs was there to receive the key, and the backup only holds keys that a device of theirs once had (D-15).
- **A recovery key is shown once.** The package never stores it and never sends it. Whoever loses it and every device can only start again, which loses the earlier messages.
