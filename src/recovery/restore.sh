#!/bin/sh
# CheKakDroidTrim emergency kit. Run with sh. No device writes without --apply and confirmation.
set -eu
serial='@SERIAL@'
profile='@USER@'
generation='@GENERATION@'
build='@BUILD@'
packages='@PACKAGES@'
mode=${1:-preview}
fail() { printf '%s\n' "$*" >&2; exit 1; }
[ "$#" -le 1 ] || fail "Usage: sh restore.sh [--apply]"
case "$mode" in preview|--apply) ;; *) fail "Usage: sh restore.sh [--apply]" ;; esac
command -v adb >/dev/null 2>&1 || fail "adb missing from PATH"
device() {
    reply=$(adb -s "$serial" "$@" </dev/null) || fail "ADB failed: $*"
    printf '%s\n' "$reply" | tr -d '\r'
}
check_target() {
    target=$(device get-state) || exit 1
    [ "$target" = device ] || fail "Device unavailable"
    actual=$(device shell getprop ro.build.fingerprint) || exit 1
    [ "$actual" = "$build" ] || fail "Build mismatch"
    users=$(device shell pm list users) || exit 1
    printf '%s\n' "$users" | grep -F "UserInfo{$profile:" >/dev/null || fail "Profile unavailable"
    identities=$(device shell dumpsys user) || exit 1
    printf '%s\n' "$identities" | awk -v id="$profile" -v expected="$generation" '
        { sub(/^[[:space:]]+/, "") }
        index($0, "UserInfo{" id ":") == 1 {
            rows++
            if (!sub(/^.*\}/, "")) exit 1
            for (i=1; i<=NF; i++) if ($i ~ /^serialNo=/) {
                fields++
                if ($i == "serialNo=" expected) matched++
            }
        }
        END { if (rows != 1 || fields != 1 || matched != 1) exit 1 }
    ' || fail "Profile identity unavailable or changed"
}
listed() {
    rows=$(device shell pm list packages -s "$@" --user "$profile" "$pkg") || exit 1
    printf '%s\n' "$rows" | awk -v id="package:$pkg" '
        /^package:[a-zA-Z0-9._-]+$/ { if ($0 == id) found=1; next }
        NF { bad=1 }
        END { if (bad) exit 1; print found ? 1 : 0 }
    ' || fail "Cannot read package state"
}
state() {
    all=$(listed -u) || exit 1
    installed=$(listed) || exit 1
    enabled=$(listed -e) || exit 1
    disabled=$(listed -d) || exit 1
    case "$all$installed$enabled$disabled" in
        1110) printf Enabled ;;
        1101) printf Disabled ;;
        1000) printf Uninstalled ;;
        *) fail "Unclear system package state: $pkg" ;;
    esac
}
check_target
printf 'Target %s #%s\nBuild %s\n' "$serial" "$profile" "$build"
for pkg in $packages; do
    current=$(state) || exit 1
    printf '%s %s -> Enabled\n' "$pkg" "$current"
done
[ "$mode" = --apply ] || { printf 'Preview only. To restore run sh restore.sh --apply\n'; exit 0; }
printf 'Type RESTORE %s #%s to enable the listed packages: ' "$serial" "$profile"
IFS= read -r answer || fail "Cancelled"
[ "$answer" = "RESTORE $serial #$profile" ] || fail "Cancelled"
for pkg in $packages; do
    check_target
    current=$(state) || exit 1
    if [ "$current" = Uninstalled ]; then
        check_target
        device shell pm install-existing --user "$profile" "$pkg"
        current=$(state) || exit 1
    fi
    if [ "$current" = Disabled ]; then
        check_target
        device shell pm enable --user "$profile" "$pkg"
    fi
    current=$(state) || exit 1
    [ "$current" = Enabled ] || fail "Restore not verified: $pkg"
    check_target
    printf 'Verified Enabled %s\n' "$pkg"
done
