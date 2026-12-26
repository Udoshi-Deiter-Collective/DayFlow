# dayflow_policy

A Synapse module that enforces DayFlow's contact rules on the server, so they also hold against a modified client. Synapse shows it every event of every room before accepting it (`check_event_allowed`).

| File | Decides |
|------|---------|
| `structure.py` | The form of rooms and events, without asking anyone |
| `__init__.py` | Which events are refused at once, and which question goes to the relay |
| `to_device.py` | Who gets a to-device message |
| `device_messages.py` | What such a message may hold |
| `lookups.py` | Who may see someone's keys and devices, and that profiles stay empty |
| `identity.py` | Whether someone may replace their identity keys |
| `shared_rooms.py` | Nothing. It tells the relay which rooms two people share |
| `group_people.py` | Nothing. It tells the relay who has joined a group |
| `lifecycle.py` | Nothing. On the relay's request it erases one account, or runs retention now |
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

In a group of three or more, a block refuses only the person who blocked. The other gets the same answers as before, and the relay takes the blocker out of the group.

### Shared rooms

`POST /_synapse/dayflow/shared_rooms` with `{"userId", "otherUserId"}` and the policy secret lists the rooms that hold both people, and open invitations of the first from the second, each with its kind and members. The relay needs this after a block. A sync would not do: it names nobody in a room that one is only invited to, and leaves out invitations from ignored people. The secret is the only protection, so no proxy may pass this path on. An error is a 503 and never an empty list, or the relay would take its work for done.

### People of a group

`POST /_synapse/dayflow/group_people` with `{"userId", "roomId"}` and the policy secret lists who has joined a group, if `userId` has joined it too. The relay gives these people each other's names. `{"members": null}` stands for every other case: a direct room, a room that does not exist, and someone who is only invited, has left or was never there. People who are only invited are not listed. The same rules hold as for shared rooms: no proxy may pass this path on, and an error is a 503.

### Erasure and retention

