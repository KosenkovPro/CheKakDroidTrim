#!/usr/bin/env bash
# No attached targets are allowed. The hosted runner creates exactly one VM.
set -euo pipefail
[[ "$RUNNER_ENVIRONMENT" = github-hosted && "$GITHUB_REPOSITORY" = KosenkovPro/CheKakDroidTrim ]]
test -z "$(adb devices | tail -n +2 | tr -d '[:space:]')"
export HOME="$(mktemp -d "$RUNNER_TEMP/cuttlefish.XXXXXXXX")"
cd "$HOME"
id
target=aosp_cf_x86_64_only_phone-userdebug
zip=aosp_cf_x86_64_only_phone-ota-17174557.zip
cvd fetch --default_build="17087704/$target" --boot_build="17174557/$target{$zip}" --target_directory="$PWD"
test -s "$zip"
sha256sum "$zip"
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
before=$(ad shell cat /proc/sys/kernel/random/boot_id)
slot=$(ad shell getprop ro.boot.slot_suffix)
ad shell getprop ro.build.fingerprint
ad shell pm list users
ad shell pm list packages -s -u --show-versioncode --user 0 >before.txt
ad shell pm disable-user --user 0 com.android.egg
ad shell pm list packages -d --user 0 |grep -Fx package:com.android.egg
ad shell df -h /data
unzip -p "$zip" payload.bin >payload.bin
ad push payload.bin /data/ota_package/update.bin
ad shell chmod 0644 /data/ota_package/update.bin
ad shell restorecon /data/ota_package/update.bin
headers=$(unzip -p "$zip" payload_properties.txt)
[[ "$headers" =~ ^[A-Za-z0-9_=/+.$[:space:]-]+$ ]]
timeout 900 adb -s "$serial" shell "update_engine_client --update --follow --payload=file:///data/ota_package/update.bin --headers='$headers'"
ad reboot
sleep 10
boot
test "$(ad shell getprop ro.build.version.incremental)" = 17174557
test "$(ad shell getprop ro.build.fingerprint)" = "$(sed -n 's/^post-build=//p' metadata)"
test "$before" != "$(ad shell cat /proc/sys/kernel/random/boot_id)"
test "$slot" != "$(ad shell getprop ro.boot.slot_suffix)"
ad shell pm list users
ad shell pm list packages -s -u --show-versioncode --user 0 >after.txt
ad shell pm list packages -d --user 0 |grep -Fx package:com.android.egg
ad shell pm enable --user 0 com.android.egg
ad shell pm list packages -e --user 0 |grep -Fx package:com.android.egg
echo PASS signed OTA 17087704 to 17174557
