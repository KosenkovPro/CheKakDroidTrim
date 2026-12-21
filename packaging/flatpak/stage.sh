#!/usr/bin/env bash
set -euo pipefail
id=store.chekak.droidtrim
deb=$(realpath "$1")
dest=$(realpath "$2")
root=$(mktemp -d)
dpkg-deb -x "$deb" "$root"
test "$(dpkg-deb -f "$deb" Package)" = che-kak-droid-trim
test -x "$root/usr/bin/CheKakDroidTrim"
install -Dm755 "$root/usr/bin/CheKakDroidTrim" "$dest/libexec/CheKakDroidTrim"
install -Dm755 "$(dirname "$0")/launch.sh" "$dest/bin/CheKakDroidTrim"
if test -d "$root/usr/lib/CheKakDroidTrim/gstreamer-1.0"; then
  install -Dm755 "$root/usr/lib/CheKakDroidTrim/gstreamer-1.0/libgsttauriasset.so" "$dest/lib/gstreamer-1.0/libgsttauriasset.so"
fi
for size in 32x32 128x128 256x256@2; do
  install -Dm644 "$root/usr/share/icons/hicolor/$size/apps/CheKakDroidTrim.png" "$dest/share/icons/hicolor/$size/apps/$id.png"
done
desktop="$dest/share/applications/$id.desktop"
install -Dm644 "$root/usr/share/applications/CheKakDroidTrim.desktop" "$desktop"
sed -i "s/^Icon=CheKakDroidTrim$/Icon=$id/" "$desktop"
grep -Fx "Icon=$id" "$desktop"
grep -Fx 'Exec=CheKakDroidTrim' "$desktop"
cmp "$root/usr/bin/CheKakDroidTrim" "$dest/libexec/CheKakDroidTrim"
