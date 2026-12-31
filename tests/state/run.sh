#!/usr/bin/env bash
# DistroboxState.qml run headless under Quickshell, with fake podman, docker,
# distrobox and kill commands. One fresh shell per scenario.
#
#   tests/state/run.sh              every scenario
#   tests/state/run.sh basic ...    only these
set -uo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
work=$(mktemp -d) || exit 1
trap 'rm -rf "$work"' EXIT

scenarios=("$@")
if [ ${#scenarios[@]} -eq 0 ]; then
  scenarios=(basic engine-switch stale-homes home-recreated home-retry gap-upgrade gap-restart cancel-at-start
    stubborn kill-fails no-late-kill delete-same delete-replaced delete-no-id delete-engine-changed
    version-1 version-2 delete-refused create-taken-1 create-taken-2
    gone-start gone-restart gone-upgrade gone-upgrade-all comma-early comma-unknown
    steps-create steps-refused steps-all steps-cancel steps-cancel-all steps-gap steps-closed
    logs-lines logs-empty logs-fail logs-second logs-engine logs-stream logs-no-id
    erase-ok erase-link erase-swap erase-stays erase-fail erase-cancel erase-ask-cancel
    erase-query erase-shared erase-cancel-check erase-cancel-box erase-cancel-gone erase-kill
    convert-ok convert-own-home convert-changed convert-declined convert-fail convert-remade convert-unknown
    convert-cancel convert-cancel-check
    export-show export-app export-bin export-taken export-link export-swap export-gone export-cancel
    create-export-ok create-export-refused create-export-cancel create-export-cancel-start create-export-nostart create-export-blank create-export-cancel-end export-engine)
fi

mkdir -p "$work/config" "$work/run"
chmod 700 "$work/run"
cp "$root/Model.js" "$root/DistroboxState.qml" "$root/qmldir" "$here/shell.qml" "$work/config/"

REAL_KILL=$(type -P kill)
REAL_RM=$(type -P rm)
export ERASE_HOME="$work/boxes/dev"
export REAL_RM REAL_KILL FAKE_LOG="$work/log" QT_QPA_PLATFORM=offscreen
export BOX_ROOT="$work/box"
export FIXTURES="$root/tests/fixtures" HOME="$work" XDG_RUNTIME_DIR="$work/run" LC_ALL=C.UTF-8
unset WAYLAND_DISPLAY DISPLAY DBX_NON_INTERACTIVE
# The desktop passes its own to the bar. A box that gets it can end the session.
export NOTIFY_SOCKET="$work/notify"

failed=0
problem() { echo "  $1"; ok=0; }
ran() { [ "$(grep -cxF -- "$1" "$FAKE_LOG")" -eq "$2" ] || problem "expected $2 of: $1"; }
never() { ! grep -qE -- "$1" "$FAKE_LOG" || problem "must not run: $1"; }

for scenario in "${scenarios[@]}"; do
  ok=1
  : > "$FAKE_LOG"
  rm -rf "$work/boxes"
  mkdir -p "$ERASE_HOME/.cache"
  ln -s "$work/run" "$ERASE_HOME/link"
  touch "$work/run/precious"
  if [ "$scenario" = erase-link ]; then rm -rf "$ERASE_HOME"; ln -s "$work" "$ERASE_HOME"; fi
  if [[ $scenario == *export-* ]]; then
    rm -rf "$work/.local" "$BOX_ROOT"
    mkdir -p "$work/.local/bin" "$work/.local/share/applications" "$BOX_ROOT/usr/share/applications" "$BOX_ROOT/usr/bin"
    touch "$BOX_ROOT/usr/share/applications/org.demo.Viewer.desktop" "$BOX_ROOT/usr/bin/plain"
    printf 'x' > "$BOX_ROOT/usr/bin/env"; chmod +x "$BOX_ROOT/usr/bin/env"
    # The user's own, and another box's.
    echo mine > "$work/.local/bin/less"
    echo mine > "$work/.local/share/applications/org.demo.Viewer.desktop"
    sed 's/t1/t10/g' "$FIXTURES/distrobox-2.0.0/export-bin" > "$work/.local/bin/other"
    ln -s /nowhere "$work/.local/bin/link"
    (cd "$work/.local" && find . -type f -exec cksum {} +; readlink "$work/.local/bin/link") > "$work/before"
  fi
  out=$(SCENARIO=$scenario PATH="$here/bin:$PATH" timeout 20 qs -p "$work/config" 2>&1)
  code=$?
  [ $code -eq 0 ] || problem "qs exited with $code"
  grep -q 'RESULT pass' <<< "$out" || problem "$(grep -E 'RESULT|WARN|ERROR' <<< "$out" || echo "$out")"
  if grep -E 'TypeError|ReferenceError' <<< "$out"; then problem "script error above"; fi

  never '^LEAK '
  # What a link inside a home points to, and the user's own home.
  [ -e "$work/run/precious" ] && [ -d "$work/config" ] || problem "something outside the home was deleted"

  case "$scenario" in
  basic)
    ran "distrobox enter --name shared -T -- true" 1
    ran "distrobox stop --yes shared" 1
    ;;
  gap-upgrade)
    ran "distrobox upgrade bad-a" 2
    ran "distrobox upgrade z" 1
    ;;
  gap-restart)
    ran "distrobox stop --yes a" 1
    never '^distrobox enter --name a '
    ;;
  cancel-at-start) never '^distrobox upgrade z' ;;
  stubborn | kill-fails)
    child=$(sed -n 's/^child //p' "$FAKE_LOG")
    if [ -z "$child" ]; then problem "the stubborn command never ran"
    elif "$REAL_KILL" -0 "$child" 2> /dev/null; then
      problem "its child survived"
      "$REAL_KILL" -KILL "$child"
    fi
    ;;
  logs-engine)
    # Stopped by the switch, not by the shell's own end: a listing comes after.
    sed -n '/^log stopped/,$p' "$FAKE_LOG" | grep -q '^docker ps' || problem "the old engine's query ran on"
    ;;
  create-export-*)
    ran "distrobox create --yes --name t1 --image quay.io/a/b:1" 1
    case "$scenario" in
    create-export-ok)
      order=$(grep -oE '^(distrobox (create|enter --name t1 -T -- true)|distrobox-export --[a-z]+)' "$FAKE_LOG" | tr '\n' ';')
      [ "$order" = "distrobox create;distrobox enter --name t1 -T -- true;distrobox-export --app;distrobox-export --export;" ] || problem "order: $order" ;;
    create-export-nostart | create-export-cancel-start) never '^distrobox-export' ;;
    create-export-cancel-end) ;;
    *) never '^(distrobox enter|distrobox-export)' ;;
    esac
    [ "$(cat "$work/.local/bin/less")" = mine ] || problem "a file of the user's changed"
    ;;
  export-*)
    # Whatever happened, what was there before is still there as it was.
    (cd "$work/.local" && find . -type f -exec cksum {} +; readlink "$work/.local/bin/link") > "$work/after"
    [ "$scenario" = export-swap ] || [ -z "$(grep -vxFf "$work/after" "$work/before")" ] || problem "a file of the user's changed"
    case "$scenario" in
    export-app) ran "distrobox-export --app /usr/share/applications/org.demo.Viewer.desktop" 1; cmp -s "$work/before" "$work/after" || problem "something was left behind" ;;
    export-bin) ran "distrobox-export --export-path $work/.local/bin --bin /usr/bin/env" 1; ran "rm -- $work/.local/bin/env" 1 ;;
    export-swap) never '^rm '; [ "$(cat "$work/.local/bin/env")" = "mine now" ] || problem "the new file is gone" ;;
    *) never '^(distrobox-export|rm) ' ;;
    esac
    ;;
  convert-own-home | convert-changed | convert-cancel-check) never '^distrobox migrate' ;;
  convert-*) ran "distrobox migrate --yes dev" 1 ;;
  erase-ok)
    ran "distrobox rm --force dev" 1
    [ ! -e "$ERASE_HOME" ] || problem "the home is still there"
    ;;
  erase-link | erase-ask-cancel) never '^(distrobox )?rm ' ;;
  erase-cancel-check)
    never '^(distrobox )?rm '
    [ -d "$ERASE_HOME" ] || problem "the home is gone"
    ;;
  erase-swap | erase-stays | erase-query | erase-shared | erase-cancel-box | erase-cancel-gone)
    never '^rm '
    [ -d "$ERASE_HOME" ] || problem "the home is gone"
    ;;
  erase-fail | erase-cancel) ran "distrobox rm --force dev" 1 ;;
  no-late-kill) never '^kill -KILL' ;;
  delete-refused) ran "distrobox rm --force shared" 1 ;;
  create-taken-*) ran "distrobox create --yes --name t1 --image quay.io/a/b:1" 1 ;;
  gone-start) ran "distrobox enter --name gone -T -- true" 1 ;;
  gone-restart)
    ran "distrobox stop --yes gone" 1
    ran "distrobox enter --name gone -T -- true" 1
    ;;
  gone-upgrade) ran "distrobox upgrade gone" 1 ;;
  gone-upgrade-all)
    ran "distrobox upgrade gone" 1
    ran "distrobox upgrade z" 1
    ;;
  comma-early) never '^distrobox create' ;;
  comma-unknown) ran "distrobox create --yes --name t1 --image quay.io/a/b:1 --volume /a:/b:ro,z" 1 ;;
  delete-same) ran "distrobox rm --force shared" 1 ;;
  delete-replaced | delete-no-id) never '^distrobox rm' ;;
  delete-engine-changed) never '^distrobox rm|^[a-z]+ inspect .*--format \{\{\.Id\}\} ' ;;
  esac

  if [ $ok -eq 1 ]; then echo "pass $scenario"
  else
    echo "FAIL $scenario"
    failed=$((failed + 1))
  fi
done

[ $failed -eq 0 ]
