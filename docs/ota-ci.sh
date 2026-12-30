#!/usr/bin/env bash
# No attached targets are allowed. The hosted runner creates exactly one VM.
set -euo pipefail
shopt -s inherit_errexit
[[ "$RUNNER_ENVIRONMENT" = github-hosted && "$GITHUB_REPOSITORY" = KosenkovPro/CheKakDroidTrim ]]
test -z "$(adb devices | tail -n +2 | tr -d '[:space:]')"
export HOME="$(mktemp -d "$RUNNER_TEMP/cuttlefish.XXXXXXXX")"
cd "$HOME"
id
target=aosp_cf_x86_64_only_phone-userdebug
zip=aosp_cf_x86_64_only_phone-ota-17174557.zip
cvd fetch --default_build="17087704/$target" --boot_build="17174557/$target{$zip}" --target_directory="$PWD"
test -s "$zip"
echo "4670da385fa34fc354bd45dbbd0e305d6f1209ca086d1ea5c33c583b2970d760  $zip" | sha256sum -c
unzip -p "$zip" META-INF/com/android/metadata | tee metadata
grep -qx 'ota-type=AB' metadata
grep -qx 'post-build-incremental=17174557' metadata
df -h .
trap 'grep -iE "failed|error|denied|exited|panic" cuttlefish/instances/cvd-1/logs/launcher.log | head -40 | cut -c1-300 || true; adb devices' ERR
bin/launch_cvd --daemon --report_anonymous_usage_stats=n --start_webrtc=false --gpu_mode=guest_swiftshader --enable_sandbox=false --cpus=2 --memory_mb=3072
serial=0.0.0.0:6520
adb connect "$serial"
ad() { adb -s "$serial" "$@"; }
boot() {
  for i in {1..120}; do
    if [[ "$(ad shell getprop sys.boot_completed 2>/dev/null)" = 1 ]]; then return; fi
    sleep 3
  done
  adb devices
  return 1
}
adb devices
boot
test "$(ad shell getprop ro.product.device)" = vsoc_x86_64_only
test "$(ad shell getprop ro.build.version.incremental)" = 17087704
ad root
ad wait-for-device
test "$(ad shell id -u)" = 0
owner() { ad shell dumpsys user | grep 'UserInfo{0:' | grep -oE 'serialNo=[0-9]+' | head -1; }
generation=$(owner)
test -n "$generation"
ad shell pm list packages -s -e --user 0 |grep -Fx package:com.android.egg
before=$(ad shell cat /proc/sys/kernel/random/boot_id)
slot=$(ad shell getprop ro.boot.slot_suffix)
ad shell getprop ro.build.fingerprint
ad shell pm list users
ad shell pm list packages -s -u --show-versioncode --user 0 >before.txt
ad shell pm disable-user --user 0 com.android.egg
ad shell pm list packages -d --user 0 |grep -Fx package:com.android.egg
call() {
  NO_AT_BRIDGE=1 GTK_A11Y=none timeout 120 xvfb-run -a dbus-run-session -- /usr/bin/CheKakDroidTrim --call "$1" "$2" --allow-tools "$1" >cli.txt || { head -c 300 cli.txt >&2; return 1; }
  head -c 300 cli.txt >&2
  python3 -c 'import json,sys
s=open("cli.txt").read().strip()
for i,line in enumerate(s.splitlines()):
    try: result=json.JSONDecoder().raw_decode(chr(10).join(s.splitlines()[i:]))[0]
    except ValueError: continue
    if isinstance(result,(dict,str)):
        print(json.dumps(result));sys.exit(0)
sys.exit(1)'
}
save() {
  local file
  file=$(call snapshot "$(jq -nc --arg serial "$serial" '{serial:$serial,action:"save"}')" | jq -er .)
  test -s "$file"
  jq -e '.meta.bootDigest and .meta.bootSlot and .meta.profileGenerations["0"] == 0' "$file" >&2
  basename "$file"
}
adb devices
first=$(save)
ad shell df -h /data
unzip -p "$zip" payload.bin >payload.bin
ad push payload.bin /data/ota_package/update.bin
ad shell chmod 0644 /data/ota_package/update.bin
ad shell restorecon /data/ota_package/update.bin
headers=$(unzip -p "$zip" payload_properties.txt)
test -n "$headers"
if grep -qvE '^[A-Z_]+=[A-Za-z0-9=/+]+$' <<<"$headers"; then exit 1; fi
timeout 900 adb -s "$serial" shell "update_engine_client --update --follow --payload=file:///data/ota_package/update.bin --headers='$headers'"
ad reboot
sleep 10
boot
test "$(ad shell getprop ro.build.version.incremental)" = 17174557
test "$(ad shell getprop ro.build.fingerprint)" = "$(sed -n 's/^post-build=//p' metadata)"
test "$(owner)" = "$generation"
echo "Profile $generation, slot $slot -> $(ad shell getprop ro.boot.slot_suffix)"
test "$before" != "$(ad shell cat /proc/sys/kernel/random/boot_id)"
test "$slot" != "$(ad shell getprop ro.boot.slot_suffix)"
ad shell pm list users
ad shell pm list packages -s -u --show-versioncode --user 0 >after.txt
for inventory in before.txt after.txt; do
  grep -E '^package:com\.android\.egg versionCode:[0-9]+$' "$inventory"
done
diff -u <(sort before.txt) <(sort after.txt) >versions.diff || test "$?" = 1
wc -l before.txt after.txt versions.diff
ad shell pm list packages -d --user 0 |grep -Fx package:com.android.egg
ad shell pm enable --user 0 com.android.egg
ad shell pm list packages -e --user 0 |grep -Fx package:com.android.egg
second=$(save)
ad shell pm disable-user --user 0 com.android.egg
third=$(save)
args=$(jq -nc --arg serial "$serial" --arg id "$first" --arg other "$second" --arg recovery "$third" '{serial:$serial,id:$id,other:$other,recovery:$recovery,user:0,transition:"ota"}')
call ota_report "$args" >report.json
jq '{transition,profileIdentity,firmwareChanged,reactivated,recovery}' report.json
jq -e '.transition.bootChanged and .transition.slotChanged and .firmwareChanged and (.transition.verified==false) and .profileIdentity=="matched" and any(.reactivated[]; .package=="com.android.egg") and any(.recovery.restored[]; .package=="com.android.egg")' report.json
ad shell pm enable --user 0 com.android.egg
echo PASS signed OTA 17087704 to 17174557
