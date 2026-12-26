# Matrix restart: assessment and plan

Branch `feature/matrix-transport`, started 2026-12-25. This supersedes the order of work in
[DayFlow-Messenger-Plan.md](DayFlow-Messenger-Plan.md); that file still describes the design.

## Where Matrix stood when it was paused

Commit `d1c50bd` replaced the Matrix client with a relay-native messenger, because the setup gates
(profile, recovery key, opt-in listing, contact request) left most accounts unable to message.

| Part | State |
|---|---|
| Web client, `packages/messenger`, Matrix end-to-end and integration tests | Deleted in `d1c50bd`; in git history only |
| Relay session broker, contact policy, workers (`services/relay/src/messenger`) | Kept. Unit tests pass. Off in production (`DAYFLOW_MESSENGER_ENABLED=0`) |
| Migrations 007 to 019 | Kept and applied |
| Synapse, its Postgres, policy module (`deploy/synapse`) | Kept. Containers still running; no rooms and no messages |
| Apache vhost `matrix.dayflow.my`, certificates | Kept |
| LiveKit calls, presence | Moved to the relay chat (`/v1/chat`). Working |

The old plan's checklist is behind the code: it ticks phases 1 to 3, while phases 4 to 7 were built and
released before the replacement. No Matrix message history exists, so there is nothing to carry over.

## Approach

Matrix goes **underneath the current messenger**, not back in front of it. The window, the people
list, presence and calls stay as they are. Matrix takes over one thing: storing and syncing messages,
reactions and files. The old client is not restored, because it brings the gates back.

```
 Chat UI (unchanged) ── ChatStore
                          ├── relay: people, presence, calls, room list      (as today)
                          └── message transport
                                ├── relay   (default, live today)
                                └── Matrix  (per flag, off)
```

## Decisions taken for this restart

| Decision | Choice | Reverse by |
|---|---|---|
| Who may talk to whom | Every active account, as today. No profile, age group, listing or contact request (`DAYFLOW_MATRIX_OPEN_DIRECTORY=1`) | Unset the variable |
| Encryption | **Unencrypted at first**, matching today (`DAYFLOW_MATRIX_PLAINTEXT=1`) | Unset the variable, then add client encryption (M5) |
| Defaults | Both off. With them off, the policy behaves exactly as before the pause | n/a |

End-to-end encryption is deferred, not dropped. Turned on today it would mean that a new browser
cannot read earlier messages without a recovery key, which is one of the gates that was removed.

## Milestones

Nothing is deployed until M4 passes and the owner says so.

- [x] **M1 Server.** Open directory, plaintext mode, identities for people who have not signed in yet.
      `pnpm test:matrix` passes against a throwaway Synapse: direct chat with someone who has never
      signed in, history for them, reactions, a 30 MB file, a group of three, outsiders refused.
- [x] **M2 Message transport.** `DAYFLOW_CHAT_TRANSPORT=matrix` (default `relay`). `matrix-js-sdk`
      behind `ChatStore`, in a chunk that loads only when switched on.
- [x] **M3 Parity.** One browser scenario on both: `pnpm test:chat` and `pnpm test:chat:matrix`.
- [x] **M4 Cut-over readiness.** Runbook: [CHAT-CUTOVER.md](../deploy/synapse/CHAT-CUTOVER.md). The way
      back copies Matrix messages and reactions into the relay's history and closes the Matrix rooms
      to writing. The browser test goes through the production proxy's path rules. Synapse holds no
      files, so its database is the only thing added to the backups. Not yet run on production.
- [ ] **M5 Encryption.** Separate decision, after cut-over.

## Keeping the live messenger safe

- The relay service runs `services/relay/dist` from the main checkout. Build only in this worktree.
- The live Synapse container mounts `deploy/synapse` from the main checkout. Merging changes it at the
  next container restart, so merge only with the flags off.
- Tests use their own containers, ports and database. They never use the `dayflow` Compose project.

## Notes for the next milestones

**What travels where.** Matrix carries words and reactions. Files (200 MB, with seeking), invite
cards, call notes and all earlier history stay on the relay and are merged into one timeline. Whatever
Matrix cannot take (a group over 50, a refused room, Matrix not yet connected) is sent over the relay.

**Found while building it, all fixed:**

- Synapse marked every new room as encrypted, so the SDK would not send into it.
- The old messenger's call rounds removed everyone from chat's calls. They no longer start with the
  open directory on.
- Synapse would have purged messages after a year, and throttled quick writing.
- Matrix counts nothing written before the reader joined, so unread is counted in the client.

**Limits that remain with Matrix on:**

- A group that loses a member to account deletion sends over the relay from then on: the browser
  cannot tell a deleted member from an outsider who was let in.
- Plaintext mode keeps messages for good; `DAYFLOW_MESSENGER_MESSAGE_DAYS` does not apply.
- Someone whose browser reaches DayFlow but not the homeserver sees a notice and does not get new
  messages until it does.
- After switching back, what was written over Matrix shows once the copy has run.
- The proxy refuses `voip/turnServer` and `rtc/transports`, which the SDK asks for and chat does not
  use. The browser console shows both.

**M4, found while testing.**

- The host firewall lets only containers on Docker's default bridge reach the host. Production has
  `dayflow-messenger-policy.socket` for Synapse to reach the relay; check it before switching on.
- The old room worker still reads the closed directory. It has no work in open mode; remove it with
  the old routes.
- Production has no `Content-Security-Policy` today. If one is added it must allow the homeserver.
- The `matrix.dayflow.my` proxy rules must allow what `matrix-js-sdk` calls for plaintext rooms.
- Turning plaintext off again leaves earlier readable messages in the database.
