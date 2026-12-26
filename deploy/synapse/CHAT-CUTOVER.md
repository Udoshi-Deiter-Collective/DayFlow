# Moving chat's words and reactions to Matrix

Nothing here happens without the product owner's word: once before step 2 (merge) and once before
step 4 (switching on). The live messenger works the same until step 4. Plan and reasons:
[docs/DayFlow-Matrix-Restart.md](../../docs/DayFlow-Matrix-Restart.md).

**Already in place from the earlier trial** ([TRIAL.md](TRIAL.md) steps 1, 4, 5 and 6): DNS and
certificate for `matrix.dayflow.my`, its Apache host, the socket that lets Synapse ask the relay, and
the keys and `DAYFLOW_MATRIX_*` settings in `.env`.

Start every terminal with the shell lines at the top of [TRIAL.md](TRIAL.md) (`dc`, `web`, `db`,
`setting`, `settings_ok`, `healthy`), **then these**. The trial's backup folder is still the one its
lines choose, and this must not write into it:

```bash
CURRENT=~/backups/dayflow-chat-current
[ -s "$CURRENT" ] || (umask 077; echo ~/backups/dayflow-chat-$(date +%F) > "$CURRENT")
BACKUP=$(cat "$CURRENT"); (umask 077; mkdir -p "$BACKUP"); echo "Backup folder: $BACKUP"
```

Name the service in every `dc up`; never `dc down`.

## 1. Backup

```bash
(umask 077
 cp .env "$BACKUP/env"
 git rev-parse HEAD > "$BACKUP/commit"
 docker exec dayflow-postgres-1 sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$BACKUP/relay.dump"
 docker exec dayflow-synapse-postgres-1 pg_dump -U synapse -Fc synapse > "$BACKUP/synapse.dump")
```

## 2. New code, chat still on the relay

Merge `feature/matrix-transport` into `main`, then build and migrate as in TRIAL.md step 3. The
migrations are `024_messenger_open_directory.sql` and `025_chat_matrix_room.sql`; both only add.
Release the site, restart the relay, and check that messages and calls work as before. Stop here for
as long as you like.

## 3. Synapse in plaintext mode

```bash
sudo -A systemctl is-active dayflow-messenger-policy.socket        # active
setting DAYFLOW_MATRIX_PLAINTEXT=1
dc up -d synapse && dc ps synapse                                   # healthy after about a minute
curl -fsS https://matrix.dayflow.my/_matrix/client/versions | head -c 80
```

Members still see no difference: chat does not use Synapse yet.

## 4. Switch on

```bash
setting DAYFLOW_MESSENGER_ENABLED=1 DAYFLOW_MESSENGER_ACCOUNTS=everyone \
  DAYFLOW_MATRIX_OPEN_DIRECTORY=1 DAYFLOW_CHAT_TRANSPORT=matrix
settings_ok && sudo -A systemctl restart dayflow-relay && healthy
```

**This also opens the old messenger's routes** (`/v1/messenger/*`, except its calls) to every
account. No screen uses them, but they answer.

Then, with two accounts in two browsers, after reloading both:

- write both ways, react, send a file and a picture, make a voice and a video call;
- no notice "Some messages may not be arriving";
- `db -Atc "SELECT count(*) FROM chat_rooms WHERE matrix_room_id IS NOT NULL"` is above 0.

A tab that was open before the switch keeps using the relay until it is reloaded.

## The way back

```bash
setting DAYFLOW_CHAT_TRANSPORT=relay
settings_ok && sudo -A systemctl restart dayflow-relay && healthy
( set -o pipefail
  docker exec -i dayflow-synapse-postgres-1 psql -U synapse -d synapse -At -v ON_ERROR_STOP=1 \
    < deploy/synapse/copy-back.sql | node --env-file=.env services/relay/dist/chat/copy-back.js )
```

From the restart on, Matrix takes nothing more for a chat, so a tab left open sends over the relay
and one run copies everything. It prints what it copied; `skipped` counts messages of suspended or
erased accounts and of rooms that are no chat's. Run it once for each time you switch off: a second run would bring back reactions that someone has
since taken away on the relay. Copies count as read, so whoever had not seen a message yet gets no
unread badge for it.

**Encrypted chats do not come back.** The copy cannot read an encrypted message, and a chat marked
encrypted takes nothing readable over the relay, so it stays unusable for as long as chat is on the
relay. What was written in it stays in Matrix and shows again when Matrix is switched on. Before
`DAYFLOW_CHAT_ENCRYPTION=1`, accept that there is no way back for those chats.

Keep the other Matrix settings and Synapse running until the copy has run. Switching on again needs
only step 4: copies are then left out, and Matrix shows the originals. A reaction that someone added
to a copy while chat was on the relay is not shown while Matrix is on.
