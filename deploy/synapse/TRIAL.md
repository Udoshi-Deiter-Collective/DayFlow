# Trial on the live site, listed accounts only

Everything here waits for the product owner's word: once before step 3 (merge) and once before step 8 (switching on). Until step 8 nobody sees a difference. Run it in one sitting, in this order.

**Permanent:** the server name `dayflow.my` cannot change once an account with messages exists.

**Tell the testers:** starting again without a recovery key is not built yet. Whoever loses the key and all devices loses the messages and needs a new account.

```bash
cd ~/Github/UDC/DayFlow            # the live checkout
BACKUP=~/backups/dayflow-messenger-$(date +%F); (umask 077; mkdir -p "$BACKUP")
dc() { docker compose -p dayflow --env-file .env -f deploy/docker/docker-compose.yml \
  -f deploy/docker/docker-compose.dev.yml -f deploy/docker/docker-compose.messenger-host-relay.yml \
  --profile messenger "$@"; }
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
 sudo cp /etc/apache2/sites-available/www.dayflow.my*.conf "$BACKUP/"
 docker exec dayflow-postgres-1 sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$BACKUP/relay.dump")
docker exec -i dayflow-postgres-1 pg_restore --list < "$BACKUP/relay.dump" | wc -l   # not 0
```

### 3. Merge, migrate, new version of the site (messenger still off)

People have the site open, so never run `pnpm build` here: it empties the folder that is being served. After the merge to `main`:

```bash
cp -a services/relay/dist "$BACKUP/relay-dist"
git pull --ff-only && pnpm install --frozen-lockfile
pnpm exec turbo run build --filter='!@dayflow/web'
pnpm --filter @dayflow/web exec vite build --outDir dist-next   # beside the live folder, not into it
mv apps/web/dist-next "$BACKUP/web-new"

node --env-file=.env services/relay/dist/db/migrate.js     # adds 007, 008, 009 and 013
sudo systemctl restart dayflow-relay && sleep 3 && curl -fsS https://www.dayflow.my/v1/health

web() { node scripts/deploy-web-dist.mjs --to apps/web/dist "$@"; }
web --from "$BACKUP/web-new" --backup "$BACKUP/web-dist"          # writes nothing, says what it would do
web --from "$BACKUP/web-new" --backup "$BACKUP/web-dist" --go
sudo systemctl restart dayflow-web
curl -fsS -o /dev/null -w '%{http_code}\n' https://www.dayflow.my/messages    # 200
```

The script keeps a copy of the old files, deletes none, and puts the pages and `version.json` in place last. Open tabs go on working and then offer the new version.

### 4. Certificate and Apache

1. In both hosts of `www.dayflow.my.conf` (port 80), write `ServerAlias dayflow.my matrix.dayflow.my`. Then:
   ```bash
   sudo apache2ctl configtest && sudo systemctl reload apache2
   sudo certbot certonly --webroot -w /var/www/dayflow-acme -d matrix.dayflow.my
   ```
2. Copy `deploy/apache/matrix.dayflow.my.conf.example` to `/etc/apache2/sites-available/matrix.dayflow.my.conf`.
3. Change both HTTPS hosts of `www.dayflow.my` as `deploy/apache/www.dayflow.my-messenger.conf.example` says.
4. ```bash
   sudo a2ensite matrix.dayflow.my && sudo apache2ctl configtest && sudo systemctl reload apache2
   ```

### 5. Way from Synapse to the relay

```bash
sudo cp deploy/systemd/dayflow-messenger-policy.{socket,service} /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now dayflow-messenger-policy.socket
sudo ufw allow in proto tcp from 172.16.0.0/12 to 172.17.0.1 port 18787 comment 'dayflow messenger policy'
```

After step 7, `docker network inspect dayflow_messenger -f '{{(index .IPAM.Config 0).Subnet}}'` must be inside `172.16.0.0/12`. If Docker took another range, add it to the socket's `IPAddressAllow` and to the firewall rule.

### 6. Settings (messenger still off)

Find the IDs of the test accounts, all of them adults who agreed:

