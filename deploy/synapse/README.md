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

`DAYFLOW_SYNAPSE_PORT` (default 8008) is the loopback port on the host.

The secrets end up in `/data/homeserver.yaml`, readable only by Synapse, and are removed from the Synapse process's environment. `docker inspect` still shows them, so treat access to Docker as access to the secrets.

## Rules

- **The server name cannot change once an account exists.** Choose it before the first real account. `localhost` is refused beside an HTTPS public URL.
- **Never create a Synapse admin user.** Admins bypass the contact policy. The configuration has no registration secret, and the relay needs no admin.
- **The database needs the C locale.** Synapse refuses any other. Compose sets it when the volume is created; it has no effect on an existing database.
- **Keep the `synapse_data` volume.** It holds the server's signing key and uploaded files.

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

What the messenger does not do, or cannot promise. The rules on ages and contacts are defaults until counsel has reviewed them (H-5).

### Blocking and contact

- **On its way.** A message or room key that is already on its way when a block lands may still arrive.
- **Shared groups of adults.** A block between two adults does not hide the blocker's own group messages from the blocked person. Both stay in the group.
- **Shared groups with a minor.** The blocked person can no longer write there. An adult who blocks a minor cannot either. The blocked person may work out that they were blocked, because their messages are refused there, which a removal between two contacts of the same age group would not cause. We accept this, because safety matters more here than secrecy.
- **Reading in such a group.** The blocked person stays a member and still receives the encrypted messages. New room keys no longer pass between the two, but a key they already have still opens the messages made with it.
- **Devices and keys.** In any shared group, a blocked person still sees the other person's devices and public keys.
- **Receipts and typing** are not checked with the relay. Anyone still in a room can send them, also someone who was blocked. They carry no text.
- **A new invite** from the blocker is refused for a blocked person, but works for a removed one. This too can give a block away.
- **Old invitations.** An invitation to a room can stay open after a block or a removal. Joining is refused, but works again if the two become contacts again.
- **The ignore list** hides a blocked person's messages in shared groups. If the person's own client changes the list in the same moment as the relay, its change can be lost. While a direct room cannot be left, the list is not updated, and the relay keeps trying.
- **Matrix names.** Someone who blocks a Matrix name can see in their own block list whether it exists. The names are random and are seen only by contacts and in shared rooms.

### Age and names

- **An age band and a messaging name are what the person says.** Nobody checks them.
- **An in-person code** makes distant contact harder, but cannot prove that two people are in one place.
- **An answer under 13.** Someone without a messaging profile can try again at once with another age, because nothing is stored. If they already have a profile, messaging stops until an admin has looked. That admin can infer the answer from the review list, although it is not stored.

### Reports

- **A report is the reporter's statement.** DayFlow does not check whether the messages, names and times are real, and cannot.
- **What is encrypted.** The chosen messages and the reason. Who sent the report, whom it is about, the category, the number of messages and the times are not encrypted by the relay. Admins see them in the list. Opening the list is not entered in the record of openings.
- **Who can read.** Every DayFlow admin. There is no separate role for reports yet (H-6).
- **The record of openings** is reliable for the admin pages only. Someone with the database password of the relay's role could fetch the encrypted report and undo the record. To read it, they would also need the relay's master key.
- **Legal holds.** Any admin can set, shorten or release a hold alone. A hold lasts at most 365 days, but can be set again.
- **Open reports have no end date.** The 180 days start when an admin closes the report. The record of openings has no end date either (H-7).
- **Deleted accounts.** A report stays when the account of either person is deleted.
- **Backups.** A deleted report stays in database backups until those expire.
- **Pasted text.** Links to files on the homeserver are refused, but the relay cannot tell whether a pasted text contains a key or another secret.
- **Master key.** If the relay's master key changes, stored reports can no longer be opened. Nothing re-encrypts them.

### What we can still see

- **Hidden text.** A modified client can hide readable text in the ciphertext field, in public keys and in `m.relates_to`. The server cannot tell.
- **Proxy logs.** The Apache files for `www.dayflow.my` in this repository log address, path, time, status and size. For `/v1/messenger/profile` and `/v1/messenger/reports` that could show who answered under 13, or who sent a report. Leave both paths out of that log before the messenger is switched on.
- **Synapse's log.** In tests, a request that failed inside Synapse was logged with its path. A client can cause that, and the log then holds the room ID and what the client sent.

### Operation

- **Synapse must stay a single process.** The group limit and the to-device guard have been built and tested for one process only. Do not add workers. Run only one relay too, or changes to an ignore list can be lost.
- **Maintenance mode stops messaging.** The relay then answers Synapse with 503, so nothing can be sent, and nobody can be invited or join. People cannot block or report either. Those who are signed in can still read, and leave a room.
- **With the messenger switched off,** old reports are not deleted. See [Turning the messenger off](#turning-the-messenger-off).
- **Push addresses are refused** by the example proxy only, because push is not designed yet. The policy module does not check them, so never expose Synapse without those proxy rules.
- **Upgrades.** The policy module replaces private parts of Synapse. Recheck them on every upgrade, see [Upgrading Synapse](#upgrading-synapse).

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
