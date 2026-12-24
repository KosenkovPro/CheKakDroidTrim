#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/fedora.sh"
calls=$(mktemp)
trap 'rm -f -- "$calls"' EXIT
sleep() { :; }
docker() {
    [[ $1 == image && $2 == inspect && $3 == "$image" ]] || exit 80
    [[ $scenario == cached || ($scenario == recover && $(wc -l < "$calls") == 2) ]]
}
timeout() {
    [[ $1 == 90 && $2 == docker && $3 == pull && $4 == "$image" ]] || exit 81
    echo pull >> "$calls"
    case "$scenario" in
        recover) if [[ $(wc -l < "$calls") == 2 ]]; then return 0; fi ;;
        timeout) return 124 ;;
        denied) echo "access denied"; return 1 ;;
        invalid) return 0 ;;
    esac
    echo 'context deadline exceeded'
    return 1
}
for scenario in cached recover timeout denied invalid; do
    : > "$calls"
    if prepare_fedora 2>/dev/null; then result=0; else result=$?; fi
    case "$scenario:$result:$(wc -l < "$calls")" in
        cached:0:0|recover:0:2|timeout:124:4|denied:1:1|invalid:1:1) ;;
        *) echo "Unexpected pull result $scenario $result"; exit 1 ;;
    esac
done
echo 'PASS cached, recovered, exhausted, denied and missing Fedora images'
