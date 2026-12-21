#!/bin/sh
set -eu
# Use only the SDK explicitly provisioned inside this app's data directory.
export ANDROID_HOME="$XDG_DATA_HOME/android-sdk"
export PATH="$ANDROID_HOME/platform-tools:$XDG_DATA_HOME/jdk/bin:$PATH"
exec /app/libexec/CheKakDroidTrim "$@"
