#!/usr/bin/env bash
# Cargo runner for the disposable Linux account. Keep the user's keyring out of the test.
set -euo pipefail
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
export HOME="$sandbox" XDG_CONFIG_HOME="$sandbox/config" XDG_DATA_HOME="$sandbox/data"
export XDG_RUNTIME_DIR="$sandbox/run" DAYFLOW_TEST_KEYRING=yes
unset GNOME_KEYRING_CONTROL GNOME_KEYRING_PID DBUS_SESSION_BUS_ADDRESS
mkdir -m700 "$XDG_RUNTIME_DIR" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME"
dbus-run-session -- bash -eu -c '
    printf "temporary" | gnome-keyring-daemon --unlock --components=secrets >/dev/null
    exec "$@"
' -- "$@"
