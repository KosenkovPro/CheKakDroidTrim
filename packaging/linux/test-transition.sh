#!/usr/bin/env bash
# Only for disposable GitHub runners. No Android access or GUI startup.
set -euo pipefail
repo=KosenkovPro/CheKakDroidTrim
[[ $RUNNER_ENVIRONMENT == github-hosted && $RUNNER_OS == Linux && $GITHUB_REPOSITORY == "$repo" ]]
cpu=$(dpkg --print-architecture)
[[ $cpu == "$1" && ! -e /usr/bin/CheKakDroidTrim ]]
work=$(mktemp -d)
baseline=2.13.0
next=3.0.0
if [[ -n "${TRIM_CANDIDATE:-}" ]]; then baseline=3.0.0; next=3.1.0; fi
for version in "$baseline" "$next"; do
    case "$version" in
        3.0.0) commit=f92e5639b5b9490a2e92029a27a3a42d8c7388b8 ;;
        2.13.0) commit=6ff2dbbc1c828a506746e5c668f0181bf8a84f5f ;;
    esac
    for suffix in "$cpu.deb" "$cpu.AppImage" "$(uname -m).rpm" "$cpu.flatpak"; do
        name="CheKakDroidTrim_${version}_$suffix"
        if [[ -n "${TRIM_CANDIDATE:-}" && "$version" == "$next" ]]; then
            cp "$TRIM_CANDIDATE/$name" "$work/$name"
        else
            gh release download "v$version" --repo "$repo" --pattern "$name" --dir "$work"
        gh attestation verify "$work/$name" --repo "$repo" --source-ref refs/heads/main \
            --source-digest "$commit" --signer-workflow "$repo/.github/workflows/release.yml"
        fi
    done
    mkdir -p "$work/$version/docs" "$work/$version/packaging"
    cp "reference-$version"/{tauri.conf.json,mcp-tools.json} "$work/$version/"
    cp "reference-$version"/docs/{MCP,EN}.md "$work/$version/docs/"
    cp "reference-$version/packaging/check-reference.py" "$work/$version/packaging/"
done
unset GH_TOKEN
sudo apt-get update
sudo apt-get install -y libfuse2
export XDG_DATA_HOME="$RUNNER_TEMP/trim-transition"
state="$XDG_DATA_HOME/store.chekak.droidtrim"
mkdir -p "$state/backups"
printf '{"fixture":true}' > "$state/backups/marker.json"
mode="$state/mode-$(printf emulator-5584 | sha256sum | cut -d' ' -f1)"
printf read > "$mode"
for version in "$baseline" "$next" "$baseline"; do
    base="$work/CheKakDroidTrim_${version}_$cpu"
    name=$(dpkg-deb -f "$base.deb" Package)
    sudo apt-get -y --allow-downgrades install "$base.deb"
    test "$(dpkg-query -W -f='${Version}' "$name")" = "$version"
    python3 -I "$work/$version/packaging/check-reference.py" /usr/bin/CheKakDroidTrim
    install -m 755 "$base.AppImage" "$RUNNER_TEMP/Trim.AppImage"
    python3 -I packaging/check-appimage.py "$RUNNER_TEMP/Trim.AppImage"
    python3 -I "$work/$version/packaging/check-reference.py" "$RUNNER_TEMP/Trim.AppImage"
    test "$(cat "$mode")" = read
    test "$(cat "$state/backups/marker.json")" = '{"fixture":true}'
    echo "PASS $cpu DEB and AppImage $version"
done
sudo apt-get remove -y "$name"
test ! -e /usr/bin/CheKakDroidTrim
source "$(dirname "$0")/fedora.sh"
prepare_fedora
docker run --pull=never --rm -i --env "baseline=$baseline" --env "next=$next" -v "$work:/input:ro" "$image" bash -seu <<'FEDORA'
set -o pipefail
test ! -e /usr/bin/CheKakDroidTrim
dnf -y install python3
operation=install
for version in "$baseline" "$next" "$baseline"; do
    file="/input/CheKakDroidTrim_${version}_$(uname -m).rpm"
    dnf -y --setopt=install_weak_deps=False "$operation" "$file"
    test "$(rpm -q --qf '%{VERSION}' che-kak-droid-trim)" = "$version"
    rpm -V che-kak-droid-trim
    python3 -I "/input/$version/packaging/check-reference.py" /usr/bin/CheKakDroidTrim
    echo "PASS $(uname -m) RPM $operation $version"
    if [[ $operation == install ]]; then operation=upgrade; else operation=downgrade; fi
done
FEDORA
sudo apt-get install -y flatpak dbus-x11
flatpak remote-add --user --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo
flatpak install --user --noninteractive --no-related flathub org.gnome.Platform//50
for version in "$baseline" "$next" "$baseline"; do
    flatpak install --user --noninteractive --no-deps --bundle "$work/CheKakDroidTrim_${version}_$cpu.flatpak"
    dbus-run-session -- python3 -I "$work/$version/packaging/check-reference.py" flatpak run --user store.chekak.droidtrim
    echo "PASS $cpu Flatpak $version"
done
