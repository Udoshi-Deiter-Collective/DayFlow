#!/usr/bin/env bash
# Exercise a real Wayland client on nested Weston. Keep input off the user’s display.
# Requires xvfb, xauth, weston (Ubuntu 24.04) and xdotool.
set -euo pipefail
export BIN
BIN=$(realpath "${1:-target/release/dayflow-native}")
export XDG_RUNTIME_DIR
XDG_RUNTIME_DIR=$(mktemp -d)
trap 'rm -rf "$XDG_RUNTIME_DIR"' EXIT
xvfb-run -a -s '-screen 0 1800x1200x24' bash -eu <<'CHECK'
export WAYLAND_DISPLAY=wayland-test ICED_BACKEND=tiny-skia XDG_SESSION_TYPE=wayland
export DBUS_SESSION_BUS_ADDRESS=unix:path=/nonexistent
cd "$XDG_RUNTIME_DIR"
failures=0
weston --backend=x11-backend.so --socket=wayland-test --width=1800 --height=1200 --idle-time=0 --use-pixman >weston.log 2>&1 &
wm=$!
sleep 2
kill -0 "$wm" || { tail -18 weston.log; exit 1; }
unset WINIT_UNIX_BACKEND
geometry() {
  xdotool mousemove 911 531 sleep .07 mousemove 920 540 sleep .2
  read -r cx cy < <(sed -nE 's/.*wl_pointer@[0-9]+\.motion\([0-9]+, ([0-9]+)\.[0-9]+, ([0-9]+)\..*/\1 \2/p' client.log|tail -1)
  X=$((920-cx)); Y=$((540-cy))
  read -r WIDTH HEIGHT < <(sed -nE 's/.*set_window_geometry\(0, 0, ([0-9]+), ([0-9]+)\).*/\1 \2/p' client.log|tail -1)
  echo "$1 $X $Y $WIDTH $HEIGHT"
}
for side in 'west -1 0' 'east 1 0' 'north 0 -1' 'south 0 1' 'northwest -1 -1' 'northeast 1 -1' 'southwest -1 1' 'southeast 1 1'; do
    read -r name sx sy <<< "$side"
    env -u DISPLAY WAYLAND_DEBUG=client "$BIN" --demo 2>client.log &
    pid=$!
    trap 'kill "$pid" "$wm" 2>/dev/null || true' EXIT
    sleep 1.5
    geometry "$name-start"
    startX=$X; startY=$Y
    for sign in 1 -1; do
        px=$((X+(sx<0 ? 2 : sx>0 ? WIDTH-3 : WIDTH/2)))
        py=$((Y+(sy<0 ? 2 : sy>0 ? HEIGHT-3 : HEIGHT/2)))
        xdotool mousemove "$px" "$py" sleep .2 mousedown 1 sleep .2
        for i in 1 2 3 4; do xdotool mousemove_relative -- "$((sign*sx*10))" "$((sign*sy*8))" sleep .12; done
        xdotool mouseup 1 sleep .35
        geometry "$name/$sign"
        change=$(((sign+1)/2)); if (( X != startX-(sx<0 ? change*40 : 0) || Y != startY-(sy<0 ? change*32 : 0) || WIDTH != 1280+change*sx*sx*40 || HEIGHT != 820+change*sy*sy*32 )); then echo "FAILED $name $sign"; failures=$((failures+1)); fi
    done
    kill "$pid"
    wait "$pid" || true
done
trap - EXIT
kill "$wm"
(( failures == 0 )) || { echo "$failures Wayland checks failed"; exit 1; }
echo 'All 16 Wayland resize checks passed'
CHECK
