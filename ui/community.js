const community = [
  {
    "build": "google/sdk_gphone64_x86_64/emu64xa:16/BE2A.250530.026.D1/13818094:user/release-keys",
    "model": "sdk_gphone64_x86_64",
    "package": "com.android.egg",
    "action": "disable-enable",
    "outcome": "restored",
    "evidence": "docs/mcp-lab.cjs",
    "environment": "Android Emulator",
    "locale": "en-US"
  },
  {
    "build": "google/sdk_gphone_x86/generic_x86:8.0.0/OSR1.170901.043/4456315:user/release-keys",
    "model": "Android SDK built for x86",
    "package": "com.android.egg",
    "action": "disable-enable",
    "outcome": "restored",
    "evidence": "core/src/tests.rs#oreo",
    "environment": "Android Emulator",
    "locale": "en-US"
  },
  {
    "build": "google/sdk_gphone16k_x86_64/emu64xa16k:17/CP21.260306.017.A1/15087165:user/dev-keys",
    "model": "sdk_gphone16k_x86_64",
    "package": "com.android.egg",
    "action": "disable-enable",
    "outcome": "restored",
    "evidence": "core/src/tests.rs#modern",
    "environment": "Android Emulator",
    "locale": "en-US"
  }
];
