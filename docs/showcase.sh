#!/usr/bin/env bash
# The short captioned video in docs/img/showcase.*.
#
#   docs/showcase.sh take DIR    record one take into DIR (take.mp4, cues)
#   docs/showcase.sh edit DIR    cut DIR/take.mp4 into DIR/showcase.mp4, and
#                                small.webp and small.mp4 for docs/img/showcase.*
#
# Take it on a disposable desktop only, after `docs/capture.sh --setup
# showcase`, on an empty workspace with do-not-disturb on (AGENTS.md).
# Every key names the surface it is for, and the take stops when something
# else has the focus.
set -euo pipefail

app="Calculator" box=demo-app new=demo-new
die() { echo "showcase: $*" >&2; exit 3; }

layer() { hyprctl layers -j | grep -q "\"$1\""; }
window() { [ "$(hyprctl activewindow -j | jq -r '.class // ""')" = "$1" ]; }
wait_for() { local n; for n in $(seq 100); do "$@" && return; sleep 0.1; done; die "never came: $*"; }
at_home() { [ "$(hyprctl activeworkspace -j | jq -r .id)" = "$workspace" ] || die "the workspace changed"; }

k() { at_home; layer nixarchy-distrobox-menu || die "no menu before: $*"; wtype "$@"; }
t() { k -d 90 "$1"; }
in_launcher() { at_home; layer "$launcher_layer" || die "no launcher before: $*"; wtype "$@"; }
in_app() { at_home; window org.gnome.Calculator || die "the app lost the focus before: $*"; wtype "$@"; }
# Only podman's own "no such container" (1): any other status is an engine error.
gone() { local rc=0; podman container exists "$new" || rc=$?; [ "$rc" = 1 ] && [ ! -e "$HOME/.local/share/distrobox/$new" ]; }
p() { sleep "$1"; }
status() { omarchy-shell nixarchy.distrobox.bar status; }
idle() {
  local n
  for n in $(seq 300); do [ "$(status | jq -r .mutating)" = false ] && return; sleep 0.5; done
  die "still busy"
}
sel() { k /; p 0.3; k -M ctrl a -m ctrl; t "$1"; p 0.4; k -k Down; p 0.6; }
close_menu() { local n; for n in 1 2 3 4; do layer nixarchy-distrobox-menu || return 0; k -k Escape; p 0.5; done; die "the menu stays open"; }
# cue SPEED CAPTION: from here on. The video shows the speed; 0 leaves the part out.
cue() { echo "$(date +%s.%N) $1 ${2:-}" >>"$cues"; }

# The app launcher that Super+Space opens: its command and its layer (hyprctl layers).
launcher_layer=${SHOWCASE_LAUNCHER_LAYER:-}
launcher() { bash -c "${SHOWCASE_LAUNCHER:?the command that opens the app launcher}"; }

act() {
  cue 2 "Every distrobox, one key away"
  omarchy-shell shell toggle nixarchy.distrobox '{}'; wait_for layer nixarchy-distrobox-menu
  p 1.5; k j; p 0.6; k j; p 0.6; k j; p 1

  cue 2 "A new box: a name, a distro, Enter"
  k c; p 1; t "$new"; p 0.4; k -k Tab; p 0.4; k -k Down; p 0.8; t ubu; p 0.9
  k -k Return; p 1; k -k Return; p 1.5
  cue 8 "A new box: a name, a distro, Enter"
  idle; podman container exists "$new" || die "the box was not made: $(status)"
  cue 2 "Created. The first start sets it up"
  p 1.5; k -k Escape; p 0.6; sel "$new"; k s; p 1.5
  cue 30 "The first start sets it up"
  idle; podman ps --format '{{.Names}}' | grep -qx "$new" || die "the box did not start: $(status)"
  p 1

  cue 2 "E: put a box's apps on your desktop"
  sel "$box"; k E; p 0.5; idle; p 1.5; k -k Return; p 0.5
  cue 4 "E: put a box's apps on your desktop"
  idle
  cue 2 "E: put a box's apps on your desktop"
  p 2; close_menu

  cue 2 "It is in your normal launcher"
  launcher; p 0.8; in_launcher -d 90 "$app"; p 1.8; in_launcher -k Return
  cue 4 "A Fedora app on NixOS"
  wait_for window org.gnome.Calculator
  cue 2 "A Fedora app on NixOS"
  p 1; in_app -d 200 "6*7"; in_app -k Return; p 2
  at_home; window org.gnome.Calculator || die "the app lost the focus"
  hyprctl dispatch 'hl.dsp.window.close()' >/dev/null; p 1

  cue 2 "Done with it? Delete the box, and its home too"
  omarchy-shell shell toggle nixarchy.distrobox '{}'; wait_for layer nixarchy-distrobox-menu
  # Cancel, Delete, Delete with home; then Cancel, Delete both.
  p 0.6; sel "$new"; k x; p 1.8; k -k Right; p 0.3; k -k Right; p 0.6; k -k Return; p 0.5; idle
  p 2.5; k -k Right; p 0.6; k -k Return; p 0.5
  cue 8 "Done with it? Delete the box, and its home too"
  idle
  cue 2 "Done with it? Delete the box, and its home too"
  p 1.8
  cue 0
}

