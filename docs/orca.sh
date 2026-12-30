#!/usr/bin/env bash
set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
export NO_AT_BRIDGE=0 GTK_MODULES=atk-bridge
gsettings set org.gnome.desktop.interface toolkit-accessibility true
xdpyinfo | grep resolution
pulseaudio --start --exit-idle-time=-1
openbox >/dev/null 2>&1 &
log=$(mktemp)
orca --replace --debug-file="$log" &
pid=$!
trap 'kill "$pid" || true' EXIT
sleep 5
kill -0 "$pid"
node docs/test.cjs
sleep 2
tail -10 "$log" | cut -c1-220
grep -i 'speech output' "$log" | tail -25 || tail -8 "$log"
for label in 'Поиск по ID|Find ID' 'План группы|Group preview' 'Отмена|Cancel'; do
  grep -Ei "speech output.*($label)" "$log" >/dev/null
done
echo "PASS Orca speech events at $TRIM_ORCA_SCALE"
