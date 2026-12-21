#!/usr/bin/env bash
# Called by CI in an unprivileged Arch container with networking disabled.
set -euo pipefail
test "$(id -u)" != 0
for cpu in x86_64 aarch64; do
  work=$(mktemp -d)
  cd "$work"
  cp /in/*_PKGBUILD PKGBUILD
  cp /in/*.deb .
  cp /etc/makepkg.conf makepkg.conf
  printf '\nCARCH=%s\nCHOST=%s-pc-linux-gnu\n' "$cpu" "$cpu" >> makepkg.conf
  makepkg --config "$work/makepkg.conf" --nodeps --noconfirm
  packages=(*-"$cpu".pkg.tar.*)
  test -s "$packages"
  bsdtar -xOf "$packages" .PKGINFO | grep -Fx "arch = $cpu"
  bsdtar -xOf "$packages" usr/bin/CheKakDroidTrim > packaged
  if [[ $cpu == x86_64 ]]; then deb=(*amd64.deb); else deb=(*arm64.deb); fi
  ar p "$deb" data.tar.gz | tar -xzO usr/bin/CheKakDroidTrim | cmp - packaged
done
