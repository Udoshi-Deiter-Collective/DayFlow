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
- [ ] **M2 Message transport.** `matrix-js-sdk` behind the current `ChatStore`: rooms, history, live
      messages, reactions, files, unread counts. Lazy chunk; flag off by default.
- [ ] **M3 Parity.** `pnpm test:chat` passes on both transports.
- [ ] **M4 Cut-over readiness.** History import or an explicit decision to leave it, Synapse media
      backup, retention, kill switch back to the relay transport, runbook.
- [ ] **M5 Encryption.** Separate decision, after cut-over.

## Keeping the live messenger safe

- The relay service runs `services/relay/dist` from the main checkout. Build only in this worktree.
- The live Synapse container mounts `deploy/synapse` from the main checkout. Merging changes it at the
  next container restart, so merge only with the flags off.
- Tests use their own containers, ports and database. They never use the `dayflow` Compose project.

## Notes for the next milestones

**M2.** `ChatStore` calls `chatApi` directly. First cut a transport interface there (rooms' messages,
send, react, upload, shared files, read marks, live events) with the relay as its only implementation
and `pnpm test:chat` unchanged. Then add Matrix behind it.

- Chat's `Message.id` is a number used for order and read marks; Matrix event IDs are strings. The
  adapter has to map them.
- Chat rooms stay the source of membership and titles, so calls, presence and invite cards keep
  working. Each needs a Matrix room ID beside it (a new column or table).
- The policy refuses `m.room.name` and `formatted_body`. Titles stay on the relay.
- Invite cards and call notes are chat messages of their own kinds. Decide whether they stay on the
  relay and are merged into the timeline, or get an event type that the policy allows.
- A person added to a Matrix room must join it: their client accepts invitations from the room list.

**M4, found while testing.**

- The host firewall lets only containers on Docker's default bridge reach the host. Production has
  `dayflow-messenger-policy.socket` for Synapse to reach the relay; check it before switching on.
- The old Matrix call routes (`/v1/messenger/calls`) and the room worker still read the closed
  directory. Chat's calls are the ones in use; remove or wrap the old ones before switching on.
- The `matrix.dayflow.my` proxy rules must allow what `matrix-js-sdk` calls for plaintext rooms.
- Turning plaintext off again leaves earlier readable messages in the database.
