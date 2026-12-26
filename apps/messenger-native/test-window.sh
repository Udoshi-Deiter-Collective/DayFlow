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
# Drag each edge and corner in steps so the top and left edges move during the drag.
failures=0
resize_check() {
    local name=$1 sx=$2 sy=$3 dx=$4 dy=$5
    local px=$((sx<0 ? 2 : sx>0 ? WIDTH-3 : WIDTH/2))
    local py=$((sy<0 ? 2 : sy>0 ? HEIGHT-3 : HEIGHT/2))
    local w=$((WIDTH+sx*dx)) h=$((HEIGHT+sy*dy))
    ((w>=740)) || w=740
    ((h>=540)) || h=540
    local left=$((X+(sx<0 ? WIDTH-w : 0))) top=$((Y+(sy<0 ? HEIGHT-h : 0)))
    xdotool mousemove --window "$id" "$px" "$py" sleep .15 mousedown 1 sleep .15
    for i in 1 2 3 4; do
        xdotool mousemove_relative -- "$((dx/4))" "$((dy/4))" sleep .1
    done
    xdotool mouseup 1 sleep .12 mousemove --window "$id" 360 210
    geometry "$name"
    if ((X!=left || Y!=top || WIDTH!=w || HEIGHT!=h)); then
        echo "Expected $left $top $w $h"
        failures=$((failures+1))
    fi
}
for side in 'west -1 0' 'east 1 0' 'north 0 -1' 'south 0 1' 'northwest -1 -1' 'northeast 1 -1' 'southwest -1 1' 'southeast 1 1'; do
    read -r name sx sy <<< "$side"
    resize_check "$name-expand" "$sx" "$sy" "$((sx*56))" "$((sy*48))"
    resize_check "$name-contract" "$sx" "$sy" "$((-sx*56))" "$((-sy*48))"
done
resize_check minimum 1 1 -620 -320
resize_check restore-size 1 1 540 280
((failures==0)) || { echo "$failures resize checks failed"; exit 1; }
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