take() {
  local dir=$1 rec rc=0
  gone || die "$new or its home is already there, or podman does not answer"
  mkdir -p "$dir"; cues="$dir/cues"; : >"$cues"
  workspace=$(hyprctl activeworkspace -j | jq -r .id)
  # A busy recorder can hold a key long enough for it to repeat.
  hyprctl eval 'hl.config({ input = { repeat_delay = 2000 } })' >/dev/null
  wf-recorder -y -D -r 30 -c libx264 -p crf=14 -p preset=ultrafast -f "$dir/take.mp4" >"$dir/rec.log" 2>&1 &
  rec=$!
  # The recorder says when its first frame is.
  sleep 2
  # Not `act || rc=$?`: that would switch errexit off inside it.
  act & wait $! || rc=$?
  sleep 1; date +%s.%N >"$dir/end"
  kill -INT "$rec"; wait "$rec" || [ $? = 130 ] || rc=1
  # Before any teardown, which would hide a delete that did not work.
  gone || { echo "showcase: $new or its home is still there, or podman does not answer" >&2; rc=1; }
  return "$rc"
}

edit() {
  local dir=$1 end start font i=0 list from speed text next n
  font=$(fc-match -f '%{file}' 'JetBrainsMono Nerd Font:bold')
  # The take ends when the recorder was told to stop.
  end=$(cat "$dir/end")
  start=$(awk -v e="$end" -v d="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$dir/take.mp4")" 'BEGIN { printf "%.3f", e - d }')
  list="$dir/parts.txt"; : >"$list"
  mapfile -t lines <"$dir/cues"
  # Four at a time: each encoder uses several cores.
  local pids=() pid
  for n in "${!lines[@]}"; do
    read -r from speed text <<<"${lines[$n]}"
    [ "$speed" != 0 ] || continue
    next=${lines[$((n + 1))]%% *}
    printf '%s' "$text" >"$dir/caption.$n"
    ffmpeg -v error -y -ss "$(awk -v a="$from" -v s="$start" 'BEGIN { print a - s }')" -to "$(awk -v a="$next" -v s="$start" 'BEGIN { print a - s }')" -i "$dir/take.mp4" \
      -vf "setpts=(PTS-STARTPTS)/$speed,fps=30,scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:-1:-1,drawtext=fontfile=$font:textfile=$dir/caption.$n:expansion=none:fontsize=46:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=22:x=(w-tw)/2:y=h-150,format=yuv420p,drawtext=fontfile=$font:text='${speed}x':fontsize=40:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=14:x=w-tw-40:y=h-th-40" \
      -an -c:v libx264 -crf 16 -preset fast "$dir/part.$n.mp4" &
    pids+=($!)
    if [ ${#pids[@]} = 4 ]; then for pid in "${pids[@]}"; do wait "$pid"; done; pids=(); fi
    echo "file 'part.$n.mp4'" >>"$list"
    i=$n
  done
  for pid in "${pids[@]}"; do wait "$pid"; done
  printf 'nixarchy.distrobox' >"$dir/card1"
  printf 'Distrobox for the Omarchy shell' >"$dir/card2"
  printf 'github.com/olafkfreund/nixarchy-distrobox' >"$dir/card3"
  ffmpeg -v error -y -sseof -0.2 -i "$dir/part.$i.mp4" -frames:v 1 "$dir/last.png"
  ffmpeg -v error -y -loop 1 -t 3 -i "$dir/last.png" \
    -vf "fps=30,gblur=sigma=40,eq=brightness=-0.25,drawtext=fontfile=$font:textfile=$dir/card1:fontsize=96:fontcolor=white:x=(w-tw)/2:y=390,drawtext=fontfile=$font:textfile=$dir/card2:fontsize=44:fontcolor=white@0.85:x=(w-tw)/2:y=530,drawtext=fontfile=$font:textfile=$dir/card3:fontsize=44:fontcolor=white:x=(w-tw)/2:y=640,format=yuv420p" \
    -c:v libx264 -crf 16 -preset fast "$dir/part.card.mp4"
  echo "file 'part.card.mp4'" >>"$list"
  ffmpeg -v error -y -f concat -i "$list" -c:v libx264 -crf 20 -preset slow -movflags +faststart "$dir/showcase.mp4"
  # What docs/img holds: small, since every install clones it.
  ffmpeg -v error -y -i "$dir/showcase.mp4" -vf "fps=8,scale=1100:-1:flags=lanczos" -c:v libwebp_anim -lossless 0 -quality 55 -compression_level 5 -loop 0 "$dir/small.webp"
  ffmpeg -v error -y -i "$dir/showcase.mp4" -vf scale=1280:-1 -c:v libx264 -crf 31 -preset veryslow -movflags +faststart "$dir/small.mp4"
  ffprobe -v error -show_entries stream=codec_name,width,height:format=duration,size -of csv=p=0 "$dir/showcase.mp4"
}

case "${1:-}" in
  take | edit) [ $# = 2 ] || die "$1 needs a directory"; "$1" "$2" ;;
  *) sed -n '4,6p' "$0" >&2; exit 2 ;;
esac
