# dayflow_policy

A Synapse module that asks the DayFlow relay before someone may invite, create a room, join a room, create a room alias, publish a room, or invite by email or phone number. It enforces contact rules on the server, so they also hold against a modified client.

It allows an action only when the relay answers `{"allow": true}`. Any other answer, an error, or no answer within 2 seconds is a refusal.

The request bodies are in [`../contract/policy-requests.json`](../contract/policy-requests.json). The relay's tests read the same file. Room names, room settings, invite lists, aliases, email addresses and phone numbers are never sent.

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
- **Recheck `api._hs` on every Synapse upgrade.** It is private, and the module needs it for the clock behind the 2-second limit. If it disappears, every action is refused.
- **Log only the action and the error type.** Error messages can contain user IDs.

## For Phase 2

- `user_may_create_room` receives the full request, including the invite list. Refuse a bad invite list there: `user_may_invite` runs only after the room exists, so a refusal at that point leaves an empty room behind.
- `user_may_join_room` is not called when a creator joins their own new room.

## Tests

See [`../README.md`](../README.md#tests).
