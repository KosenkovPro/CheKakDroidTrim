#!/usr/bin/env bash
# Read-only package and reference data mounted into a disposable Fedora container.
set -euo pipefail
rpm_path=$(realpath "$1")
ref=$(mktemp -d)
trap 'rm -rf -- "$ref"' EXIT
mkdir "$ref/docs" "$ref/packaging"
cp docs/{MCP,EN}.md "$ref/docs/"
cp mcp-tools.json tauri.conf.json "$ref/"
cp packaging/check-reference.py "$ref/packaging/"
# Fedora 44 multi-architecture manifest shared by amd64 and arm64.
image=registry.fedoraproject.org/fedora@sha256:ce6443be3796094b617f566ca7e94c1e11b29e9ebc9942c60b269d31d87fef5b
docker run --rm -i -v "$rpm_path:/tmp/trim.rpm:ro" -v "$ref:/ref:ro" "$image" bash -seu <<'FEDORA'
set -o pipefail
name=$(rpm -qp --qf '%{NAME}' /tmp/trim.rpm)
test "$name" = che-kak-droid-trim
test "$(rpm -qp --qf '%{ARCH}' /tmp/trim.rpm)" = "$(uname -m)"
test ! -e /usr/bin/CheKakDroidTrim
dnf -y --setopt=install_weak_deps=False install /tmp/trim.rpm python3
test "$(rpm -q --qf '%{VERSION}' "$name")" = "$(rpm -qp --qf '%{VERSION}' /tmp/trim.rpm)"
rpm -V "$name"
python3 -I /ref/packaging/check-reference.py /usr/bin/CheKakDroidTrim
dnf -y --setopt=clean_requirements_on_remove=False remove "$name"
if rpm -q "$name"; then exit 1; fi
test ! -e /usr/bin/CheKakDroidTrim
echo "PASS Fedora RPM install, verify, reference CLI/MCP and removal on $(uname -m)"
FEDORA
