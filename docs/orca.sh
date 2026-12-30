#!/usr/bin/env bash
set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
export NO_AT_BRIDGE=0 GTK_MODULES=atk-bridge
gsettings set org.gnome.desktop.interface toolkit-accessibility true
xdpyinfo | grep resolution
openbox >/dev/null 2>&1 &
log=$(mktemp)
orca --replace --no-setup --debug-file="$log" &
pid=$!
trap 'kill "$pid" || true' EXIT
sleep 5
kill -0 "$pid"
node docs/test.cjs
grep -i 'speech output' "$log" | tail -25 || tail -8 "$log"
for label in 'Поиск по ID|Find ID' 'План группы|Group preview' 'Отмена|Cancel'; do
  grep -Ei "speech output.*($label)" "$log" >/dev/null
done
echo "PASS Orca speech events at $TRIM_ORCA_SCALE"
