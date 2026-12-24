#!/bin/sh
# CheKakDroidTrim emergency kit. Run with sh. No device writes without --apply and confirmation.
set -eu
serial='@SERIAL@'
profile='@USER@'
generation='@GENERATION@'
sdk='@SDK@'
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
profile_identity() {
    printf '%s\n' "$identities" | awk -v target="$profile" -v current="$active" -v saved="$generation" '
        function valid(n) { return n ~ /^(0|[1-9][0-9]*)$/ && n+0 <= 2147483647 }
        { sub(/^[[:space:]]+/, "") }
        /^UserInfo\{/ && /serialNo=/ {
            sub(/^UserInfo\{/, "")
            id=substr($0,1,index($0,":")-1)
            if (!valid(id) || id in ids || !sub(/^[0-9]+:.*:[0-9a-fA-F]+\}/, "")) exit 1
            if (index($0, "}")) exit 1
            fields=0
            for (i=1; i<=NF; i++) if ($i ~ /^serialNo=/) {
                fields++
                number=substr($i,10)
            }
            if (fields != 1 || !valid(number) || number in used) exit 1
            used[number]=1
            ids[id]=number
        }
        END {
            if (!valid(current) || !(target in ids) || !(current in ids) || ids[target] != saved) exit 1
            print current "/" ids[current]
        }
    '
}
check_target() {
    target=$(device get-state) || exit 1
    [ "$target" = device ] || fail "Device unavailable"
    actual=$(device shell getprop ro.build.fingerprint) || exit 1
    [ "$actual" = "$build" ] || fail "Build mismatch"
    actual_sdk=$(device shell getprop ro.build.version.sdk) || exit 1
    [ "$actual_sdk" = "$sdk" ] || fail "SDK mismatch"
    active=$(device shell am get-current-user) || exit 1
    case "$active" in ''|*[!0-9]*) fail "Foreground profile unavailable" ;; esac
    users=$(device shell pm list users) || exit 1
    printf '%s\n' "$users" | awk -v target="$profile" -v current="$active" '
        { sub(/^[[:space:]]+/, "") }
        index($0, "UserInfo{" target ":")==1 { t++ }
        index($0, "UserInfo{" current ":")==1 { c++ }
        END { if (t!=1 || c!=1) exit 1 }
    ' || fail "Profile unavailable"
    identities=$(device shell dumpsys user) || exit 1
    identity=$(profile_identity) || fail "Profile identity unavailable or changed"
    [ "$foreground" = "$identity" ] || [ -z "$foreground" ] || fail "Foreground profile changed"
    foreground="$identity"
}
listed() {
    rows=$(device shell pm list packages -s "$@" --user "$profile" "$pkg") || exit 1
    printf '%s\n' "$rows" | awk -v id="package:$pkg" '
        /^package:[a-zA-Z0-9._-]+$/ { if ($0 == id && ++found > 1) bad=1; next }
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
foreground=''
check_target
printf 'SDK %s, foreground profile/serial %s\n' "$sdk" "$foreground"
set --
printf 'Target %s #%s\nBuild %s\n' "$serial" "$profile" "$build"
for pkg in $packages; do
    current=$(state) || exit 1
    set -- "$@" "$current"
    printf '%s %s -> Enabled\n' "$pkg" "$current"
done
[ "$mode" = --apply ] || { printf 'Preview only. To restore run sh restore.sh --apply\n'; exit 0; }
printf 'Type RESTORE %s #%s to enable the listed packages: ' "$serial" "$profile"
IFS= read -r answer || fail "Cancelled"
[ "$answer" = "RESTORE $serial #$profile" ] || fail "Cancelled"
# A late change in the last package must block the first write too.
check_target
for pkg in $packages; do
    current=$(state) || exit 1
    [ "$current" = "$1" ] || fail "Package state changed: $pkg"
    shift
    set -- "$@" "$current"
done
for pkg in $packages; do
    check_target
    current=$(state) || exit 1
    [ "$current" = "$1" ] || fail "Package state changed: $pkg"
    shift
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
for pkg in $packages; do
    current=$(state) || exit 1
    [ "$current" = Enabled ] || fail "Final verification failed: $pkg"
done
check_target
printf 'Batch verified\n'
