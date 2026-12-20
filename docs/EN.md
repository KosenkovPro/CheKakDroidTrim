# CheKakDroidTrim 1.1

A desktop manager for Android system packages using ADB without root. Get a [release](https://github.com/KosenkovPro/CheKakDroidTrim/releases/latest) for Windows x64 or ARM64, Linux x64 or ARM64, or macOS Intel or Apple Silicon. On Windows the portable executable still uses the local application data directory. Windows requires WebView2.

![Application list](light.png)

## First connection

1. Install [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools). Allow USB debugging on a trusted computer and approve the Android prompt. Use Settings to select adb if needed. Enable English in Настройки. For wireless debugging open Center, pair using the Android pairing endpoint and six-digit code, then connect to the debugging endpoint. Ports may differ.
2. Check the serial and profile. New serials start read-only. Choose Center to change the mode with local approval. Safe mode allows disabling and restoring packages. Advanced enables removal for a user and optional data clearing. Expert allows overriding conflicting catalog ratings. Protected roles remain blocked. Roles may be unavailable on some devices.
3. Import UAD or UAD NG JSON under Settings or download their lists. Inspect a package and read both sources. A rating cannot guarantee compatibility with a specific firmware. A system package change may prevent Android from starting.
4. Save a snapshot, back up your data separately, and start with one nonessential app. Review every profile in the plan. Even hidden selected rows count. Stop cancels pending steps only. Sync after a disconnect.
5. In Center, use Trash to find disabled and removed apps. Open a row and choose Restore. Undo batch reverses verified state transitions when the current state still matches. Neither feature restores erased data. APK archival copies accessible files to the PC, including splits. To read labels, embedded PNG icons and compatibility metadata install SDK Build Tools and set ANDROID_HOME.

## Automation

Run with `--mcp` for JSON-RPC over stdio. Call status and sync before previewing changes. Local confirmation cannot be delegated to the client. A one-shot CLI invocation such as `CheKakDroidTrim --call status` also requires a desktop session. [Tool schemas](../mcp-tools.json) · [Examples](MCP.md).

## Distribution

Windows publisher signing and Apple notarization are unavailable. Verify SHA256SUMS.txt. The built-in installer expects GitHub CLI to verify the release workflow attestation. You can install releases manually. AppImage updates are manual. Test coverage is documented in [testing notes](TESTING.md).

## Version 1.3

47 MCP tools. Install Java 17+ and use Install JADX in Center (jadx_setup). Choose DEX → Java in a package card (decompile_dex). Sources (dex_sources) lists and reads local files. Use the issues filter or retry with simple or fallback mode when partial is true. Reconstructed code can be incomplete. Never execute it automatically. OEM in Center (oem_profile) reports firmware evidence, package hints and protected system roles. Run dex_scan for per-DEX tables, inheritance and namespace references. Use graph for catalog and Android library dependencies. package_links distinguishes libraries, visibility and permission requests. The latter two do not establish mandatory dependencies. install_apk now checks the SHA-256 of every installed APK including splits. To restore a removed system package from its latest local archive, install Java and Android SDK Build Tools and use install_apk in Advanced or Expert mode. Review the target and certificate. Package code is shared across profiles.
