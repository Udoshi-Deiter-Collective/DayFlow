#!/usr/bin/env bash
# Run on Linux with Xvfb, Openbox, xdotool and xwininfo. Never uses the user's display.
set -euo pipefail
export BIN
BIN=$(realpath "${1:-target/release/dayflow-native}")
unset WAYLAND_DISPLAY
export ICED_BACKEND=tiny-skia
xvfb-run -a -s '-screen 0 1600x1000x24' bash -eu <<'CHECK'
openbox --sm-disable &
manager=$!
sleep .6
"$BIN" --demo &
pid=$!
trap 'kill "$pid" "$manager" 2>/dev/null || true' EXIT
sleep 2
id=$(xdotool search --name '^DayFlow Messenger$' | tail -1)
xprop -id "$id" WM_CLASS | grep -F '"dayflow-native"'
xprop -len 24 -id "$id" -f _NET_WM_ICON 32c _NET_WM_ICON | grep -F 'CARDINAL) = 512, 512,'
geometry() {
    sleep .8
    eval "$(xdotool getwindowgeometry --shell "$id")"
    echo "$1 $X $Y $WIDTH $HEIGHT"
}
geometry start
x0=$X
y0=$Y
xdotool mousemove --window "$id" 310 38 sleep .3 mousedown 1 sleep .3 mousemove_relative 12 8 sleep .3 mousemove_relative 48 32 sleep .5 mouseup 1
geometry drag
(( X > x0 && Y > y0 ))
xdotool mousemove --window "$id" $((WIDTH-2)) $((HEIGHT-2)) sleep .4 mousedown 1 sleep .3 mousemove_relative -- -125 -80 sleep .5 mouseup 1
geometry resize
(( WIDTH == 1155 && HEIGHT == 740 ))
xdotool mousemove --window "$id" $((WIDTH-75)) 42 sleep .3 click 1
geometry maximize
(( WIDTH == 1600 && HEIGHT == 1000 ))
xdotool mousemove --window "$id" $((WIDTH-75)) 42 sleep .3 click 1
geometry restore
(( WIDTH == 1155 && HEIGHT == 740 ))
xdotool mousemove --window "$id" 310 42 sleep .4 click --repeat 2 --delay 140 1
geometry double
(( WIDTH == 1600 && HEIGHT == 1000 ))
xdotool mousemove --window "$id" $((WIDTH-116)) 42 sleep .3 click 1
sleep .7
xwininfo -id "$id" | grep 'Map State: IsUnMapped'
xdotool windowmap "$id" windowactivate "$id"
geometry resume
xdotool mousemove --window "$id" $((WIDTH-34)) 42 sleep .3 click 1
sleep .9
if kill -0 "$pid" 2>/dev/null; then exit 1; fi
echo 'Closed'
CHECK
