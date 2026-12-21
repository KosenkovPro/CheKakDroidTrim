#!/usr/bin/env bash
# Keep ENOSPC inside a private mount namespace. No host mounts or real archives.
set -euo pipefail
binary=$(realpath "$1")
mountpoint=$(mktemp -d)
trap 'rmdir "$mountpoint"' EXIT
unshare --user --map-root-user --mount --propagation private bash -seu -- "$binary" "$mountpoint" <<'LAB'
mount -t tmpfs -o size=1M,nosuid,nodev,noexec tmpfs "$2"
test "$(stat -f -c %T "$2")" = tmpfs
export TRIM_FAULT_DIR="$2"
unset TRIM_TEST_CHILD_STAGE
out=$(timeout 120 "$1" --ignored --exact transfer::faults::disk_full_and_interruption --nocapture)
echo "$out"
grep -Fq 'test result: ok. 1 passed' <<< "$out"
LAB
