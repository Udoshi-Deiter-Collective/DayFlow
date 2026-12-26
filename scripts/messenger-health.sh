#!/usr/bin/env bash
# Health, capacity and errors, without content: no message, name, address or log text is printed.
# Exit 1 if something needs a person.
#
#   scripts/messenger-health.sh [<backup-root>]
#
# DAYFLOW_PROJECT: Compose project (default dayflow). DAYFLOW_RELAY_URL: the relay, if it is to be
# asked (default none). DAYFLOW_DISK_LIMIT: percent of disk use that alerts (default 85).
set -uo pipefail

PROJECT="${DAYFLOW_PROJECT:-dayflow}"
DISK_LIMIT="${DAYFLOW_DISK_LIMIT:-85}"
bad=0
alert() { echo "ALERT $*"; bad=1; }

for service in postgres synapse-postgres synapse; do
  state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$PROJECT-$service-1" 2>/dev/null)"
  echo "$service: ${state:-missing}"
  [[ "$state" == running* && "$state" != *unhealthy* ]] || alert "$service is not running and healthy"
done
if [[ -n "${DAYFLOW_RELAY_URL:-}" ]]; then
  curl -fsS -m 5 -o /dev/null "$DAYFLOW_RELAY_URL/health" || alert "the relay does not answer"
fi

echo "database bytes (relay): $(docker exec "$PROJECT-postgres-1" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT pg_database_size(current_database())"')"
echo "database bytes (synapse): $(docker exec "$PROJECT-synapse-postgres-1" psql -U synapse -d synapse -Atc 'SELECT pg_database_size(current_database())')"
echo "synapse files (KB): $(docker exec "$PROJECT-synapse-1" du -sk /data 2>/dev/null | cut -f1)"
used="$(docker exec "$PROJECT-synapse-1" df -P /data 2>/dev/null | awk 'NR==2 {sub("%","",$5); print $5}')"
echo "disk used: ${used:-?}%"
[[ -n "$used" && "$used" -lt "$DISK_LIMIT" ]] || alert "disk use is at ${used:-unknown}%"

queues="$(docker exec "$PROJECT-postgres-1" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT messenger_health()"')" ||
  alert "the relay database does not answer"
echo "queues: ${queues:-unknown}"

# Counts by the part that logged, never the lines themselves.
errors="$(docker logs --since 1h "$PROJECT-synapse-1" 2>&1 |
  grep -oE ' - [A-Za-z0-9_.]+ - (ERROR|CRITICAL) - ' | awk '{print $2}' | sort | uniq -c)"
echo "synapse errors in the last hour, by logger:"
echo "${errors:- none}"
[[ -z "$errors" ]] || alert "synapse logged errors"

if [[ -n "${1:-}" ]]; then
  newest="$(find "$1" -name SHA256SUMS -mmin -1560 2>/dev/null | head -1)"
  [[ -n "$newest" ]] || alert "no backup in the last 26 hours"
fi
exit "$bad"
