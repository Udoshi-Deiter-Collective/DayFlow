# DayFlow's Matrix homeserver

A closed [Synapse](https://github.com/element-hq/synapse), used only by DayFlow accounts. Federation, registration, passwords, guests, the user directory, public rooms, link previews and presence are off. People sign in only through the relay (ADR-0015).

| Path | Purpose |
|------|---------|
| `entrypoint.py` | Writes the configuration from the environment, then starts Synapse |
| `dayflow_policy/` | Asks the relay before people may contact each other. AGPL-3.0, see its README |
| `contract/` | Questions and answers shared with the relay's tests |
| `testing/` | A stand-in for the relay's policy endpoint, for tests only |
| `tests/` | Tests for the configuration |

## Settings

The entrypoint refuses to start if a value is missing or malformed. The message names the variable and never shows the value.

| Variable | Meaning |
|----------|---------|
| `DAYFLOW_MATRIX_SERVER_NAME` | The part after the colon in every Matrix ID. **Permanent**, see below |
| `DAYFLOW_MATRIX_PLAINTEXT` | Optional. `1` allows readable messages and reactions as well as encrypted ones. Default: off |
| `DAYFLOW_MATRIX_PUBLIC_URL` | Where browsers reach Synapse. HTTPS, except on a loopback host |
| `DAYFLOW_MATRIX_POLICY_SECRET` | Shared by the relay and the policy module |
| `SYNAPSE_POLICY_URL` | The relay's policy endpoint, as seen from the container |
| `SYNAPSE_DB_PASSWORD` | Password of Synapse's own database |
| `SYNAPSE_JWT_PUBLIC_KEY` | Checks the relay's sign-in tokens. Base64 of the PEM public key; a private key is refused |
| `SYNAPSE_MACAROON_SECRET`, `SYNAPSE_FORM_SECRET` | Synapse's internal secrets |

Compose supplies defaults for the server name (`localhost`) and the policy URL. Generate the rest once per installation, from the repository root:

```bash
(umask 077; node scripts/messenger-keys.mjs >> .env)
```

The relay also needs `DAYFLOW_MESSENGER_ACCOUNTS`: the IDs of the accounts that may use messages, or `everyone`. The script leaves it out, and the relay refuses to start without it.

`DAYFLOW_SYNAPSE_PORT` (default 8008) is the loopback port on the host.

The secrets end up in `/data/homeserver.yaml`, readable only by Synapse, and are removed from the Synapse process's environment. `docker inspect` still shows them, so treat access to Docker as access to the secrets.

## Rules

- **The server name cannot change once an account exists.** Choose it before the first real account. `localhost` is refused beside an HTTPS public URL.
- **Never create a Synapse admin user.** Admins bypass the contact policy. The configuration has no registration secret, and the relay needs no admin.
- **The database needs the C locale.** Synapse refuses any other. Compose sets it when the volume is created; it has no effect on an existing database.
- **Keep the `synapse_data` volume.** It holds the server's signing key and uploaded files.

## How long files and messages stay

- **Files: 90 days after they were last asked for, so 180 days at most.** Synapse counts `media_retention.local_media_lifetime` (90 days) from the last download, not from the upload. DayFlow's client asks for no file that was sent more than 90 days ago, and says "until" that day on the screen. A changed client could keep asking, and so keep a file it can open on the server for longer.
- **A file is locked before it is uploaded.** The server holds bytes without a name and without a type; both stand inside the encrypted message, beside the key. The server does learn the size of a file, who uploaded it and when, and who asked for it and when.
- **Deleting a message does not delete its file at once.** The key is gone with the message, so nobody can open the file any more. The locked bytes stay until the 90 days are over.
- **Messages: 365 days.** `retention` is on with a purge job once a day. Synapse keeps the last event of every room, whatever its age.
- Both times are settings: `DAYFLOW_MESSENGER_MESSAGE_DAYS` and `DAYFLOW_MESSENGER_FILE_DAYS`. The client says that a file can be opened until 90 days after sending at the latest, and sooner gone if the server keeps files for less.
- Both jobs run inside Synapse. A redacted message's content is removed from the database after 7 days.

## Erasing an account

When the relay purges an account, it asks `POST /_synapse/dayflow/erase` with `{"userId"}` and the policy secret. The module redacts the person's messages in the rooms they are in, deletes their files and deactivates the account. No Synapse admin user is involved. `POST /_synapse/dayflow/retention` runs both retention jobs at once, for checks. No proxy may pass either path on.

## Starting

From the repository root:

```bash
docker compose --env-file .env -f deploy/docker/docker-compose.yml --profile messenger up -d synapse
```

Compose connects its `relay` service and Synapse through the network `messenger`. Synapse is on no other, so it cannot reach the relay's Postgres and Redis. A relay on the host uses `DAYFLOW_MATRIX_INTERNAL_URL` from `.env` instead.

## Turning the messenger off

Clearing `DAYFLOW_MESSENGER_ENABLED` stops the relay's messenger work, but not Synapse. Nothing new could be sent, because the relay no longer answers the policy module's questions. But existing sessions could still read, a revoked device would keep its session, rooms would not be left after a block, and old reports would not be deleted. Stop the `synapse` service at the same time:

```bash
docker compose --env-file .env -f deploy/docker/docker-compose.yml --profile messenger stop synapse
```

## Known limits

- **Erasure** does not reach messages in rooms the person had already left. Retention ends them. The database keeps the rows that describe deleted files.
What the messenger does not do, or cannot promise. The rules on ages and contacts are defaults until counsel has reviewed them (H-5).

### Blocking and contact

- **On its way.** A message or room key that is already on its way when a block lands may still arrive.
- **Rooms of two people.** A group that holds only two people follows the rules of a direct room: they can write only while they are contacts, and after a block or a removal the relay leaves it for the person who acted. Deleted accounts do not count as people. An open invitation does not count either once both have joined. Once the contact has ended, nobody can be invited to such a group or join it, not even with an older invitation and not even before the relay has left it. The same holds when two people who never were contacts are the last two in a larger group: either of them has to leave and start a new one.
- **Shared groups of three or more.** Whoever blocks someone leaves every group they share, usually within seconds. The group goes on without them. After a removal both stay, if both are adults or both are minors. An adult and a minor may share a group only as contacts, so whichever of them ends the contact leaves it. If their contact ends in another way, such as a change of age band, neither can write there until one of them has left.
- **Until the group is left.** The person who blocked is refused at once. The blocked person is not, because a refusal would give the block away. So until the relay has left the group, the blocker can still receive what the blocked person writes there, and can read it with a room key they already have. New keys no longer pass between the two. After a block, the ignore list hides such messages, unless writing it fails too. After an adult or a minor has only removed the other, nothing hides them. This takes seconds as a rule, and up to an hour between attempts if leaving keeps failing.
- **Room keys after a removal.** A question about room keys does not say which room they are for. Keys can pass between two adults who removed each other until the relay has left their rooms of two. Messages there are refused at once.
- **What can give a block away.** The blocked person sees that the other left, as after an ordinary leave. If they shared several groups, the other left all of them at once. Nobody can bring the two together again, so a third person who invites one of them to a group with the other is refused without a reason, and may guess why. So may the blocked person, if they hold an open invitation to a group with the blocker.
- **A group whose creator has left.** Everybody in it can write, invite their contacts and leave. Nobody can remove anyone else, because Matrix gives that right to the creator alone and the relay hands it to nobody. This is the same after a block as after an ordinary leave. Whoever wants someone out starts a new group.
- **Two who remain.** If a block leaves two people in a group who are not contacts, neither can write there, as in every room of two.
- **Devices and keys.** While two people share a group, each sees the other's devices and public keys, also after a removal.
- **Receipts and typing** are not checked with the relay. Anyone still in a room can send them. They carry no text.
- **A new invite** from the blocker is refused for a blocked person, but works for a removed one. This too can give a block away.
- **Old invitations.** The relay declines open invitations from the other person. An invitation that the person who acted had sent stays open if others are in that room. Joining is refused, but works again if the two become contacts again.
- **An unblock** brings nobody back into a group. If it comes within seconds of the block, the relay still leaves the groups. A group that the two join in the ten seconds after an unblock may be left as well.
- **Leaving can take longer.** The relay does one job per person at a time, for ten people at most. A job that keeps failing although Synapse answers is tried ever more rarely, up to once an hour. New blocks do not wait for it. Ten people whose jobs all hang still hold up everyone else until those attempts end. If Synapse refuses every sign-in of the relay, for example after a mistake with the keys, waiting jobs can take up to an hour after the repair. In direct rooms and groups of two, the policy refuses messages all the while.
- **The ignore list** hides a blocked person's messages while a room cannot be left, and older ones. If the person's own client changes the list in the same moment as the relay, its change can be lost.
- **Matrix names.** Someone who blocks a Matrix name can see in their own block list whether it exists. The names are random and are seen only by contacts and in shared rooms.

### Age and names

- **An age band and a messaging name are what the person says.** Nobody checks them.
- **A change of age band.** People can change their band once in 365 days. A change to or from 18+ turns messaging off until an admin has looked. Once an admin has set a band, also by confirming it, only an admin can change it. That has no end date, so someone who turns 18 after that needs an admin. The app offers no way to ask for this yet (H-6).
- **A new account** starts without a band, so a lock can be avoided with another email address.
- **An in-person code** makes distant contact harder, but cannot prove that two people are in one place.
- **An answer under 13.** Someone without a messaging profile can try again at once with another age, because nothing is stored. If they already have a profile, messaging stops until an admin has looked. That admin can infer the answer from the review list, although it is not stored.

### Reports

- **A report is the reporter's statement.** DayFlow does not check whether the messages, names and times are real, and cannot.
- **What is encrypted.** The chosen messages and the reason. Who sent the report, whom it is about, the category, the number of messages and the times are not encrypted by the relay. Admins see them in the list. Opening the list is entered in the admin audit log.
- **Who can read.** Every DayFlow admin. There is no separate role for reports yet (H-6).
- **The record of openings** is reliable for the admin pages only. Someone with the database password of the relay's role could fetch the encrypted report and undo the record. To read it, they would also need the relay's master key.
- **Legal holds.** Any admin can set, shorten or release a hold alone. A hold lasts at most 365 days, but can be set again.
- **Open reports have no end date.** The 180 days start when an admin closes the report. The record of openings has no end date either (H-7).
- **Deleted accounts.** A report stays when the account of either person is deleted.
- **Backups.** A deleted report stays in database backups until those expire.
- **Text only.** A report holds no files and no keys to them. A message with a link to a file is taken as the text it is, and the admin pages show it as text and open nothing. The relay cannot tell whether a text contains a key or another secret.
- **Shortened messages.** A message of more than 8192 characters is sent shortened. The reporter's app marks it, and the admin sees the mark. The relay cannot check whether an unmarked message is complete.
- **Size.** A report can have up to 2.5 MB. A proxy or web application firewall in front of the relay may allow less, or refuse a report because of the words in it. Before the messenger is switched on, make an exception for `/v1/messenger/reports` there, ModSecurity included.
- **Master key.** If the relay's master key changes, stored reports can no longer be opened. Nothing re-encrypts them.

### What we can still see

- **Hidden text in rooms.** A modified client can hide readable text in the ciphertext field, in public keys and in `m.relates_to`. The server cannot tell.
- **Hidden text in device messages.** Only the types and the form that our client needs reach other people. What a modified client can still use: the ciphertext, after its first bytes; keys, commitments and codes of 43 characters; IDs of 32 hexadecimal digits; the name of a room in a notice that a key was withheld; the time of a request to compare emoji, which can be any number; and the choice and order of the fixed names. Only people who share a room and whom the relay allows can be reached this way, and our own client shows none of it. Someone who holds the keys can in any case send whatever they like inside a properly encrypted message. Messages among one's own devices are not checked.
- **Proxy logs.** The Apache files for `www.dayflow.my` in this repository log address, path, time, status and size. For these paths that could show who answered under 13, who sent a report, or who made contact with or blocked someone and when: `/v1/messenger/profile`, `/v1/messenger/reports`, `/v1/messenger/contacts`, `/v1/messenger/invites` and `/v1/messenger/blocks`, with everything below them. The relay keeps them out of its own logs. Leave them out of the Apache log too before the messenger is switched on.
- **Synapse's log.** In tests, a request that failed inside Synapse was logged with its path. A client can cause that, and the log then holds the room ID and what the client sent.

### Operation

- **Synapse must stay a single process.** The group limit and the to-device guard have been built and tested for one process only. Do not add workers. Run only one relay too, or changes to an ignore list can be lost.
- **Maintenance mode stops messaging.** The relay then answers Synapse with 503, so nothing can be sent, and nobody can be invited or join. People cannot block or report either. Those who are signed in can still read, and leave a room.
- **With the messenger switched off,** old reports are not deleted. See [Turning the messenger off](#turning-the-messenger-off).
- **Push addresses are refused** by the example proxy only, because push is not designed yet. The policy module does not check them, so never expose Synapse without those proxy rules.
- **Shared rooms and people of a group.** The module answers the relay at `/_synapse/dayflow/shared_rooms` and `/_synapse/dayflow/group_people`, with the policy secret only. The example proxy does not pass these paths on. Leave them closed.
- **Relay and module go together.** Update Synapse's module before the relay. With an older module, the relay cannot leave rooms after a block, and keeps trying.
- **Upgrades.** The policy module replaces private parts of Synapse. Recheck them on every upgrade, see [Upgrading Synapse](#upgrading-synapse).

**Alerts and private addresses.** With `DAYFLOW_MATRIX_PUSH_GATEWAY_URL` set, Synapse's `ip_range_whitelist` holds only the addresses that the gateway's name has when Synapse starts. The list knows no ports; the policy module is what holds a pusher to the exact URL. Restart Synapse if the gateway's address changes.

## Chat over Matrix

Switching it on and back: [CHAT-CUTOVER.md](CHAT-CUTOVER.md).

## Tests

The tests run in the pinned image and need no Python packages on the host. From the repository root:

```bash
IMAGE=matrixdotorg/synapse:v1.167.1@sha256:7349ce7195d8154b9aa1ba683cbae695d94b8eae172819bd3b372b94f2eb0550
for dir in tests dayflow_policy/tests; do
  docker run --rm --network none -e PYTHONDONTWRITEBYTECODE=1 \
    -v "$PWD/deploy/synapse:/src:ro" -w /src --entrypoint python "$IMAGE" \
    -m unittest discover -s "$dir" -t . -v
done
```

## Upgrading Synapse

Change the version and digest together in `docker-compose.yml` and above, then run both test sets and `pnpm test:messenger:integration`. Synapse refuses to start if a private method the module needs is missing or takes other arguments. That does not catch every change, so `to-device-guard.itest.ts` and `strangers.itest.ts` must pass too. If they fail, do not upgrade. Recheck the private interfaces named in [`dayflow_policy/README.md`](dayflow_policy/README.md).

### What to check at an upgrade

The module puts its own check before these methods of Synapse's handlers. They are private: an upgrade may rename them, give them other arguments, or do the same work by another path.

| Handler | Method the module replaces | Why |
|---|---|---|
| Device messages | `send_device_message` | Room keys only reach people who share a room, in the form that is allowed |
| Profile | `dispatch_set_profile_field` | Nobody sets a display name or picture at Synapse |
| Media, deactivation, pagination | `delete_local_media_ids`, `_apply_media_retention_rules`, `deactivate_account`, `purge_history_for_rooms_in_range` (called by `lifecycle.py`) | Erasure and retention end what they should |
| Keys | `query_devices` | Device lists only of people one may see; an empty entry for everybody else |
| Keys | `claim_one_time_keys` | The same rule for the keys that start an encrypted session |
| Keys | `check_cross_signing_setup` | A changed identity needs the relay's permission, not Synapse's own check |
| Keys | `upload_signing_keys_for_user` | The one way from a client to a new identity; the relay is asked first and told the outcome |

It calls, without replacing them: `get_event`, `do_users_share_a_room`, `get_rooms_for_local_user_where_membership_is` and `get_e2e_cross_signing_key` on the store, `has_different_keys` on the keys handler, `get_clock`, and `Linearizer` of `synapse.util.async_helpers`.

It reads two tables itself, to tell an account that never had a recovery setup from one that deleted it:

| Table | Columns read | Read again at an upgrade |
|---|---|---|
| `account_data` | `user_id`, `account_data_type` | `remove_account_data_for_user` in `storage/databases/main/account_data.py`, and who calls `purge_account_data_for_user` |
| `e2e_room_keys_versions` | `user_id` | `delete_e2e_room_keys_version` in `storage/databases/main/e2e_room_keys.py`, and who calls `bulk_delete_backup_keys_and_versions_for_user` |

If a signed-in person can make such rows disappear, "never set up" is worth nothing, and the exception for an interrupted first setup must go. Synapse does not start if a method is missing, takes other arguments, or if a table lacks one of these columns. A missing or changed method is shown in the module's own tests; a missing column also against a real Synapse (`synapse-start.itest.ts`).

At the shipped log level Synapse writes no request line. It does write the body of a request that is not JSON (`Unable to parse JSON`), up to its full length. The messenger's client never sends such a body, but a broken or modified client can put text of its own into Synapse's log that way.
