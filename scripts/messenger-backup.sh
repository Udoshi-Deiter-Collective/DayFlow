#!/usr/bin/env bash
# Backs up both databases and Synapse's volume (media and signing key) into a new folder.
# Reads only. See docs/MESSENGER_RUNBOOKS.md.
#
#   scripts/messenger-backup.sh <backup-root> [--env-file <path>]
#
# DAYFLOW_PROJECT names the Compose project (default: dayflow).
# The env file holds the keys without which the data cannot be read: keep the backup as secret.
set -euo pipefail
umask 077

PROJECT="${DAYFLOW_PROJECT:-dayflow}"
TOOLS_IMAGE="${DAYFLOW_TOOLS_IMAGE:-alpine}"
root="${1:?usage: messenger-backup.sh <backup-root> [--env-file <path>]}"
env_file=""
if [[ "${2:-}" == "--env-file" ]]; then env_file="${3:?--env-file needs a path}"; fi

started=$SECONDS
dir="$root/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$root"
mkdir "$dir"

docker exec "$PROJECT-postgres-1" sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$dir/relay.dump"
docker exec "$PROJECT-synapse-postgres-1" pg_dump -U synapse -Fc synapse > "$dir/synapse.dump"
# After the database, so that every file it names is in the archive.
docker run --rm -v "${PROJECT}_synapse_data:/data:ro" "$TOOLS_IMAGE" tar -cz -C /data . > "$dir/synapse-data.tgz"
if [[ -n "$env_file" ]]; then cp "$env_file" "$dir/env"; fi

(cd "$dir" && sha256sum -- * > SHA256SUMS)
echo "$dir"
echo "backup took $((SECONDS - started)) s" >&2