`POST /_synapse/dayflow/erase` and `/_synapse/dayflow/retention`, with the policy secret. While an account is being erased, its redactions of its own messages pass without a question to the relay, which no longer knows the account. See [`../README.md`](../README.md#erasing-an-account).

### To-device messages

They carry room keys. They reach the sender's own devices, and people who share a room with the sender and whom the relay names.

To other people, only what an encrypted client needs may go: `m.room.encrypted` (Olm), `m.room_key.withheld` and `m.key.verification.*` (comparing emoji), each in exactly the form that matrix-js-sdk 45.4.0 sends. `device_messages.py` names the sources. **Recheck it whenever the client's version changes:** a new form would be dropped without an error, and people could no longer read messages. Synapse's log then says "A device message has a form that is not allowed". Messages to one's own devices are not checked.

There are two ways to fail, and they differ on purpose:

- **Refused, or not in the allowed form:** the message is left out, and the client still gets 200. It cannot tell that anything was left out, or a blocked person would learn of the block.
- **The relay cannot answer:** nothing is delivered and the client gets 503, so that it tries again. With a 200, a room key would be lost without a word, and its receiver could never read the messages.

### Keys, devices and profiles

Keys and devices are shown only to people who are in a room together. In the answer to `/keys/query`, everyone else gets an empty entry, whether they exist or not, because a missing one makes clients ask without end. Names of devices are shown to nobody else, and no profile field can be set, because both would be readable text.

### Identity keys

Someone who lost every device and the recovery key starts again with new identity keys. Synapse would ask for a password before it replaces them, and no DayFlow account has one. So the module switches that question off and puts its own guard into the method that stores the keys:

- **No identity yet:** the upload goes through without a question. Two first uploads at once cannot replace each other: the second one sees the first.
- **The same keys again:** answered with 200 and nothing is stored, because the answer to an upload can be lost.
- **Anything else,** also another self-signing or user-signing key under the old master key: the relay is asked `replace_identity` with the new public master key. Only `{"allow": true}` within 2 seconds lets the upload through. Every other answer gives 403 with one text.
- **With the question goes what Synapse knows about an earlier recovery setup,** as `recoverySetup`: `exists` if the person has any row in `account_data` whose type begins with `m.secret_storage.`, `m.cross_signing.` or `m.megolm_backup.`, or any row in `e2e_room_keys_versions`; `never` if both were read and hold nothing; `unknown` after an error, an odd answer, or a reading of more than 1 second. It is read under the same lock, and nothing is written. The relay lets an interrupted first setup through only for `never`. Deleting does not help a thief: Synapse 1.167.1 empties such a row or marks it as deleted and leaves it there. Only the end of the account removes rows.
- **An identity that cannot be read** is never taken for none: 403 without a question.
- **Afterwards** the module tells the relay `identity_outcome`: `replaced` after a success, `refused` if it refused or if the upload failed and the old master key, read again under the same lock, is still stored. After any other failure it says nothing, and the relay treats the outcome as unknown.
- **A key is asked about once.** After a refusal or a success the module remembers the key for 10 minutes, as long as a permission of the relay lives, refuses it without a question and repeats its report until the relay has recorded it. So a late yes of the relay, or a late report, can never meet a second try with the same key. At most 8 keys per person are remembered; a ninth is refused without a question. The list and the lock per person are in memory, which is enough because Synapse runs as one process.

A stolen Matrix token alone can therefore not replace an identity. It can still delete the key backup and the stored secrets, as every Matrix session can.

### The contract

The questions are in [`policy-requests.json`](../contract/policy-requests.json), the answers in [`policy-answers.json`](../contract/policy-answers.json). [`shared-rooms.json`](../contract/shared-rooms.json) holds the question and answer about shared rooms, [`group-people.json`](../contract/group-people.json) those about the people of a group. The relay's tests read the same files. Message content is never sent.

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
- **Recheck Synapse's private interfaces on every upgrade.** `api._hs` is private. The clock behind the 2-second limit comes from it; without the clock, every question is refused. The module replaces `send_device_message`, `dispatch_set_profile_field`, `query_devices`, `claim_one_time_keys`, `check_cross_signing_setup` and `upload_signing_keys_for_user` on Synapse's handlers, and calls `get_event`, `do_users_share_a_room`, `get_rooms_for_local_user_where_membership_is` and `get_e2e_cross_signing_key` on its store. It relies on `has_different_keys` and on `Linearizer` of `synapse.util.async_helpers`. It reads the tables `account_data` (`user_id`, `account_data_type`) and `e2e_room_keys_versions` (`user_id`) itself, through `run_db_interaction`, and opens one connection at the start with `make_conn` of `synapse.storage.database` to see that these columns exist. **At every upgrade, read again what a deletion leaves behind** in `storage/databases/main/account_data.py` (`remove_account_data_for_user`) and `e2e_room_keys.py` (`delete_e2e_room_keys_version`), and who calls `purge_account_data_for_user` and `bulk_delete_backup_keys_and_versions_for_user`: if a signed-in person can make such rows disappear, the answer `never` is worth nothing, and the exception for a first setup must go. For the identity keys, also read `SigningKeyUploadServlet` in `rest/client/keys.py` again: the guard is only complete while `upload_signing_keys_for_user` is the one way from a client to `set_e2e_cross_signing_key`, and `identity-reset.itest.ts` is its canary. If one is missing or takes other arguments, Synapse does not start. A Synapse that does the same work by another path would pass this check, so also run the live tests. `to-device-guard.itest.ts` and `strangers.itest.ts` are the canaries: if they fail, do not upgrade.
- **Log only the action and the error type.** Error messages can contain user IDs, and a client chooses the type of a device message.

## Good to know

- A refusal in `user_may_create_room` leaves nothing behind. A later one leaves a half-made room, so the whole request is checked there.
- Synapse itself writes a `displayname` into membership events, so the module cannot refuse the key. It accepts only the random name of the person concerned, which says nothing new.
- The module cannot judge ciphertext, public keys or `m.relates_to`. See [Known limits](../README.md#known-limits).
- Without the module's rule, the creator of a room could redact what others wrote, because Matrix gives creators every right.
- `/leave` and `/kick` drop unknown keys. Only a state event can carry them, and it is refused.

## Tests

See [`../README.md`](../README.md#tests).
