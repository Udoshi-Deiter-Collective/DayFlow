# Trial on the live site, listed accounts only

Everything here waits for the product owner's word: once before step 3 (merge) and once before step 8 (switching on). Until step 8 nobody sees a difference. Run it in one sitting, in this order.

**Permanent:** the server name `dayflow.my` cannot change once an account with messages exists.

**Tell the testers:** starting again without a recovery key is not built yet. Whoever loses the key and all devices loses the messages and needs a new account.

Paste this first **in every new terminal**, also on a later day and before the way back:

```bash
cd ~/Github/UDC/DayFlow            # the live checkout
# One folder for the whole trial, also on later days.
CURRENT=~/backups/dayflow-messenger-current
[ -s "$CURRENT" ] || (umask 077; mkdir -p ~/backups; echo ~/backups/dayflow-messenger-$(date +%F) > "$CURRENT")
BACKUP=$(cat "$CURRENT"); (umask 077; mkdir -p "$BACKUP"); echo "Backup folder: $BACKUP"
dc() { docker compose -p dayflow --env-file .env -f deploy/docker/docker-compose.yml \
  -f deploy/docker/docker-compose.dev.yml -f deploy/docker/docker-compose.messenger-host-relay.yml \
  --profile messenger "$@"; }
web() { node scripts/deploy-web-dist.mjs --to /srv/dayflow-web/dist "$@"; }
db() { docker exec -i dayflow-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh "$@"; }
# Adds lines to .env, also if its last line has no end.
setting() { [ -z "$(tail -c1 .env)" ] || echo >> .env; printf '%s\n' "$@" >> .env; }
# A relay with a wrong value does not start, and then nobody can sign in. So ask before each restart.
settings_ok() { node --env-file=.env -e 'import("./services/relay/dist/config.js").then(({loadConfig}) => { loadConfig(process.env); console.log("settings are fine") })'; }
healthy() { sleep 3; curl -fsS --retry 10 --retry-delay 2 --retry-all-errors https://www.dayflow.my/v1/health \
  && systemctl is-active dayflow-relay; }
```

Name the service in every `dc up`, and never use `dc down`: the live Postgres and Redis belong to the same project.

## Steps

### 1. DNS

`dig +short matrix.dayflow.my` must show the same address as `www.dayflow.my`. On 25 December 2026 it did.

### 2. Backup

```bash
(umask 077
 cp .env "$BACKUP/env"
 git rev-parse HEAD > "$BACKUP/commit"
 sudo -A cp /etc/apache2/sites-available/www.dayflow.my*.conf "$BACKUP/"
 docker exec dayflow-postgres-1 sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$BACKUP/relay.dump")
docker exec -i dayflow-postgres-1 pg_restore --list < "$BACKUP/relay.dump" | wc -l   # not 0
```

### 3. Merge, migrate, new version of the site (messenger still off)

People have the site open, so never run `pnpm build` here: it empties the folder that is being served. After the merge to `main`:

```bash
( set -e        # stops at the first error, and nothing live has changed for visitors by then
  [ -e "$BACKUP/relay-dist" ] || cp -a services/relay/dist "$BACKUP/relay-dist"
  git pull --ff-only
  pnpm install --frozen-lockfile
  pnpm exec turbo run build --filter='!@dayflow/web'
  pnpm --filter @dayflow/web exec vite build --outDir dist-next   # beside the live folder, not into it
  mv -T apps/web/dist-next "$BACKUP/web-new" )
```

Then the tables. The relay restarts only if this worked:

```bash
node --env-file=.env services/relay/dist/db/migrate.js \
  && sudo -A systemctl restart dayflow-relay && healthy
```

It must say `relay:migrate complete — applied: [007_messenger.sql, 008_messenger_contacts.sql, 009_messenger_reports.sql, 013_messenger_names.sql], skipped: […]`, then the health answer and `active`. **On any error, stop here.** The old relay goes on running. Each file is applied as a whole or not at all, so the command can be repeated, for example after a lock timeout.

Then the site:

```bash
web --from "$BACKUP/web-new" --backup "$BACKUP/web-dist"          # writes nothing, says what it would do
web --from "$BACKUP/web-new" --backup "$BACKUP/web-dist" --go
sudo -A systemctl restart dayflow-web && sleep 3
curl -fsS -o /dev/null -w '%{http_code}\n' https://www.dayflow.my/messages    # 200
```

