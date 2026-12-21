#!/usr/bin/env bash
# Only source the recipe just generated from our own template.
set -euo pipefail
srcdir=$(realpath "$1")
out=$(realpath "$2")
recipe=("$out"/CheKakDroidTrim_*_PKGBUILD)
test "${#recipe[@]}" -eq 1
bash -n "$recipe"
source "$recipe"
for CARCH in x86_64 aarch64; do
  if [[ $CARCH == x86_64 ]]; then
    deb=$_x64
    digest=$sha256sums_x86_64
    source_url=$source_x86_64
  else
    deb=$_arm
    digest=$sha256sums_aarch64
    source_url=$source_aarch64
  fi
  test "$source_url" = "$url/releases/download/v$pkgver/$deb"
  echo "$digest  $srcdir/$deb" | sha256sum --check
  work=$(mktemp -d)
  pkgdir="$work/pkg"
  mkdir "$pkgdir"
  package
  dpkg-deb -x "$srcdir/$deb" "$work/reference"
  diff -qr "$pkgdir" "$work/reference"
  echo "Matched $CARCH package contents"
done
