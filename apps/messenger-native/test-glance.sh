#!/usr/bin/env bash
# Glance in the demo, on a display of its own: run on Linux with Xvfb, xdotool and ImageMagick.
# Checks that a press on him opens his panel, that he answers, and that the header under him
# still takes presses. Leaves its pictures in the folder given second, for a look by eye.
set -euo pipefail
export BIN OUT
BIN=$(realpath "${1:-target/release/dayflow-native}")
OUT=$(realpath "${2:-$(mktemp -d)}")
unset WAYLAND_DISPLAY
export ICED_BACKEND=tiny-skia
xvfb-run -a -s '-screen 0 1400x900x24' bash -eu <<'CHECK'
"$BIN" --demo &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
sleep 3
id=$(xdotool search --name '^DayFlow Messenger$' | tail -1)
xdotool windowmove "$id" 0 0 windowfocus "$id" || true
sleep 1
shot() { import -window root "$OUT/$1.png"; }
# How many pixels of a part of the window differ between two pictures.
differ() { compare -metric AE -fuzz 6% "$OUT/$1.png[$3]" "$OUT/$2.png[$3]" null: 2>&1 | awk '{print int($1)}' || true; }
panel=340x600+930+100 list=300x500+10+250 header=400x70+300+4
shot idle
# He stands between the title and the search button of a window this wide.
xdotool mousemove 484 45 sleep .4 click 1 sleep 1
shot open
(( $(differ idle open $panel) > 8000 )) || { echo "A press on Glance did not open his panel"; exit 1; }
xdotool type --delay 30 'Hello Glance'
xdotool key Return sleep 1.2
shot reply
(( $(differ open reply $panel) > 2000 )) || { echo "Glance did not answer"; exit 1; }
xdotool key Escape sleep .6
shot closed
(( $(differ idle closed $panel) < 2000 )) || { echo "Escape did not close his panel"; exit 1; }
# The appearance button is under his layer, and so is the title bar.
xdotool mousemove 1101 44 sleep .3 click 1 sleep .8
shot light
(( $(differ closed light $list) > 50000 )) || { echo "The header did not take a press under Glance"; exit 1; }
xdotool mousemove 1101 44 click 1 sleep .5 mousemove 700 400
# G opens him too, away from a text field.
xdotool key g sleep .8
shot key
(( $(differ idle key $panel) > 8000 )) || { echo "G did not open his panel"; exit 1; }
# Typed into his own field, G is a letter, and Escape closes him.
xdotool key g sleep .4 key Escape sleep .6
shot away
(( $(differ idle away $panel) < 2000 )) || { echo "Escape did not close his panel after G"; exit 1; }
# Within a minute he sets off across the header. His body is far brighter than the stars, so
# count the bright pixels where he stands.
bright() { convert "$OUT/$1.png[70x70+449+4]" -colorspace Gray -threshold 70% -format '%[fx:int(mean*w*h)]' info:; }
(( $(bright away) > 250 )) || { echo "Glance is not standing where he should"; exit 1; }
left=0
for i in $(seq 1 120); do
    sleep .5
    shot walk
    if (( $(bright walk) < 60 )); then left=1; break; fi
done
(( left )) || { echo "Glance did not pace"; exit 1; }
xdotool windowsize "$id" 760 620 sleep 1.2
shot narrow
echo "Glance checks passed. Pictures in $OUT"
CHECK