The script keeps a copy of the old files, deletes none, and puts the pages and `version.json` in place last. Open tabs go on working and then offer the new version.

### 4. Certificate and Apache

1. In both hosts of `www.dayflow.my.conf` (port 80), write `ServerAlias dayflow.my matrix.dayflow.my`. Then:
   ```bash
   sudo -A apache2ctl configtest && sudo -A systemctl reload apache2
   sudo -A certbot certonly --webroot -w /var/www/dayflow-acme -d matrix.dayflow.my
   ```
2. Copy `deploy/apache/matrix.dayflow.my.conf.example` to `/etc/apache2/sites-available/matrix.dayflow.my.conf`.
3. Change both HTTPS hosts of `www.dayflow.my` as `deploy/apache/www.dayflow.my-messenger.conf.example` says.
4. ```bash
   sudo -A a2ensite matrix.dayflow.my && sudo -A apache2ctl configtest && sudo -A systemctl reload apache2
   ```

### 5. Way from Synapse to the relay

Only the messenger's own Docker network, `10.187.64.0/24`, may use it, because the whole relay is behind that port. `deploy/docker/docker-compose.messenger-host-relay.yml` fixes this network. First see that nothing else has it; this must print nothing:

```bash
ip -4 route | grep -F '10.187.64.'
```

```bash
sudo -A cp deploy/systemd/dayflow-messenger-policy.{socket,service} /etc/systemd/system/
sudo -A systemctl daemon-reload && sudo -A systemctl enable --now dayflow-messenger-policy.socket
sudo -A ufw allow in proto tcp from 10.187.64.0/24 to 172.17.0.1 port 18787 comment 'dayflow messenger policy'
```

### 6. Settings (messenger still off)

Find the IDs of the test accounts, all of them adults who agreed:

```bash
db -c "SELECT id, email FROM accounts ORDER BY created_at"
```

Generate the keys **once**. Repeating it later would lock Synapse out of its database.

```bash
grep -q '^SYNAPSE_DB_PASSWORD=.' .env || { setting '' && node scripts/messenger-keys.mjs >> .env; }
```

Then add these, with the real IDs. The last value of a name wins.

```bash
setting DAYFLOW_MATRIX_SERVER_NAME=dayflow.my \
  DAYFLOW_MATRIX_PUBLIC_URL=https://matrix.dayflow.my \
  DAYFLOW_MATRIX_INTERNAL_URL=http://127.0.0.1:8008 \
  DAYFLOW_MESSENGER_MINORS_ENABLED=0 \
  'DAYFLOW_MESSENGER_ACCOUNTS=<ID>,<ID>,<ID>'
settings_ok
```

### 7. Synapse

```bash
dc up -d synapse && dc ps synapse                          # healthy after about a minute
dc exec synapse printenv DAYFLOW_MATRIX_SERVER_NAME        # dayflow.my, or stop here
docker network inspect dayflow_messenger -f '{{(index .IPAM.Config 0).Subnet}}'    # 10.187.64.0/24, or stop here
```

### 8. Switch on

First the tables, because a relay that is switched on without them does not start. This must print `4`:

```bash
db -Atc "SELECT count(*) FROM schema_migrations WHERE version ~ '^(007|008|009|013)_'"
```

Then the switch. It goes on only if the settings are fine:

```bash
DAYFLOW_MESSENGER_ENABLED=1 settings_ok && setting DAYFLOW_MESSENGER_ENABLED=1 \
  && sudo -A systemctl restart dayflow-relay && healthy
```

The relay needs a few seconds, so `healthy` asks again for up to about 20. If it still fails, nobody can sign in: go **the way back** at once, and read `sudo -A journalctl -u dayflow-relay -n 30` afterwards.

### 9. Check

It changes nothing, and every line must say `ok`. The last two lines need the access tokens of a listed and of another account. For each: sign in, open the network tab of the browser's developer tools, reload, and copy `accessToken` from the answer to `refresh`. A token is valid for minutes only.

