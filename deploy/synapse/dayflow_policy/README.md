# dayflow_policy

A Synapse module that enforces DayFlow's contact rules on the server, so they also hold against a modified client. Synapse shows it every event of every room before accepting it (`check_event_allowed`).

| File | Decides |
|------|---------|
| `structure.py` | The form of rooms and events, without asking anyone |
| `__init__.py` | Which events are refused at once, and which question goes to the relay |
| `to_device.py` | Who gets a to-device message |
| `lookups.py` | Who may see someone's keys and devices, and that profiles stay empty |
| `private_api.py` | Nothing. It checks at the start that the private parts of Synapse are as expected |

**Decided here.** A room can only be created private, encrypted, closed to guests and with a fixed kind (`direct` or `group`). Its settings never change afterwards. Allowed events are encrypted messages, redactions of one's own messages and changes of membership, and none of them may carry readable text such as a reason or a name. Everything else is refused. Leaving a room is always allowed, also while the relay is down.

**Decided by the relay.** Whether these people may message each other now: for every new room, invitation, join, message and redaction. Only `{"allow": true}` allows it. Any other answer, an error, or no answer within 2 seconds is a refusal. Nothing is cached.

**To-device messages** reach a person's own devices, and people who share a room with the sender and whom the relay names. The others are left out without a word. If the relay cannot answer, nothing is delivered and the client gets a 503, so that it tries again and no room key is lost.

**Keys and devices** are shown only to people who are in a room together. Names of devices are shown to nobody else, and no profile field can be set, because both would be readable text.

The questions and answers are in [`../contract/`](../contract/). The relay's tests read the same files. Message content is never sent.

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
- **Recheck `api._hs` on every Synapse upgrade.** It is private. The clock behind the 2-second limit comes from it; without the clock, every question is refused. The module replaces `send_device_message`, `dispatch_set_profile_field`, `query_devices` and `claim_one_time_keys` on Synapse's handlers, and calls `get_event` and `do_users_share_a_room` on its store. If one is missing or takes other arguments, Synapse does not start. A Synapse that does the same work by another path would pass this check, so also run the live tests. `to-device-guard.itest.ts` and `strangers.itest.ts` are the canaries: if they fail, do not upgrade.
- **Log only the action and the error type.** Error messages can contain user IDs.

## Good to know

- A refusal in `user_may_create_room` leaves nothing behind. A later one leaves a half-made room, so the whole request is checked there.
- Synapse writes a `displayname` into every membership event. It is accepted only if it is the random name of the person concerned.
- Without the module's rule, the creator of a room could redact what others wrote, because Matrix gives creators every right.
- `/leave` and `/kick` drop unknown keys. Only a state event can carry them, and it is refused.

## Tests

See [`../README.md`](../README.md#tests).
