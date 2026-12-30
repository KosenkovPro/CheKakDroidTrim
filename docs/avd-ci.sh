#!/usr/bin/env bash
# Each hosted runner owns exactly one disposable emulator. No physical target.
set -euo pipefail
[[ "$GITHUB_ACTIONS" = true && "$RUNNER_ENVIRONMENT" = github-hosted ]]
[[ "$TRIM_API" =~ ^(2[6-9]|3[0-7])$ ]]
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
export ANDROID_USER_HOME="$RUNNER_TEMP/trim-android"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
mkdir -p "$ANDROID_AVD_HOME"
serial=emulator-5592
name=TrimMatrix$TRIM_API
if [[ ${1:-} == install-apk ]]; then
  [[ "$TRIM_API" = 36 ]]
  serial=emulator-5584
  name=Api36
fi
adb start-server
test -z "$(adb devices | tail -n +2 | tr -d '[:space:]')"
sdkmanager --list > "$RUNNER_TEMP/images"
image=
for version in "$TRIM_API" "$TRIM_API.0"; do
  for tag in google_apis default; do
    for arch in x86_64 x86; do
      candidate="system-images;android-$version;$tag;$arch"
      if awk '{print $1}' "$RUNNER_TEMP/images" | grep -Fx "$candidate" >/dev/null; then
        image=$candidate
        break 3
      fi
    done
  done
done
if [[ -z "$image" ]]; then
  echo "::error::No emulator image found for API $TRIM_API"
  exit 1
fi
echo "Selected $image" | tee -a "$GITHUB_STEP_SUMMARY"
sdkmanager "$image"
echo no | avdmanager create avd --name "$name" --package "$image" --path "$ANDROID_AVD_HOME/$name.avd"
test -s "$ANDROID_AVD_HOME/$name.ini"
emulator -list-avds | grep -Fx "$name"
sudo chown "$(id -u)" /dev/kvm
test -w /dev/kvm
emulator -avd "$name" -port "${serial#emulator-}" -no-window -no-audio -no-snapshot -no-boot-anim \
  -gpu swiftshader_indirect -accel on -cores 2 -memory 2048 > "$RUNNER_TEMP/boot.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..150}; do
  if ! kill -0 "$pid" 2>/dev/null; then tail -60 "$RUNNER_TEMP/boot.log"; exit 1; fi
  if [[ "$(adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]]; then break; fi
  sleep 2
done
test "$(adb -s "$serial" shell getprop sys.boot_completed)" = 1
test "$(adb -s "$serial" shell getprop ro.kernel.qemu)" = 1
test "$(adb -s "$serial" shell getprop ro.build.version.sdk)" = "$TRIM_API"
sleep 10
if [[ ${1:-} == install-apk ]]; then
  adb -s "$serial" shell pm create-user TrimPrivacy | grep -Fx "Success: created user id 10"
  adb -s "$serial" shell pm list packages -s -e --user 10 com.android.egg | grep -Fx 'package:com.android.egg'
  export XDG_DATA_HOME="$(mktemp -d "$RUNNER_TEMP/trim-install.XXXXXXXX")"
  export TRIM_FULL_TEST="$serial" TRIM_HOSTED_INSTALL=1
  export TRIM_COVERAGE_EXE=/usr/bin/CheKakDroidTrim
  export GTK_MODULES=atk-bridge NO_AT_BRIDGE=0 LIBGL_ALWAYS_SOFTWARE=1
  # Place one synthetic file only on this newly created SDK emulator.
  test "$(adb -s "$serial" shell getprop ro.debuggable)" = 1
  adb -s "$serial" root
  adb -s "$serial" wait-for-device
  adb -s "$serial" shell 'test -d /data/user/0/com.android.egg && echo trim-fixture > /data/user/0/com.android.egg/trim-acceptance'
  test "$(adb -s "$serial" shell cat /data/user/0/com.android.egg/trim-acceptance)" = trim-fixture
  adb -s "$serial" unroot
  adb -s "$serial" wait-for-device
  test "$(adb -s "$serial" shell id -u)" = 2000
  export TRIM_FIXTURE=Api36-egg
  timeout 480 xvfb-run -a -s '-screen 0 1440x1000x24' dbus-run-session -- bash -ec '
    gsettings set org.gnome.desktop.interface toolkit-accessibility true
    /usr/bin/python3 -I -c "import pyatspi; pyatspi.Registry.getDesktop(0)"
    node docs/mcp-lab.cjs --install-only
  '
  adb -s "$serial" root
  adb -s "$serial" wait-for-device
  test "$(adb -s "$serial" shell id -u)" = 0
  adb -s "$serial" shell 'test -d /data/user/0/com.android.egg && test ! -e /data/user/0/com.android.egg/trim-acceptance'
  echo "PASS test data absent after clear, removal and APK restore"

else
  cargo test --locked -p trim-core --test avd -- --ignored --nocapture
fi
