#!/usr/bin/env bash
# Build the native Flatpak from the validated DEB without running maintainer scripts.
set -euo pipefail
id=store.chekak.droidtrim
runtime=50
deb=$(realpath "$1")
out=$(realpath "$2")
version=$(dpkg-deb -f "$deb" Version)
cpu=$(dpkg-deb -f "$deb" Architecture)
case "$(flatpak --default-arch):$cpu" in
    x86_64:amd64|aarch64:arm64) ;;
    *) echo "Unsupported CPU $cpu" >&2; exit 1 ;;
esac
work=$(mktemp -d)
bundle="$out/CheKakDroidTrim_${version}_$cpu.flatpak"
flatpak build-init "$work/app" "$id" org.gnome.Sdk org.gnome.Platform "$runtime"
bash "$(dirname "$0")/stage.sh" "$deb" "$work/app/files"
desktop-file-validate "$work/app/files/share/applications/$id.desktop"
flatpak build-finish --command=CheKakDroidTrim --share=network --share=ipc \
  --socket=wayland --socket=fallback-x11 --device=dri "$work/app"
stamp=()
if [[ -n ${SOURCE_DATE_EPOCH:-} ]] && grep -q -- '--timestamp' <<<"$(flatpak build-export --help)"; then
    stamp=("--timestamp=$(date -u -d "@$SOURCE_DATE_EPOCH" +%Y-%m-%dT%H:%M:%SZ)")
fi
flatpak build-export "${stamp[@]}" "$work/repo" "$work/app" stable
# OSTree commit time and static delta creation time are independent.
clock=()
if [[ -n ${SOURCE_DATE_EPOCH:-} ]]; then
    export TZ=UTC FAKETIME_DONT_FAKE_MONOTONIC=1
    clock=(faketime -f "$(date -u -d "@$SOURCE_DATE_EPOCH" '+%Y-%m-%d %H:%M:%S')")
fi
"${clock[@]}" flatpak build-bundle --runtime-repo=https://flathub.org/repo/flathub.flatpakrepo "$work/repo" "$bundle" "$id" stable
test -s "$bundle"
