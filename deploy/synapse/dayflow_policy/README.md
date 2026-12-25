# dayflow_policy

A Synapse module that enforces DayFlow's contact rules on the server, so they also hold against a modified client. Synapse shows it every event of every room before accepting it (`check_event_allowed`).

| File | Decides |
|------|---------|
| `structure.py` | The form of rooms and events, without asking anyone |
| `__init__.py` | Which events are refused at once, and which question goes to the relay |
| `to_device.py` | Who gets a to-device message |
| `device_messages.py` | What such a message may hold |
| `lookups.py` | Who may see someone's keys and devices, and that profiles stay empty |
| `private_api.py` | Nothing. It checks at the start that the private parts of Synapse are as expected |

### Decided here, without asking

- **Rooms.** A room can only be created private, encrypted and closed to guests. Its settings never change afterwards.
- **Kinds.** Every room is `direct` or `group`. The kind is in its first event and cannot change. A room without a kind allows only leaving.
- **Events.** Encrypted messages, redactions of one's own messages and changes of membership can go on to the relay's question. Apart from the settings of a new room, everything else is refused, for example reactions, room names and unencrypted messages.
- **Content.** One rule covers every membership event, one's own leave and a removal included: `membership`, and a `displayname` that is the person's random name. An invitation may also say `is_direct`. A redaction holds only the ID of the message. Any other key is refused, because it would be readable text.
- **Joining** needs an open invitation. A second join event from someone who is already in the room is refused.
- **Leaving** is always allowed, also while the relay is down. The creator of a group can also remove people from it without a question to the relay.

### Decided by the relay

Whether these people may message each other now: for every new room, invitation, join, message and redaction. A group that holds only two people gets the answers of a direct room, and takes in nobody once their contact has ended. Only `{"allow": true}` allows it. Any other answer, an error, or no answer within 2 seconds is a refusal. Nothing is cached.

### To-device messages

They carry room keys. They reach the sender's own devices, and people who share a room with the sender and whom the relay names.

To other people, only what an encrypted client needs may go: `m.room.encrypted` (Olm), `m.room_key.withheld` and `m.key.verification.*` (comparing emoji), each in exactly the form that matrix-js-sdk 45.4.0 sends. `device_messages.py` names the sources. **Recheck it whenever the client's version changes:** a new form would be dropped without an error, and people could no longer read messages. Synapse's log then says "A device message has a form that is not allowed". Messages to one's own devices are not checked.

There are two ways to fail, and they differ on purpose:

- **Refused, or not in the allowed form:** the message is left out, and the client still gets 200. It cannot tell that anything was left out, or a blocked person would learn of the block.
- **The relay cannot answer:** nothing is delivered and the client gets 503, so that it tries again. With a 200, a room key would be lost without a word, and its receiver could never read the messages.

### Keys, devices and profiles

Keys and devices are shown only to people who are in a room together. In the answer to `/keys/query`, everyone else gets an empty entry, whether they exist or not, because a missing one makes clients ask without end. Names of devices are shown to nobody else, and no profile field can be set, because both would be readable text.

### The contract

The questions are in [`policy-requests.json`](../contract/policy-requests.json), the answers in [`policy-answers.json`](../contract/policy-answers.json). The relay's tests read the same files. Message content is never sent.

## Settings

| Key | Meaning |
|-----|---------|
| `url` | The relay's policy endpoint |
| `secret` | Shared secret, sent as `Authorization: Bearer` |

`../entrypoint.py` writes both into Synapse's configuration.

## License

This directory is AGPL-3.0 (see [`LICENSE`](LICENSE)); the rest of DayFlow is Apache-2.0. The module imports Synapse code and runs inside Synapse, which is AGPL-3.0. Do not import this module from other DayFlow code, and do not copy its code elsewhere. See ADR-0015, item 9.

## Rules for maintainers

- **Never create a Synapse admin user.** Synapse skips these checks for admins, so an admin could contact anyone.
- **Recheck Synapse's private interfaces on every upgrade.** `api._hs` is private. The clock behind the 2-second limit comes from it; without the clock, every question is refused. The module replaces `send_device_message`, `dispatch_set_profile_field`, `query_devices` and `claim_one_time_keys` on Synapse's handlers, and calls `get_event` and `do_users_share_a_room` on its store. If one is missing or takes other arguments, Synapse does not start. A Synapse that does the same work by another path would pass this check, so also run the live tests. `to-device-guard.itest.ts` and `strangers.itest.ts` are the canaries: if they fail, do not upgrade.
- **Log only the action and the error type.** Error messages can contain user IDs, and a client chooses the type of a device message.

## Good to know

- A refusal in `user_may_create_room` leaves nothing behind. A later one leaves a half-made room, so the whole request is checked there.
- Synapse itself writes a `displayname` into membership events, so the module cannot refuse the key. It accepts only the random name of the person concerned, which says nothing new.
- The module cannot judge ciphertext, public keys or `m.relates_to`. See [Known limits](../README.md#known-limits).
- Without the module's rule, the creator of a room could redact what others wrote, because Matrix gives creators every right.
- `/leave` and `/kick` drop unknown keys. Only a state event can carry them, and it is refused.

## Tests

See [`../README.md`](../README.md#tests).
