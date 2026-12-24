#!/usr/bin/env bash
set -euo pipefail
repo=KosenkovPro/CheKakDroidTrim
[[ $RUNNER_ENVIRONMENT == github-hosted && $RUNNER_OS == macOS && $GITHUB_REPOSITORY == "$repo" ]]
case "$(uname -m):$1" in
    arm64:aarch64|x86_64:x64) ;;
    *) exit 1 ;;
esac
work=$(mktemp -d "$RUNNER_TEMP/transition.XXXXXX")
for version in 1.6.1 1.7.0; do
    case "$version" in
        1.6.1) commit=387468e6fd052e31a3069793a4e9cd9b3595e4bc ;;
        1.7.0) commit=3713bf4378440edcea1da22a3c83b0c1b0dee3e7 ;;
    esac
    name="CheKakDroidTrim_${version}_$1.dmg"
    gh release download "v$version" --repo "$repo" --pattern "$name" --dir "$work"
    gh attestation verify "$work/$name" --repo "$repo" --source-ref refs/heads/main \
        --source-digest "$commit" --signer-workflow "$repo/.github/workflows/release.yml"
done
unset GH_TOKEN
app="$work/CheKakDroidTrim.app"
mount="$work/image"
for version in 1.6.1 1.7.0 1.6.1; do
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
