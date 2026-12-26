#!/usr/bin/env bash
# Run against a private D-Bus session and ALSA's null PCM. No real input or output.
set -euo pipefail
cd "$(dirname "$0")"
binary=$(cargo test --locked --no-run --message-format=json | python3 -c 'import json,sys; print(next(t["executable"] for t in map(json.loads,sys.stdin) if t.get("executable") and t["target"]["name"]=="dayflow-native" and t["profile"]["test"]))')
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
export HOME="$sandbox" XDG_CONFIG_HOME="$sandbox/config" XDG_DATA_HOME="$sandbox/data"
export XDG_RUNTIME_DIR="$sandbox/run" ALSA_CONFIG_PATH="$sandbox/null.conf" DAYFLOW_VIRTUAL_DEVICES=yes
unset GNOME_KEYRING_CONTROL GNOME_KEYRING_PID DBUS_SESSION_BUS_ADDRESS DISPLAY WAYLAND_DISPLAY
mkdir -m700 "$XDG_RUNTIME_DIR" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME"
echo 'pcm.!default { type null }' >"$ALSA_CONFIG_PATH"
dbus-run-session -- bash -eu -c '
    printf "temporary" | gnome-keyring-daemon --unlock --components=secrets >/dev/null
    timeout 30 "$1" isolated_media_and_keyring --ignored
' -- "$binary"