```bash
read -rsp 'Token of a listed account: ' DAYFLOW_TRIAL_TOKEN_LISTED; echo
read -rsp 'Token of another account: ' DAYFLOW_TRIAL_TOKEN_UNLISTED; echo
export DAYFLOW_TRIAL_TOKEN_LISTED DAYFLOW_TRIAL_TOKEN_UNLISTED
node scripts/check-messenger-trial.mjs
unset DAYFLOW_TRIAL_TOKEN_LISTED DAYFLOW_TRIAL_TOKEN_UNLISTED
```

### 10. Two accounts, then all

With two accounts: set up, save the recovery keys, become contacts, write both ways, make a group, report, block. The report must open, see below. Then tell the others.

**Reports and age reviews** have no page yet. Sign in on `https://www.dayflow.my/admin`, open the browser's console there, and paste:

```js
const admin = async (path, method = 'GET', body) => {
  const answer = await fetch(`/v1/admin/messenger/${path}`, {
    method,
    credentials: 'include',
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return { status: answer.status, ...(await answer.json()) };
};
```

| What | Call |
|------|------|
| Open reports | `await admin('reports')`, closed ones: `await admin('reports?status=closed')` |
| Read one. This is recorded | `await admin('reports/<report ID>/read', 'POST')` |
| Close it | `await admin('reports/<report ID>/close', 'POST')` |
| Keep it from being deleted, 365 days at most | `await admin('reports/<report ID>/hold', 'PUT', { until: '2027-06-30T00:00:00Z' })`, release: `{ until: null }` |
| Accounts whose age has to be checked. They can't write until then | `await admin('age-band-reviews')` |
| Set the age: `13-15`, `16-17` or `18+` | `await admin('accounts/<account ID>/age-band', 'PUT', { ageBand: '18+' })` |

`status` must be 200. Close the tab afterwards, because the console still shows the messages.

From now on, back up both databases and Synapse's files together:

```bash
(umask 077; DAY="$BACKUP/$(date +%F-%H%M)"; mkdir "$DAY"
 docker exec dayflow-postgres-1 sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$DAY/relay.dump"
 docker exec dayflow-synapse-postgres-1 pg_dump -U synapse -Fc synapse > "$DAY/synapse.dump"
 docker run --rm -v dayflow_synapse_data:/data:ro alpine tar -cz -C /data . > "$DAY/synapse-data.tgz"
 ls -l "$DAY")
```

## The way back

At any time, without losing data. **Paste the block from the top of this page first**, also on a later day. Then both parts, because the flag alone leaves Synapse reachable:

```bash
setting DAYFLOW_MESSENGER_ENABLED=0 && settings_ok && sudo -A systemctl restart dayflow-relay && healthy
dc stop synapse synapse-postgres
```

If `settings_ok` reports an error, the relay was not restarted: correct the line it names at the end of `.env`, and run the first line again. Do not copy the old `.env` back, because the keys from step 6 are not in it.

To go on later: `dc start synapse-postgres synapse`, then step 8.

| Step | Undone by |
|------|-----------|
| 3 site and tables | `web --from "$BACKUP/web-dist" --backup "$BACKUP/web-dist-2" --go`, `git checkout "$(cat "$BACKUP/commit")"`, `pnpm install --frozen-lockfile`, `pnpm exec turbo run build --filter='!@dayflow/web'`, `settings_ok`, restart both services, `healthy`. The new tables stay and disturb nothing. Restore the dump only if data is damaged: it loses everything since |
| 4 Apache | `sudo -A a2dissite matrix.dayflow.my`, copy the two files back from the backup, reload. The certificate can stay |
| 5 way to the relay | `sudo -A systemctl disable --now dayflow-messenger-policy.socket dayflow-messenger-policy.service`, `sudo -A ufw delete allow in proto tcp from 10.187.64.0/24 to 172.17.0.1 port 18787` |
| 6 settings | They do nothing while the flag is 0. Keep the keys as long as Synapse's data exists |
| 7 Synapse | `dc stop synapse synapse-postgres`. Do not delete the volumes: they hold the messages and the server's signing key |
| 8 flag | See above |

One person: `setting 'DAYFLOW_MESSENGER_ACCOUNTS=<the other IDs>' && settings_ok && sudo -A systemctl restart dayflow-relay && healthy`, and revoke the account's sessions in the admin pages, because an open session goes on otherwise.