```bash
docker exec dayflow-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT id, email FROM accounts ORDER BY created_at"'
```

Generate the keys **once**. Repeating it later would lock Synapse out of its database.

```bash
grep -q '^SYNAPSE_DB_PASSWORD=.' .env || (umask 077; node scripts/messenger-keys.mjs >> .env)
```

Then add these lines at the end of `.env`. The last value of a name wins.

```
DAYFLOW_MATRIX_SERVER_NAME=dayflow.my
DAYFLOW_MATRIX_PUBLIC_URL=https://matrix.dayflow.my
DAYFLOW_MATRIX_INTERNAL_URL=http://127.0.0.1:8008
DAYFLOW_MESSENGER_MINORS_ENABLED=0
DAYFLOW_MESSENGER_ACCOUNTS=<ID>,<ID>,<ID>
```

### 7. Synapse

```bash
dc up -d synapse && dc ps synapse                          # healthy after about a minute
dc exec synapse printenv DAYFLOW_MATRIX_SERVER_NAME        # dayflow.my, or stop here
```

### 8. Switch on

Add `DAYFLOW_MESSENGER_ENABLED=1` at the end of `.env`. Check the settings before the restart, because a relay with a wrong value does not start, and then nobody can sign in:

```bash
node --env-file=.env -e 'import("./services/relay/dist/config.js").then(({loadConfig}) => { loadConfig(process.env); console.log("settings are fine") })' \
  && sudo systemctl restart dayflow-relay && curl -fsS https://www.dayflow.my/v1/health
```

### 9. Check

```bash
node scripts/check-messenger-trial.mjs
```

It changes nothing. Every line must say `ok`. For the last two lines, give it the access tokens of a listed and of another account in `DAYFLOW_TRIAL_TOKEN_LISTED` and `DAYFLOW_TRIAL_TOKEN_UNLISTED` (type them after `read -rs`, so that they stay out of the shell's history).

### 10. Two accounts, then all

With two accounts: set up, save the recovery keys, become contacts, write both ways, make a group, report, block. The report must open in the admin pages. Then tell the others.

From now on, back up both databases and Synapse's files together:

```bash
(umask 077
 docker exec dayflow-synapse-postgres-1 pg_dump -U synapse -Fc synapse > "$BACKUP/synapse.dump"
 docker run --rm -v dayflow_synapse_data:/data:ro alpine tar -cz -C /data . > "$BACKUP/synapse-data.tgz")
```

## The way back

At any time, without losing data. Both parts, because the flag alone leaves Synapse reachable:

```bash
echo 'DAYFLOW_MESSENGER_ENABLED=0' >> .env && sudo systemctl restart dayflow-relay
dc stop synapse synapse-postgres
```

To go on later: the flag back to 1, `dc start synapse-postgres synapse`, restart the relay.

| Step | Undone by |
|------|-----------|
| 3 site and tables | `web --from "$BACKUP/web-dist" --backup "$BACKUP/web-dist-2" --go`, `git checkout "$(cat $BACKUP/commit)"`, `pnpm install --frozen-lockfile`, `pnpm exec turbo run build --filter='!@dayflow/web'`, restart both services. The new tables stay and disturb nothing. Restore the dump only if data is damaged: it loses everything since |
| 4 Apache | `sudo a2dissite matrix.dayflow.my`, copy the two files back from the backup, reload. The certificate can stay |
| 5 way to the relay | `sudo systemctl disable --now dayflow-messenger-policy.socket dayflow-messenger-policy.service`, `sudo ufw delete allow in proto tcp from 172.16.0.0/12 to 172.17.0.1 port 18787` |
| 6 settings | They do nothing while the flag is 0. Keep the keys as long as Synapse's data exists |
| 7 Synapse | `dc stop synapse synapse-postgres`. Do not delete the volumes: they hold the messages and the server's signing key |
| 8 flag | See above |

One person: take the ID off `DAYFLOW_MESSENGER_ACCOUNTS`, restart the relay, and revoke the account's sessions in the admin pages, because an open session goes on otherwise.
