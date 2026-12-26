#!/usr/bin/env bash
# REPLACES both databases and Synapse's volume with a backup. Everything written since is lost.
#
#   scripts/messenger-restore.sh <backup-folder> --replace <project>
#
# The project must be named twice (DAYFLOW_PROJECT, default dayflow, and --replace). Production
# (project "dayflow") also needs DAYFLOW_RESTORE_PRODUCTION=yes. Stop the relay first where it does
# not run as a container. The env file in the backup is not copied back: do that by hand.
set -euo pipefail

PROJECT="${DAYFLOW_PROJECT:-dayflow}"
TOOLS_IMAGE="${DAYFLOW_TOOLS_IMAGE:-alpine}"
dir="${1:?usage: messenger-restore.sh <backup-folder> --replace <project>}"
[[ "${2:-}" == "--replace" && "${3:-}" == "$PROJECT" ]] ||
  { echo "refused: add '--replace $PROJECT' to replace that project's data" >&2; exit 2; }
if [[ "$PROJECT" == "dayflow" && "${DAYFLOW_RESTORE_PRODUCTION:-}" != "yes" ]]; then
  echo "refused: 'dayflow' is production; set DAYFLOW_RESTORE_PRODUCTION=yes" >&2
  exit 2
fi
(cd "$dir" && sha256sum --quiet -c SHA256SUMS)

started=$SECONDS
docker stop "$PROJECT-synapse-1" >/dev/null
docker stop "$PROJECT-relay-1" >/dev/null 2>&1 || true

# --create drops and creates the database, and fails while anything is still connected.
docker exec -i "$PROJECT-postgres-1" sh -c \
  'pg_restore -U "$POSTGRES_USER" -d postgres --clean --create --if-exists --exit-on-error' < "$dir/relay.dump"
docker exec -i "$PROJECT-synapse-postgres-1" \
  pg_restore -U synapse -d postgres --clean --create --if-exists --exit-on-error < "$dir/synapse.dump"
docker run --rm -i -v "${PROJECT}_synapse_data:/data" "$TOOLS_IMAGE" \
  sh -c 'find /data -mindepth 1 -delete && tar -xz -C /data' < "$dir/synapse-data.tgz"

docker start "$PROJECT-synapse-1" >/dev/null
docker start "$PROJECT-relay-1" >/dev/null 2>&1 || echo "start the relay now" >&2
echo "restore took $((SECONDS - started)) s" >&2
