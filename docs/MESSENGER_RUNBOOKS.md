# Messenger runbooks

For whoever operates DayFlow Messenger. Installation: [`deploy/synapse/TRIAL.md`](../deploy/synapse/TRIAL.md). Run everything from the repository root. The scripts act on the Compose project `dayflow`; set `DAYFLOW_PROJECT` for another.

Two rules that no situation changes:

- **Never create a Synapse admin user.** An admin bypasses the contact rules. Erasure and retention use the policy secret instead.
- **Never copy messages, names, addresses or log lines** into tickets or chats. Counts and times are enough.

## Is it healthy?

```bash
DAYFLOW_RELAY_URL=http://127.0.0.1:8787 scripts/messenger-health.sh <backup-root>
```

Prints container state, database and file sizes, disk use, the relay's queues and Synapse's errors counted by logger. It exits 1 and prints `ALERT` if a person is needed: a service down, disk at 85% (`DAYFLOW_DISK_LIMIT`), a logged error, or no backup for 26 hours. Run it from a timer and send the alert lines wherever alerts go; nothing schedules it yet. The admin page **Messenger Safety** shows the same queues.

| Queue | A problem when |
|---|---|
| `openChildSafetyReports` | above 0: handle at once |
| `oldestOpenReportSeconds` | above one business day |
| `oldestRevocationSeconds` | above a few minutes: a removed device may still have a session |
| `oldestErasureSeconds` | above an hour: a deleted account is not yet erased from the homeserver |

## The kill switch

Use it when content or contact rules may be failing, or the host is compromised. It stops Synapse, which the relay's flag alone does not, and then sets the flag. No data is removed.

```bash
scripts/messenger-off.sh --env-file .env         # says what it would do
scripts/messenger-off.sh --env-file .env --go
```

To go on: set `DAYFLOW_MESSENGER_ENABLED=1`, `docker start dayflow-synapse-postgres-1 dayflow-synapse-1`, restart the relay. While the messenger is off, old reports are not purged and queued erasures wait.

## Outage

1. Run the health check. The rest of DayFlow does not depend on Synapse.
2. Synapse down: `docker logs --since 15m dayflow-synapse-1`, then `docker start dayflow-synapse-postgres-1 dayflow-synapse-1`.
3. Relay down: Synapse refuses new messages until the relay answers (fail closed). `sudo -A systemctl restart dayflow-relay`.
4. Disk full: enlarge it or remove old backups. Do not delete inside `/data/media_store` or either database by hand.
5. Data damaged: restore.

## Backup

```bash
scripts/messenger-backup.sh <backup-root> --env-file .env
```

Holds both databases, Synapse's files (media and `signing.key`) and, with `--env-file`, the keys. **With the keys it is as secret as the server itself.** Without them a backup of the relay database cannot be decrypted, so keep them, and keep them somewhere else than the data if you can (leave out `--env-file` and store `.env` separately). Copy backups off the host. Deleted data stays in them until they are removed: remove backups older than 30 days, by hand, since nothing does it.

## Restore

Replaces everything; whatever was written since the backup is lost. Stop the relay first.

```bash
sudo -A systemctl stop dayflow-relay
DAYFLOW_RESTORE_PRODUCTION=yes scripts/messenger-restore.sh <backup-folder> --replace dayflow
sudo -A systemctl start dayflow-relay
```

Afterwards, **apply again what ended after the backup**: accounts that were deleted and purged, blocks, and revoked devices. A restore brings them back. Take a fresh health check.

On a new host, install first (TRIAL.md) with the `.env` of the backup, so that the database roles exist, then restore.

### Restore drill

```bash
DAYFLOW_TEST_SLOT=5 pnpm test:messenger:integration operations.itest.ts --disableConsoleIntercept
```

Runs the three scripts against a throwaway stack: backup, loss of all messages and files, restore, kill switch. It prints `restore drill: … s`. On 2026-12-25 it took 10.3 s with a few rows; the time on real data grows with the media. Run it after every change to the scripts or to Synapse's version.

## Key rotation

Change one key at a time, after a backup.

| Key | How | Effect |
|---|---|---|
| `DAYFLOW_MATRIX_POLICY_SECRET` | new value in `.env`; recreate `synapse` (`up -d`), restart the relay | none for people |
| `DAYFLOW_MATRIX_JWT_PRIVATE_KEY` with `SYNAPSE_JWT_PUBLIC_KEY` | new pair from `node scripts/messenger-keys.mjs`, change both together, recreate and restart | sign-ins fail between the two restarts |
| `SYNAPSE_DB_PASSWORD` | `ALTER ROLE synapse PASSWORD …` first, then `.env`, recreate `synapse` | short outage |
| `SYNAPSE_MACAROON_SECRET`, `SYNAPSE_FORM_SECRET` | new value, recreate `synapse` | not tested; expect people to have to sign in to messaging again |
| `signing.key` (in the volume) | do not rotate without a reason; federation is off | not tested |
| `DAYFLOW_MASTER_KEY` | **no rotation tool exists** | stored reports and connector tokens can no longer be read |

If the master key leaked, stop (kill switch), and treat it as an incident: rotating it needs a re-encryption tool that has to be written.

## Upgrading Synapse

Follow [Upgrading Synapse](../deploy/synapse/README.md#upgrading-synapse). Back up first. Both test sets and the integration tests must pass; the module replaces and calls private parts.

## Abuse report

1. Admin page **Messenger Safety** → Reports. Child safety is on top. Opening a report is recorded.
2. A report is the reporter's statement and cannot be verified. Admins see only what the reporter attached.
3. Act: **Messaging off** for the account (ends its sessions; setting an age band turns it on again), or schedule its deletion on the Users page.
4. Child safety or a threat to life: at once. Set a legal hold, and follow counsel's reporting duties for the country (not settled yet, H-5). Do not forward the content anywhere else.
5. Close the report. Closed reports are deleted after `DAYFLOW_MESSENGER_REPORT_DAYS` (180 or more) unless held.

## Legal request

1. Verify it, and get counsel before answering.
2. What exists: account address and name, age band and its changes, contacts and blocks, reports; at Synapse who is in which room, when messages were sent, file sizes, IP addresses and device records, and ciphertext. **Message and file content cannot be read by anyone at DayFlow.**
3. To preserve: a legal hold keeps a report. Nothing else can be held: retention and deletion go on. If more must be preserved, take a backup and lock it away, and record why and until when.

## Deleting accounts

A person's deletion request starts a 30-day grace period. **Nothing purges the account when it ends: an admin does it** (Users page → purge). The purge queues the homeserver erasure, which redacts the person's messages, deletes their files and deactivates the homeserver account. Messages in rooms they had already left remain, encrypted, until retention ends them. Reports about or by them stay for their own retention time.
