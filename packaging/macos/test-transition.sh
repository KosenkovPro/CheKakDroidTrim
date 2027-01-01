#!/usr/bin/env bash
set -euo pipefail
repo=KosenkovPro/CheKakDroidTrim
[[ $RUNNER_ENVIRONMENT == github-hosted && $RUNNER_OS == macOS && $GITHUB_REPOSITORY == "$repo" ]]
case "$(uname -m):$1" in
    arm64:aarch64|x86_64:x64) ;;
    *) exit 1 ;;
esac
work=$(mktemp -d "$RUNNER_TEMP/transition.XXXXXX")
baseline=2.10.0
next=2.11.0
if [[ -n "${TRIM_CANDIDATE:-}" ]]; then baseline=2.11.0; next=2.12.0; fi
for version in "$baseline" "$next"; do
    case "$version" in
        2.10.0) commit=322cb5e5bb64202016c07728d574f77f1987e42e ;;
        2.11.0) commit=de71b9d25070430c33e11a47a5b854260d3a243d ;;
    esac
    name="CheKakDroidTrim_${version}_$1.dmg"
    if [[ "$version" == 2.12.0 ]]; then
            cp "$TRIM_CANDIDATE/$name" "$work/$name"
        else
            gh release download "v$version" --repo "$repo" --pattern "$name" --dir "$work"
    gh attestation verify "$work/$name" --repo "$repo" --source-ref refs/heads/main \
        --source-digest "$commit" --signer-workflow "$repo/.github/workflows/release.yml"
        fi
done
unset GH_TOKEN
app="$work/CheKakDroidTrim.app"
mount="$work/image"
for version in "$baseline" "$next" "$baseline"; do
    hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$work/CheKakDroidTrim_${version}_$1.dmg"
    trap 'hdiutil detach "$mount"' EXIT
    if [[ -d $app ]]; then mv "$app" "$work/previous-$version.app"; fi
    ditto "$mount/CheKakDroidTrim.app" "$app"
    hdiutil detach "$mount"
    trap - EXIT
    test "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$version"
    python3 -I "reference-$version/packaging/check-reference.py" "$app/Contents/MacOS/CheKakDroidTrim"
    echo "PASS $1 DMG $version"
done
