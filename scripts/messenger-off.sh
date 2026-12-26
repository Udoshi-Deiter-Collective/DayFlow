#!/usr/bin/env bash
# The kill switch: stops Synapse (which no flag of the relay does) and turns the messenger off in
# the relay. No data is removed. Without --go it only says what it would do.
#
#   scripts/messenger-off.sh --env-file <path> [--go]
#
# DAYFLOW_PROJECT: Compose project (default dayflow). DAYFLOW_RELAY_RESTART: command that restarts
# the relay (default: sudo -A systemctl restart dayflow-relay).
set -euo pipefail

PROJECT="${DAYFLOW_PROJECT:-dayflow}"
RESTART="${DAYFLOW_RELAY_RESTART:-sudo -A systemctl restart dayflow-relay}"
[[ "${1:-}" == "--env-file" && -f "${2:-}" ]] || { echo "usage: messenger-off.sh --env-file <path> [--go]" >&2; exit 2; }
env_file="$2"

if [[ "${3:-}" != "--go" ]]; then
  echo "would stop $PROJECT-synapse-1 and $PROJECT-synapse-postgres-1"
  echo "would set DAYFLOW_MESSENGER_ENABLED=0 in $env_file and run: $RESTART"
  exit 0
fi

# Synapse first: this takes effect at once, whatever happens after it.
docker stop "$PROJECT-synapse-1" "$PROJECT-synapse-postgres-1" >/dev/null
if grep -q '^DAYFLOW_MESSENGER_ENABLED=' "$env_file"; then
  sed -i 's/^DAYFLOW_MESSENGER_ENABLED=.*/DAYFLOW_MESSENGER_ENABLED=0/' "$env_file"
else
  printf '\nDAYFLOW_MESSENGER_ENABLED=0\n' >> "$env_file"
fi
$RESTART
echo "messenger is off. To go on: set the flag to 1, docker start $PROJECT-synapse-postgres-1 $PROJECT-synapse-1, restart the relay"
