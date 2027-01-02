# CheKakDroidTrim 3.1.0

The 3.1.0 knowledge base contains 1,000 distinct package IDs, including all 300 privacy registry entries. Search the knowledge base for a package, F-Droid, UAD-ng or CheKakPrivacyRegistry. In Privacy, choose All records and search for QUERY_ALL_PACKAGES, a reviewed version, an APK SHA-256 or a certificate fingerprint. F-Droid metadata describes specific builds. A manifest permission alone does not demonstrate collection or transmission. Local build identity is not verified by a package match.

Open Privacy, expand an installed app, set 5–1800 seconds and select Start observation. Exercise the app manually. The report separates Android AppOps access, rejection and active operations from per-UID byte deltas. Only unique application UIDs are supported. Missing measurements are unknown. Packet contents are never inspected. Remote IPs and ports are available only when connections is enabled. Saving observations is opt-in. The report can combine APK indicators and research with runtime events, each with a separate source. Use privacy_watch over MCP or CLI with serial, user, package, optional seconds (default 15) and language. Use includeScan for the combined report, additionalPackages for up to four more apps and saveSession to keep up to 30 local measurements per package and profile. Use action history, show or compare with session and otherSession. Reports support JSON, HTML and PDF.

The 3.1.0 knowledge base contains 1,000 distinct package IDs, including all 300 privacy registry entries. Search the knowledge base for a package, F-Droid, UAD-ng or CheKakPrivacyRegistry. In Privacy, choose All records and search for QUERY_ALL_PACKAGES, a reviewed version, an APK SHA-256 or a certificate fingerprint. F-Droid metadata describes specific builds. A manifest permission alone does not demonstrate collection or transmission. Local build identity is not verified by a package match.

Open Privacy, expand an installed app and choose Analyze APK and DEX. Alternatively, use Open APK or DEX to select a base with its splits or a single DEX. Run `CheKakDroidTrim --call privacy_scan '{"serial":"emulator-5584","user":0,"package":"com.android.egg","language":"en"}' --access inspect` or `CheKakDroidTrim --call privacy_file '{}'`. The same tools and arguments are available over MCP. The file picker requires local interaction. References, declarations and library namespaces do not establish execution or disclosure. The comparison uses historical topics, not a verified build match.

Open Privacy to compare installed apps locally with [CheKakPrivacyRegistry](https://github.com/KosenkovPro/CheKakPrivacyRegistry/blob/45cca3cbbbf97a942372eeae181189e353b9a924/registry.json). Search by package, product or publisher. Expand a record for dated evidence and sources. A shared publisher does not establish behavior. The registry does not verify installed binaries or change removal advice. Use the privacy_registry MCP tool or run `CheKakDroidTrim --call privacy_registry '{"language":"en","topic":"clients"}' --access inspect`. Include serial and user for a connected profile. The inventory includes installed third-party apps and is returned to the calling client.

## Earlier features

In 2.3.0, open Build and engine checks. Paste two single-target JSON reports from the Desktop release job summaries. The build_compare tool takes these JSON strings in left and right. Compare distinct run IDs for one commit and target. File equality does not authenticate the publisher. Use dex_engines_status to verify installed JARs without downloads or starting Java. Both tools support inspect via CLI and MCP.

In 2.2.0, the firmware comparison distinguishes build, boot and slot changes. Set transition to unknown, sdkImage or ota to record the operator's description. The comparison does not install firmware or prove how a build changed. With two snapshots, set recovery to a third snapshot ID or current to recheck changed states. Use ota_report in MCP and CLI. OEM detection now includes Polestar.

In 2.1.0, use the service availability preview in the analysis center or profile_dependencies with serviceQueries and exclude. Enter one consumer package and intent action per query, optionally followed by optional. This simulates exclusion using ADB visibility without changing packages. The DEX comparison now maps branches, handlers and effects to Smali offsets. With engines enabled it can show a recovered listing alongside raw output. Inline DEX is not executable Java. [Examples](MCP.md)

In 2.0.1, select 2–10 packages, open the privacy report and preview background restrictions or rollback. For CLI and MCP use privacy_profile with preset background, package and additionalPackages. Pass the group digest from preview to apply, or from preview_rollback to rollback. Confirm the full list locally. After interruption check every package before retrying. [Action templates](ACTIONS-2.0.1.md)

Since 1.7.0, `--mcp` starts the window and its 60-second startup timer on the first permitted tool call or task request. Initialization, ping, tool discovery, resources, prompts and access denials run without a WebView or Android access. Use `--access reference` to keep the entire session desktop-free.

A desktop manager for Android system packages using ADB without root. Get a [release](https://github.com/KosenkovPro/CheKakDroidTrim/releases/latest) for Windows x64 or ARM64, Linux x64 or ARM64, or macOS Intel or Apple Silicon. On Windows the portable executable still uses the local application data directory. Windows requires WebView2.

In 1.7.0, status timeout -32001 includes `error.data.lastStage`. Dispatched means no receipt was confirmed, Received means the page accepted the request, and Synced means it passed initial synchronization. On Windows, loss of WebView2 closes the app's own file picker before shutdown waits for pending operations. Commands already sent to Android are never replayed.

After local approval, reboot waits 12 seconds for Android to save package settings. You can cancel during the wait. The app rechecks the device, profiles and access mode before sending the command. Cancelling after dispatch only stops monitoring.

![Application list](light.png)

## First connection

1. Install [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools). Allow USB debugging on a trusted computer and approve the Android prompt. Use Settings to select adb if needed. Enable English in Настройки. For wireless debugging open Center, pair using the Android pairing endpoint and six-digit code, then connect to the debugging endpoint. Ports may differ.

   Prefer entering the pairing code in Center. The app writes it to adb over standard input. MCP clients see the code, and CLI arguments and shell history may expose it. Forget removes the saved address locally after confirmation. The pairing remains active.

   In Center, open Selection presets and choose List to inspect packages, load a selection or delete a preset. Replacing and deleting saved presets require confirmation. Loading replaces the current selection. The app checks the Android profile serial number against the last scan. A mismatch blocks loading. An unknown serial number or a legacy preset requires confirmation. These rules also apply to MCP and CLI.
2. Check the serial and profile. New serials start read-only. Choose Center to change the mode with local approval. Safe mode allows disabling and restoring packages. Advanced enables removal for a user and optional data clearing. Expert allows overriding conflicting catalog ratings. Protected roles remain blocked. Roles may be unavailable on some devices.
3. Import UAD or UAD NG JSON under Settings or download their lists. Inspect a package and read both sources. A rating cannot guarantee compatibility with a specific firmware. A system package change may prevent Android from starting.
4. Save a snapshot, back up your data separately, and start with one nonessential app. Review every profile in the plan. Even hidden selected rows count. Stop cancels pending steps only. Sync after a disconnect.
5. In Center, use Trash to find disabled and removed apps. Open a row and choose Restore. Undo batch reverses verified state transitions when the current state still matches. Neither feature restores erased data. APK archival copies accessible files to the PC, including splits. To read labels, embedded PNG icons and compatibility metadata install SDK Build Tools and set ANDROID_HOME.

## Automation

Run with `--mcp` for JSON-RPC over stdio. Call status and sync before previewing changes. Local confirmation cannot be delegated to the client. A one-shot CLI invocation such as `CheKakDroidTrim --call status` also requires a desktop session. [Tool schemas](../mcp-tools.json) · [Examples](MCP.md).

For package changes, call `preview` first. Review the commands, profile IDs and applicable targets. To require the same plan, send the same arguments to `apply` with the returned `digest` as `expectedDigest`. Pass explicit package IDs between CLI processes. A mismatch stops the operation before a prompt. The SHA-256 covers the request, resolved goals, build, profile identities, policy, archive choice, risk information and planned commands. It does not verify APK bytes. Removal and data clearing each require separate confirmation after the plan. Cancelling either prevents the ordinary batch from starting.

## Distribution

Windows publisher signing and Apple notarization are unavailable. Verify SHA256SUMS.txt. The built-in installer requires GitHub CLI on PATH to verify the public release workflow attestation. You can install releases manually. AppImage updates are manual. Test coverage is documented in [testing notes](TESTING.md).

## Highlights in 1.7

84 MCP tools, 23 task-enabled operations, dependency maps, impact previews, emergency recovery kits, encrypted versioned APK backups, reversible privacy controls, performance comparisons and DEX method views. On Windows, the app can rebuild a failed WebView2 window up to twice before it accepts commands. For other tools and tasks routed through the WebView, the app waits up to 30 seconds for receipt. Unaccepted calls expire with WebView delivery timeout (-32001, CLI exit 5) and cannot start later. Accepted work and confirmation dialogs have no delivery deadline. For status alone, the desktop bridge returns JSON-RPC error -32001 after 30 seconds without a response. CLI status exits with code 5 on that timeout. Late replies are discarded. A device change is never replayed automatically.

## Version 1.5

48 MCP tools. Quality now retries unresolved files with a higher type update limit. Use dex_sources with remaining=true, then index and variant=best to access diagnosticLines. Use the same variant and offset to jump to a diagnostic. The fallback variant shows raw instructions and is excluded from Java quality scoring. OEM audit covers 20 families and reports unavailable roles including always-on VPN, notification listeners, autofill and voice interaction. Choose DEX · Quality (decompile_dex with mode quality) to compare the original Java file with alternatives generated by adaptive retries. Use dex_sources with variant best or original and a file index. Fewer diagnostic markers do not guarantee correctness. OEM audit (oem_audit) checks partition properties and compares protected packages across profiles. Install Java 17+ and use Install JADX in Center (jadx_setup). Choose DEX → Java in a package card (decompile_dex). Sources (dex_sources) lists and reads local files. Use the issues filter or retry with simple or fallback mode when partial is true. Reconstructed code can be incomplete. Never execute it automatically. OEM in Center (oem_profile) reports firmware evidence, package hints and protected system roles. Run dex_scan for per-DEX tables, inheritance and namespace references. Use graph for catalog and Android library dependencies. package_links distinguishes libraries, visibility and permission requests. The latter two do not establish mandatory dependencies. install_apk now checks the SHA-256 of every installed APK including splits. To restore a removed system package from its latest local archive, install Java and Android SDK Build Tools and use install_apk in Advanced or Expert mode. Review the target and certificate. Package code is shared across profiles.

## Version 1.6.0

Choose Dependencies or Dependents on the package card. The read-only MCP tools and CLI commands `dependency_tree` and `dependency_paths` take a required `package` and optional `serial` and `user` matching the active profile. Each node has a distance and a parent pointing back toward the root along one shortest path. Evidence always points from consumer to provider. Cycles are strongly connected groups. The scope includes system packages in the profile, APK libraries, declared overlay targets and unverified catalog claims. Shared UIDs, optional libraries, permission requests and visibility are associations only. External APK library providers are listed separately. Missing links do not establish removal safety.

Open Dependency graph in Center or Graph on a package card. Pick a root and direction. Click a neighbor to explore the current traversal and expand the link label to inspect the evidence. Search covers all reachable IDs. Start here and the direction switch rerun the analysis from the selected node. The source switch reruns it from the original root.

For `dependency_tree` and `dependency_paths`, pass `node` to explore a reachable package, `query` to search IDs case-insensitively and `page` for a zero-based page. Set `declaredOnly` to true to exclude catalog claims before computing reachability and cycles. The `explorer.items` array contains up to eight neighbors or search matches. Each result includes direct evidence relative to the selected node in `edges`. The shortest `explorer.path` always runs from consumer to provider. The UI shows the first and last 40 entries of long paths and cycles. JSON retains all entries.

```powershell
CheKakDroidTrim --call dependency_paths '{"serial":"emulator-5584","user":0,"package":"android","declaredOnly":true,"query":"rro","page":0}'
```


### APK manifests and components

Open Manifest or Components on a package card, or call `apk_manifest` and `apk_components` through MCP or CLI with `package` and optional `serial` and `user`. Both read all APKs reported by PackageManager for the profile using temporary local copies. The native parser requires no aapt. Each entry in `parts` identifies its split (empty for base) and file SHA-256. The first command returns element trees with string attributes and unresolved resource IDs. The second returns component classes, intent filters, provider authorities and declarations including permissions, queries and libraries. Declared permissions and components may differ from actual grants and active states. The reader rejects inconsistent package names, versions, duplicate splits and changed path lists. Limits include 8 MiB per binary manifest, depth 64 and 16 MiB of compact JSON across parts. Signature verification is a separate archive operation.

### Removal forecast

Choose Removal impact on the package card or select packages and use Simulate removal, Check disable plan or Check removal plan in the control center. MCP and CLI expose `predict_impact` with `package`, `simulate_removal` with `packages`, and `validate_plan` with `packages` and `to` (Disabled or Uninstalled). Optional serial and user must match the current profile. These are read-only scenarios with no data clearing or force-stop. They temporarily copy all selected APKs and inspect up to 32 MiB of combined component reports.

The hypothetical after states include blocked targets. Check blocks, reasons, issues and manifestIssue. A blocked plan includes a policy restriction, protected package or invalid transition. Incomplete indicates missing evidence. Review still requires human assessment. None of these verdicts authorizes applying changes. Boot, notifications, sign-in, updates, camera and recovery are marked possible or unknown. Signals from package identity, roles and manifest declarations do not establish runtime failure. Only selected manifests and system package inventory are included. Visibility, provider queries and permissions are associations rather than transitive requirements.

### System services

Use System services in the control center or call `system_health` over MCP or CLI with optional serial and user matching the synchronized target. A fresh read checks boot completion, profile inventories, Package Manager, Activity Manager, input service, telephony if advertised, SystemUI process, home, settings and permission handlers, selected keyboard, crash indicators and ADB connectivity. Resolving enabled handlers does not test their entire functionality. The verdict prioritizes failed over unknown over ok. Telephony can be notApplicable. A disconnected previously selected device returns only a failed ADB check.

When successful package queries disagree, `system_health` includes an `inventory` entry for each affected `profile`. The four `counts` and the digits of each `conflicts` key follow the same order of known, installed, enabled and disabled packages. Each value counts packages with this pattern. For example, `1111` means both enabled and disabled, while `1100` means installed with neither state. The summary omits package names. Unless a check failed, one additional read records `recheck` as `consistent`, `conflicting`, `contextChanged` or `unavailable`. The initial verdict stands. Sync again before making changes. Checks during application and recovery never trigger this extra scan.

The crashLoop indicator samples up to 500 event buffer entries within 120 seconds of device time. Three or more crashes or ANRs of the same kind for one process trigger failed. One or two trigger unknown. An empty sample cannot rule out failures. Raw event messages are omitted from reports and diagnostic logs.

### Verified changes and emergency restore

In the control center use Verified disable or Verified removal for enabled system packages in one profile. For Emergency restore selection, enter the snapshot ID from the safe operation and select the previously enabled packages to recover.

Before and after each change, safe_apply checks the entire selection against the expected state for this step. If a package disappears or changes state unexpectedly, the operation stops and attempts to restore packages already touched. Check recovery results before retrying. Android does not lock the selection between checks.

When available, safe_apply records the Android enabled setting. Automatic rollback and emergency_restore try to restore default (0) on disabled packages using pm default-state. Explicit enable (1) differs from default. Already enabled packages keep their current setting. Check savedEnabled, finalEnabled and enabledSettingVerified in recovery.items. A mismatch or unreadable result for a known setting prevents complete=true even when verified=true. A null enabledSettingVerified means the original setting was unavailable, including for legacy snapshots. Standalone recovery kit scripts still use explicit enable.

Both MCP and CLI require explicit serial, user and a non-empty array of distinct packages. Use `safe_apply` with to=Disabled in safe mode or higher, or to=Uninstalled in advanced or expert mode. Use `emergency_restore` with snapshot set to the safe operation's snapshot filename on the same device, profile and firmware. Both commands require local confirmation and reject read-only mode.

The operation checks roles, command support and system health, saves a snapshot and APKs, verifies package identity, split signatures, version consistency, ABI, SDK and SHA-256, then trial-disables each package. Verification requires Java and Android SDK Build Tools including aapt and apksigner.jar. Installed APKs are checked again before each write. Removal requires another confirmation after the trial. Refusal, timeout or failure triggers an attempt to restore affected packages in reverse order. Keep the desktop app running. Check applied, error, steps, recovery.verified and recovery.health separately. Allow several minutes for larger plans.

Removal may delete app data. Recovery uses install-existing and enable, requires authorized ADB and available system code, and does not restore user data, permissions or AppOps. Archive installation is a separate operation with its own local confirmation. A successful check cannot guarantee a future boot. If the connection or desktop process is lost, reconnect, inspect package states and use the safe snapshot ID from the operation history.

### Profile APK dependencies

Use Selected APK links or Full profile APK links in the control center. MCP and CLI expose `profile_dependencies` with optional serial, user and a non-empty list of distinct system packages in packages. Omitting packages reads the entire system profile. APKs are copied temporarily, one package at a time. A full scan can take several minutes. Use cancel to stop.

Check issues for missing APKs, versions, incomplete DEX data and provider conflicts. PackageManager relationships and roles are reported alongside manifest queries, intent action candidates and exact DEX type descriptor matches. Definitions in any local split or DEX are excluded. Each package pair has counts and up to five example descriptors per ambiguity group. Multiple owners are identified within the scanned set. Shared libraries and obfuscation can produce coincidental matches. These signals do not establish class loader access, runtime use or safe removal. A changed inventory or version list requires a fresh scan.

## 1.7 development · DEX method browser

Install a full JDK 17+ and run `jadx_setup`. Choose DEX classes on a package card, or use MCP after sync or CLI `--call` with package, serial and user. Treat all output from APKs as untrusted.

- `dex_classes` lists definitions across APK parts. A row’s dex indexes parts and its part indexes files, both zero-based.
- `dex_methods` lists definitions, including methods without code. Supply run, dex and owner to narrow to one class. bodies counts definitions with code.
- `dex_compare` takes run, dex and the exact descriptor. It pairs Baksmali with a JADX excerpt from the selected DEX. quality reports unmapped, failed, stub, error or noMarkers. Marker absence cannot establish correctness. Each text has a truncation flag and a 120000 UTF-16 unit limit.
- `dex_references` takes the same selection and lists static method operands, matching inbound descriptors and outbound calls. pc counts 16-bit code units. Dynamic dispatch and reflection are outside this model.

The dex_compare field allocationThrows identifies adjacent new-instance and throw instructions in the original DEX. PCs are code-unit offsets and registers use absolute v numbers, including parameters. A null result requires a zero constant on all incoming paths tracked by the analysis. Unknown values stay unknown. See [flow analysis limits](DEX-ENGINES.md#allocation-flow).

Lists accept a case-insensitive query and return up to 80 rows. Pass next as offset with the same filters and run. Each call reads fresh temporary APKs. A change to the device, profile, package or ordered APK hashes invalidates run.

### Method variants and caching

From references use Find definitions, or pass target as descriptor with run to dex_methods. All matching definitions across DEX files appear separately. An external target may have none.

In dex_compare choose variant auto (default), restructure, simple or fallback. These are JADX modes. Fallback shows low-level instructions. Baksmali, DEX instruction count, 16-bit code units, registers and try blocks provide a common reference. Methods without code show the declaration. jadxErrors and inconsistent reflect JADX method diagnostics. The inconsistent quality flag has lower priority than stub or error.

A process-local cache holds up to 64 replies and 16 MiB of serialized data, skipping entries larger than 2 MiB. A cacheHit still requires fresh reads and matching APK hashes. Separate CLI invocations do not share memory. After a stale fingerprint error, sync again and start a fresh selection.

### APK signatures and resources

Choose APK signatures or APK resources on the package card. Both read-only actions need a full JDK 17+ and jadx_setup. For MCP use sync first, then pass the active serial, user and package. CLI accepts the same arguments with --call. Each request checks manifest identity across base and split APKs. A run binds device, user, package and ordered APK hashes. Inspect parts[].failure when complete is false.

- apk_certificates uses Android apksig from the pinned JAR. It reports verified embedded schemes v1 through v3.1, SHA-256 certificate and public key fingerprints, X.509 details, signing lineage when available and a separate source stamp. A false scheme flag does not imply absence. Detached v4 files are outside this check. allVerified covers every APK. sameSigners compares verified current signer sets and is null when verification is incomplete. This does not establish publisher identity or authorize installation.
- apk_resources reads resources.arsc up to 64 MiB per part. Filter by exact kind and case-insensitive query across IDs, raw names, types, configurations and decoded values. Use part, id and config to distinguish repeated names. kinds counts all entries before filtering. matches counts filtered entries. For the next 80 rows pass next as offset with the same run and filters. Values over 4096 UTF-16 units are marked truncated. Treat APK data as untrusted.

### Search, quality and Java ZIPs

Open Sources after decompilation. For MCP, sync and call dex_sources first. Supply package, the saved JADX run, serial and user to the following tools or use the same arguments with --call. Live DEX fingerprints and saved source run IDs have different meanings. The cached run may predate an app update.

- dex_search takes a case-sensitive single-line query up to 4096 UTF-8 bytes and variant best (default) or original. Files are limited to 64 MiB each. Each page contains the first hit in up to 50 files. Pass the hit’s index, variant and UTF-8 byte offset to dex_sources. To continue searching, use the top-level next as offset with unchanged filters.
- dex_quality_report shows selected variants, per-pass counts and unresolved files sorted by stubs and markers. Use next as offset. Passes can cover different files. Fallback contains low-level instructions. Counts do not establish Java correctness. For JADX stubs use Find DEX candidates or pass unresolved[].methodHints[].query to dex_methods with the same serial, user and package and with methodRun as run. Compare the owner and overload parameters with signature before passing dex, descriptor and run to dex_compare. A hint is a search suggestion. renamed indicates a JADX rename comment. line is one-based in the best source. Limits are eight hints and 8 MiB per file, 32 MiB per page. Check hintScanLimited for incomplete scans.
- dex_export writes a local ZIP under the app’s exports directory and returns its path, SHA-256, byte sizes and source entry count. Choose best, original or all. An optional index selects a complete file and also allows an available structured, simple, inference or fallback variant. The total source limit is 2 GiB. Identical archives are verified before reuse. manifest.json maps generated ZIP entry names to original paths, indices, variants, byte sizes and SHA-256. quality.json covers the full run even for single-file exports. Treat contents as untrusted. No upload is performed.

### Optional CFR and Vineflower comparison

Install JADX, CFR and Vineflower from the tools center or call dex_engines_setup with no arguments. A full JDK 17+ is required. Setup downloads missing components from GitHub Releases and verifies pinned SHA-256 hashes. See [engine sources, licenses and limits](DEX-ENGINES.md). Comparisons run locally after setup.

Pass package, run, dex and descriptor from dex_methods to dex_compare with engines=true, or click Compare with CFR and Vineflower in a method view. variant changes the JADX pass. Alternatives retain the original descriptor and an aliases map for display names. Conversion or engine failures leave the original JADX and Baksmali output available. The comparison uses one isolated method with its class fields. Each source is limited to 120000 UTF-16 units. The optional views do not modify saved JADX source ZIPs.

A parsed result means javac parsed one declaration or initializer without syntax errors or known stub markers. No type checking, execution or behavioral equivalence check is performed. Inspect syntaxErrors and up to 12 diagnostics. Other statuses include syntaxError, stub, unmapped, empty, truncated and failed.

## OEM catalog and evidence · 2.0 development

Open **OEM catalog** in the tools center, call `oem_catalog` with `{}` over MCP or run `CheKakDroidTrim --call oem_catalog "{}"`. The local catalog lists 37 families, brand aliases, firmware properties, package prefix hints and eight identity keys in priority order. A prefix alone cannot establish a critical role.

After sync, compare `oem_profile` with `oem_audit`. Both expose signals, missing and unreadable keys, recognized families and a basis. A single recognized source gives `single`. Agreement gives `consistent`. For `conflict`, inspect every signal before relying on the first match in family. A fallback based on scanned firmware properties gives `firmwareProperty`. Otherwise the result is `unknown`. These rules identify likely brands. [Emulator simulations](OEM-MATRIX.md) do not certify retail firmware.

## Firmware and OTA comparison

Save a snapshot before upgrading. Sync again after the update, select the same profile and open **Compare → Firmware and OTA**. Use snapshot filenames from the snapshot list. Supply the older ID first and the newer one second. In MCP call `ota_report` with optional serial, user, id and other. In PowerShell, `CheKakDroidTrim --call ota_report '{}'` compares the latest snapshot with the current scan. Both profiles must be complete. Automatic build change detection looks for a complete snapshot of the previous fingerprint and returns baselineMissing if none exists.

Inspect source, target, properties, versions, ratings and notices. A missing fingerprint yields firmwareChanged=null. Reactivated packages moved from Disabled or Uninstalled to Enabled. Added and missing entries describe inventory visibility. Differences cannot establish that an OTA was installed or caused these changes. The compatibility section matches local test records against the target fingerprint and any specified model and locale. Check the exact action and environment before relying on a record.

New snapshots store meta.firmware. The same firmware object in oem_profile and oem_audit includes independent [LineageOS](https://raw.githubusercontent.com/LineageOS/android_vendor_lineage/lineage-22.2/config/version.mk) and [crDroid](https://raw.githubusercontent.com/crdroidandroid/android_vendor_crDroid/15.0/config/version.mk) indicators. Multiple markers are retained. Missing markers cannot confirm a stock OS. Older snapshots may lack these properties.

## APK archive generations

Select **APK versions** on a package card or call `archive_versions` with package and optional serial and user. The newest generation appears first. The list checks structure and sizes. An unchecked generation still requires full verification. Pass its string archiveId to verify_apk or install_apk. Omitting archiveId selects the newest generation, even if invalid. The app never falls back to another generation after an error.

The `installContextAvailable` flag indicates whether the target profile, foreground user, SDK and build are known. An archive can still be checked without this context. Installation requires approval bound to the archive generation, device, build, foreground user and the target profile's ID, name and work status. The app checks these again after saving the snapshot, along with access and the removed package state. A profile change after installation begins leaves the outcome unverified. Run `sync` before further action.

APK installation also requires stable Android User Manager serial numbers for both the foreground and target profiles. Ambiguous, missing or changed numbers block installation. Snapshots record `meta.profileGenerations`. Safe apply, emergency restore and newly generated PowerShell and shell kits check the target profile serial. Stop and review the user if the number changes. Legacy snapshots without this map support emergency restore and new kits only for system user 0 with serial 0. Existing scripts remain unchanged.

Emergency restore and new kits require a numeric snapshot SDK matching the device. Safe apply and emergency restore recheck the SDK, build and both profile identities through rollback. If the foreground profile changes, review recovery.items and finalScanError, return to the original profile and sync again. Both standalone scripts compare package states with the preview and recheck all packages before reporting `Batch verified`. Earlier writes remain in effect if the script stops.

The `restore_selected` preview reports `profileIdentity` as `matched`, `replaced` or `unknown`. Only a match allows changes. A single mismatch or missing serial blocks the entire selected `rollback` batch. A legacy secondary user snapshot without a serial is preview-only. Each write in the apply sequence checks the profile serial against the one read at the beginning of that sequence.

```powershell
CheKakDroidTrim --call archive_versions '{"package":"com.android.egg"}'
CheKakDroidTrim --call verify_apk '{"package":"com.android.egg","archiveId":"1797811472484"}'
```

Replace the example ID with one returned locally. Restore requires explicit serial, user, package, advanced or expert access, an uninstalled system package, the same firmware, compatibility checks and local confirmation. The confirmation binds the generation and manifest. There is no forced version downgrade. App data is outside this backup.

In sha256-v1 each generation contains a manifest. Identical parts share a verified object within the same device, profile and package. Copy the entire package directory including objects. Damaging a shared object affects every referencing generation. reusedBytes counts bytes reused at backup time. Existing numbered APK backups remain readable without conversion.

## Selective state restore

Center defaults to undoing a batch in the current profile. Select **Undo across all batch profiles** for a broader preview. For compatibility, MCP and CLI `rollback` include all profiles when `user` is omitted. Pass the active user ID to scope list, preview and apply. Use the same explicit batch ID for preview and apply. Review skipped targets and check the profile numbers in the confirmation. Before writing, the app verifies every approved profile against the saved snapshot, verified history and current inventory. A later execution failure can still leave partial changes.

Select packages in the app list. In Center open **Selective restore → Snapshots and batches** and choose a source. Review the profile, package names, state transitions and warnings. **Restore as previewed** uses the original selection and prompts locally before making changes.

Use `restore_selected` through MCP or CLI. Supply serial, user, a nonempty array of unique packages, action and exactly one source. Use a snapshot filename from snapshot (list) or a string batch ID from rollback (list). Replace the example ID with a local filename.

```powershell
CheKakDroidTrim --call restore_selected '{"serial":"emulator-5584","user":0,"packages":["com.android.egg"],"snapshot":"before.json","action":"preview"}'
```

Review goals, unchanged, sameBuild and summary. If any target is blocked, the entire selection is blocked. To apply, use the same arguments with action=apply and pass the preview digest as expectedDigest to reject changes since preview. Local confirmation remains mandatory. Batch restores require a verified operation per package and the exact resulting state. Only the last 10,000 device batch entries are considered.
The selective restore digest binds the request, snapshot and profile identity. For pending changes it also covers the commands, risk assessment, access policy, archive and expert settings. Preview again after upgrading. The app separately rechecks the saved source before writing.

The app saves a fresh snapshot before execution and stops on the first failure. Earlier changes may persist. Check result and counts, then sync again. Restoring system package states may remove packages for the profile. It does not recover app data or replace APK versions.

## Standalone recovery kit

safe_apply saves the kit under recovery in local app data before the first disable operation and reports kit.folder. For an existing snapshot, select packages, enter its filename in Center → Recovery and choose **Create recovery kit**. Without a connected device, provide the original serial, profile number, snapshot ID and space-separated package names in Center.

Use the same recovery_kit tool in MCP or CLI. Replace the example snapshot ID with your filename.

```powershell
CheKakDroidTrim --call recovery_kit '{"serial":"emulator-5584","user":0,"snapshot":"before.json","packages":["com.android.egg"]}'
```

The response contains folder, manifest and sha256. Save the hashes separately and keep the directory intact. The kit contains plaintext identifiers. A complete saved profile is required. Only packages enabled in that snapshot qualify. A safe_apply snapshot additionally restricts recovery to its original target list.

Select **Verify kit** in the report or enter the original arguments and the kit directory name in Center. MCP and CLI accept the original recovery_kit arguments plus `verifyKit` set to the returned `kitId` (directory name only). Inspect mode requires this field. Verification uses the original snapshot, package order and current templates. It compares all five files, including SHA256SUMS, without running scripts or requiring Android. Check `verification.matchesCurrent` and `verification.mismatches`. A template update can also cause differences. Check the original snapshot and regenerate a mismatched kit before use. The expected hashes in `expectedSha256` do not authenticate the snapshot.

The scripts need an authorized adb on PATH and a working Package Manager. Run without arguments to preview. To apply, use -Apply in PowerShell or --apply in shell and confirm the exact device and profile. Check identity before reusing a network address or emulator port. The scripts verify each result and stop on failure. They cannot recover deleted data or a missing system APK. See the [standalone instructions](../src/recovery/README.md).

## Encrypted APK transfers

Use the control center or call archive_transfer via MCP or CLI. Even offline, specify the original serial, user and package. Example in PowerShell 7 with a sample generation ID

```powershell
CheKakDroidTrim --call archive_transfer '{"serial":"emulator-5584","user":0,"package":"com.android.egg","action":"export","archiveId":"1797811472484"}'
CheKakDroidTrim --call archive_transfer '{"serial":"emulator-5584","user":0,"package":"com.android.egg","action":"import"}'
```

Export returns path and transferId. Copy the .tar.age file from transfers to another computer and select it locally on import, or supply transferId to reuse a local export. Both commands require a graphical session for the passphrase. Confirm it twice on export and keep it separately. The app cannot recover it. The tool rejects passwords and arbitrary paths in arguments.

Only the exported file is encrypted. Local storage and temporary verification files contain plaintext APKs. Backups exclude app data. Verification requires aapt, Java and apksigner.jar. CheKakDroidTrim-1 supports a manifest up to 1 MiB and up to 1024 APKs totaling 16 GiB. Import checks the original device, profile, package, part list, SHA-256, versions and signatures before creating a local generation. Installation and Android compatibility checks are separate.

The first import records the encrypted file’s SHA-256 alongside the new generation. If a reply is lost, retry the same file with the same target and passphrase. Renaming it is fine. After verifying the passphrase, signatures and stored parts, the app returns the original archiveId, replayed=true and transferSha256. Damaged parts cause an error. A new export has a different hash and creates another generation when imported. Older imports without import.sha256 cannot be identified as retries.

If writing to stdout fails, the MCP or CLI process requests cancellation and exits with code 3. Changes may already have been committed. Check the result before retrying any other operation that changes state.

## Checking external APKs

Open **APK split requirements** to inspect declared dependencies, required types and provided types. The `splitRules` array appears at the top level for `verify_apk` and `install_apk`, under `verification` for transfers and single sets, and under each variant's `verification` for indexed APKS. An empty split ID denotes the base APK. The check rejects missing dependencies, cycles, a standalone base requiring splits and unmet type requirements. APKS preview repeats the check after device filtering. An incomplete subset returns `incomplete-split-set` without paths. A rule mapping error returns `invalid-split-rules`.

Open External archive check in the control center or run `CheKakDroidTrim --call inspect_archive '{}'`. The MCP tool accepts an optional serial. A graphical session is required for local file selection. Select one APK, multiple APKs from a single split set in any order, or one unencrypted APKS, APKM or XAPK ZIP.

The checker identifies the base from the binary manifest, checks split names, uses-split and configForSplit references, package and version consistency, verifies signatures and compares signers. It reports names, sizes, SHA-256 digests, certificates and ABIs. It uses aapt, Java and apksigner.jar offline. Temporary files are cleaned up on normal return. No installation or backup enrollment occurs.

Expand Modules from unsigned index for each indexed APKS variant. The CLI and MCP inspect_archive result includes variants[].modules[] and files[].module. Each module lists its declared delivery mode, instant flag, direct dependencies and known conditions (SDK minima and alternatives, required features and versions, country inclusion or exclusion, device groups). The base is an implicit prerequisite of every feature. Missing dependencies, cycles, duplicate module names and malformed known conditions cause rejection. The index is unsigned. Conditions may contain unsupported fields. Without a serial this is an offline report.

To preview initial delivery, choose Match APKS to device or pass {"serial":"emulator-5584"} to inspect_archive via CLI or MCP. Read-only ADB queries supply SDK, locales, features, ordered ABIs and display density. The preview uses the first supported ABI in deviceAbis and compares density alternatives against densityDpi, preferring a display override to the physical density. When these differ, selection.physicalDisplay also contains the preview at physical density. This allows comparison with device specifications that ignore Android's override. The selection object lists candidate paths for one SDK variant, matching language splits and eligible install-time modules. On-demand, instant and fast-follow modules are excluded. For multi-ABI groups all members must be supported. The preview ranks eligible combinations using bundletool architecture order. For texture targeting it reads OpenGL ES capabilities with am get-config --device and reports textureFormats in preference order. A fallback split cannot override incompatible explicit texture targets. In that case the result carries the reason texture-mismatch. Missing graphics data, unsupported dimensions, ambiguous variants and unresolved country or group conditions return status unknown. A preview is based on an unsigned index and cannot establish installability. No APK is installed.

To simulate module delivery, enter the user country and comma-separated device groups in the form or pass the same values through CLI or MCP. Example for PowerShell

```powershell
CheKakDroidTrim --call inspect_archive '{"serial":"emulator-5584","country":"DE","deviceGroups":["phone","watch"]}'
```

The country must have two ASCII letters. Only the format is checked. Neither Android language nor IP is used to infer the country. Provide up to 64 unique case-sensitive group names of 1–128 ASCII letters, digits, dots, underscores or hyphens. Blank fields leave conditions unknown. Enter `[]` for no groups. The report separates these inputs in `selection.scenario`. Any one matching group satisfies the group constraint. Country inclusion or exclusion and other module conditions also apply. Missing information that affects the outcome yields `unknown`. This preview makes no store account queries and installs nothing.

Limits across the entire archive are 1024 APKs, 16 GiB and 8192 ZIP entries. An APKS with a root toc.pb up to 512 KiB can contain up to 128 variants. Each variant contains one standalone APK or one set with a single base. Each path must occur in exactly one variant. Packages and split IDs are cross-checked against manifests. Versions and signer sets must match across variants. Unsupported or malformed indexes fail verification. Unindexed APKS, APKM and XAPK accept one set only.

The variants array contains number, standalone, count and verification. Each indexed file has variant and declaredSplit. With multiple variants the top-level verification includes only shared version and signer information. Unverified attachments count as skipped. Indexed XAPK expansions are handled separately. The index is a grouping aid. The checker does not authenticate the index, establish publisher trust, choose device targeting or verify completeness for a particular device.

## Privacy report

After sync, open a package and select Privacy report. MCP privacy_report requires package. Optional serial and user must match the selected device and profile. PowerShell 7 example

```powershell
CheKakDroidTrim --call privacy_report '{"serial":"emulator-5584","user":0,"package":"com.android.vending"}'
```

This read-only inspection temporarily copies the APKs, checks the package paths again and does not contact the hosts it finds.

- parts lists per-APK hashes, requested permissions, boot and package replacement filters, manifest intent hosts, SDK namespace hints and HTTP(S) or WS(S) hosts from DEX strings. Only the host is retained from URLs. The limit is 512 hosts per APK. skippedStrings counts oversized strings and entries skipped at the cap. Dynamic URLs, native code and network traffic are outside this scan. Startup filters do not prove execution.
- android.permissions separates install permissions from runtime grants for the selected profile, excluding the hidden system copy. android.appOps.modes lists policy modes. uidPrefix marks an explicit Uid mode prefix. events lists Android access and rejection records with relative times as reported at observedAt. A recorded access does not establish a data transfer.
- issues lists unavailable sources. unparsed counts unrecognized AppOps fields. An empty event list cannot rule out access. Review potentially sensitive hosts and activity records before sharing.

## Restricting and restoring access

In the `privacy_profile` plan and result, `identity.profileGeneration` holds the Android user serial. Both the confirmation and the saved permission or AppOps state include this number. A new profile cannot inherit rollback permissions from a previous user with the same ID. Legacy records without a serial support automatic rollback only for system user 0. Review other users' current permissions in Android settings.
The digest binds the exact Android command (`command`) and access policy (`policy`). Preview again after a policy change. The app rechecks the policy and Android build fingerprint before writing and rejects ambiguous package identities or UIDs.

Open the privacy report and select Preview or Preview rollback. MCP and CLI expose privacy_profile. Specify serial, user, package, preset and action for the active device and profile. PowerShell 7 example

```powershell
CheKakDroidTrim --call privacy_profile '{"serial":"emulator-5584","user":0,"package":"com.android.egg","preset":"background","action":"preview"}'
```

Presets are background (RUN_ANY_IN_BACKGROUND), camera (CAMERA), microphone (RECORD_AUDIO), contacts (READ_CONTACTS) and notifications (POST_NOTIFICATIONS).

- Use preview then apply to restrict a single setting. Use preview_rollback then rollback to restore saved access. Supply the corresponding preview digest with either write to pin that plan. Writes require advanced or expert access and local confirmation in a graphical session. The app checks the plan again after confirmation and verifies the resulting value.
- Restrictions require an enabled package with an unshared UID and confirmed version and state. Critical packages, protected roles, fixed grants and ambiguous modes are excluded. Background rollback sets allow explicitly even if the original allow was implicit. The restriction cannot prevent every kind of background work.
- The app saves the original value locally before writing. Restoration checks the build, UID, version, update time, flags and expected state. A successful rollback removes the saved entry. After interruption or disconnection check the live state and preview rollback before acting. An interrupted attempt can leave a baseline on disk. Confirm that restoring access is appropriate. Revocation can stop the app. A rollback cannot recover missed notifications, tasks or process state.

## Device performance

After sync, choose the sample count and minimum interval in the control center and select Record series. Repeat under comparable load after your change. In Measurement history select the baseline and choose Compare as after on the later run. Open a single run to view graphs.

Use Enter or Space on “All readings” below a chart to view the sample number, time, value and any gap reason. In MCP and CLI, use `performance` with `action=show` and the series ID. Sample numbers start at 1 in the order of `samples`. Each item carries the timestamp in `at` and readings in `metrics`.

For each sample, `performance` returns `counterIssues` with reasons for missing `cpuPct`, `rxKiBs` or `txKiBs`. An empty object means all three were measured. Older recordings may omit the field. The charts group gaps by reason and show sample numbers starting at 1.

The codes are `denied` (permission), `unavailable` (read failed or no usable source), `malformed` (unexpected format), `counterReset` (a counter decreased), `noTicks` (no CPU ticks), `interfacesChanged` (network interfaces changed), `badInterval` (no elapsed time) and `overflow` (sum too large). Each source resumes independently after two consecutive valid readings. A measured rate of zero counts toward the median.

MCP and CLI use performance with the active device serial. PowerShell 7 examples

```powershell
CheKakDroidTrim --call performance '{"serial":"emulator-5584","action":"record","samples":5,"intervalMs":2000}'
CheKakDroidTrim --call performance '{"serial":"emulator-5584","action":"record","package":"com.android.vending","user":0,"samples":3,"intervalMs":1000}'
CheKakDroidTrim --call performance '{"serial":"emulator-5584","action":"history"}'
```

- In 2.0 each metric includes missing and a nearest-rank p95 for at least 20 valid samples. Comparisons flag partial data and report changePercent only for a positive baseline. The application UID and profile generation are checked after every application sample.
- record accepts 2–120 samples and 1000–30000 ms, defaulting to 5 and 2000. Actual elapsedMs includes ADB overhead. Cancelling during collection discards the partial series.
- Enter a package in the active profile's measurement form or pass package and user together to record. A unique unprivileged UID is required. Four additional metrics track process count and summed RSS in MiB for that UID, active services owned by the package and registered jobs by source. Isolated processes under other UIDs are excluded. History stores up to 32 largest app processes and 64 service names per sample. Comparisons require matching package, UID, user and profile serialNo. Network rates remain device-wide.
- History picks the closest earlier run compatible with the newest one, falling back to the oldest run if no match exists. Change the Before selection or pass a saved ID as `before` to `history`. The response includes the selected `before` (null for empty history). Unknown IDs are rejected. Each row includes `endedAt` and `comparisonIssue`. A null issue means the comparison is available. Other values identify the baseline (`baseline`), overlapping or reversed runs (`order`), no shared metrics (`metrics`) or a mismatched field (`target`, `build`, `count`, `intervalMs`). The `compare` action rechecks both runs.
- history lists saved runs. show takes id. compare takes before and the later id. Runs must share the device, Android build, sample count and requested interval. Results include medians, after minus before, valid sample counts and sameBoot. Warm-up after a reboot can affect readings.
- Device-wide readings include CPU utilization excluding idle and iowait, available RAM, free /data space, battery level and temperature, process count, active services, registered jobs and receive/transmit rates. Registered jobs may be waiting. Network rates sum non-loopback interfaces and may count virtual traffic twice. Missing readings are listed in missing and excluded from medians. Charts use independent scales.
- Local performance files contain the serial, build, timestamps and 12 highest-RSS process names per sample. RSS may include shared pages. Sampling itself adds load. Median changes cannot establish the cause of a performance difference.

## Reactivations and build changes

Each sync compares complete inventories for every readable profile. Open Center → Reactivations and OTA. The counter next to Center shows unread events. In MCP call sync first, then reactivation_history with the selected serial. PowerShell 7 example

```powershell
CheKakDroidTrim --call reactivation_history '{"serial":"emulator-5584"}'
```

- The first scan establishes a baseline. Each profile is identified by its Android user ID and serialNo. A reused ID with a different serialNo starts a new baseline. Incomplete inventories and concurrent writes leave the previous baseline intact. See watch.skipped and watch.issue for gaps.
- Each event groups one profile’s changes across two observations. It includes Disabled or Uninstalled → Enabled transitions and changes between known build fingerprints. Observation times do not identify the precise activation time. Manual changes, restorations and updates can produce events. No packages are automatically disabled.
- Pass one event ID as acknowledge to mark it read locally. A per-device reactivation-*.json file in app data stores the latest disabled and uninstalled sets, profile identifiers, build fingerprints, timestamps and the 100 most recent events. dropped counts evicted records. Manual snapshots and ota_report remain separate.

## Keyboard navigation

Confirmation starts on Cancel. Press Shift+Tab to focus the plan, then Page Down or End to read the rest. Escape cancels the request. In Session tasks, refreshing the list preserves the position in an open result. When that result expires it is removed from the dialog.

In the top navigation, use Left and Right to move between sections. Home and End focus the first and last section. Enter or Space opens the focused section. MCP and CLI clients can use `navigate` for the same action. Custom column widths adapt to the available space.

Ctrl+F selects the search text. Down enters the results. Use Up, Down, Page Up, Page Down, Home and End to move. Space toggles selection. Enter opens details. Escape returns to the list from details. F5 synchronizes. Inside a confirmation dialog, Escape cancels the request.

In MCP and CLI, packages with an in-range offset moves the list cursor without selecting a package. The cursor field in packages, details and status contains the zero-based offset and package, or null without an active row. Use select to change the selection separately. Opening details moves to the package if it matches the current filters.

Each package row reports `selected` and `bulkEligible` separately. In one MCP session, set filters with `packages`, then use `select` with `mode=allFiltered` to add eligible matches across all pages. This skips unsafe rows, assigned roles, protected OEM components and critical packages. Eligibility does not authorize changes. The table header checkbox clears all matching selections when unchecked, including manual selections, just like `clearFiltered`. Both operations preserve selections outside the filter. Separate CLI calls start with an empty selection. The `view` settings persist per device. An unknown favorite rejects the entire view request.

## Side-by-side app comparison

When package names are long, expand Full package names above the table to match each numbered column to its full identifier. Tab and Shift+Tab bring the focused column into view. Enter opens that package. MCP and CLI keep the full identifiers. In DEX comparison reports, tab into a code region to scroll that engine's text independently.

Select two to four distinct system packages in one profile, including any selections hidden by filters. Open Center → Compare → Compare selected apps. Column headers open package details. MCP and CLI accept explicit serial, user and ordered packages. PowerShell 7 example

```powershell
.\CheKakDroidTrim.exe --call compare_packages '{"serial":"emulator-5584","user":0,"packages":["com.android.egg","com.android.vending"],"differencesOnly":true}'
```

This read-only report combines the last synchronized states and roles, catalog ratings and sequential reads of base and split manifests. It is not an atomic snapshot. Size excludes user data. Requested permissions may be ungranted. Export counts include only explicit `android:exported=true`.

Each row has a group, key, ordered values and comparison. differencesOnly hides same rows. Null means unavailable. False means a declaration was absent from the inspected APKs. Differing known values produce different even if another column is unavailable. Inconclusive matches are unknown. See packages for file sizes, SHA-256 hashes and individual errors when partial is true. Cancellation or disconnection interrupts the request.

## MCP resources and prompts

Open Center → MCP guides and prompts. Read the bundled guides, inspect tool schemas or generate a read-only workflow prompt. The CLI accepts the same methods as MCP stdio through `--reference`. This CLI mode bypasses desktop startup, sync, ADB and network access. The regular `--mcp` application still performs its startup sync.

```powershell
.\CheKakDroidTrim.exe --reference resources/list
.\CheKakDroidTrim.exe --reference resources/templates/list
.\CheKakDroidTrim.exe --reference resources/read '{"uri":"droidtrim://tools/status"}'
.\CheKakDroidTrim.exe --reference prompts/list
.\CheKakDroidTrim.exe --reference prompts/get '{"name":"privacy-review","arguments":{"package":"com.android.egg"}}'
```

The embedded guides live at `droidtrim://guide/ru` and `droidtrim://guide/en`. Read `droidtrim://registry/tools` for the registry or use `droidtrim://tools/{name}` with an exact registered name. No arbitrary paths, URLs, device logs or subscriptions are exposed. Lists are returned in one response.

Use package-review or privacy-review with package, compare-apps with package and other, diagnose-profile without required arguments, or restore-preview with package and snapshot (a .json snapshot filename). All arguments are strings. Language defaults to en and can be set to ru. Retrieving a prompt only produces text. Tool execution by an agent is a separate step subject to the existing controls.

## MCP process permissions

Use a separate process configuration for each client. Open Center → MCP client permissions to inspect current access and validate args for the next launch. Existing clients retain full mode unless configured otherwise. No external configuration is changed.

- `--access reference` serves bundled resources and prompts without the desktop, sync, ADB or tools.
- `--access inspect` exposes 51 analysis and preview tools. It permits reading connected device data, notes and local reports. Normal logs, sync history, profile preferences and UI navigation still apply. It excludes device changes, note edits, policy changes, acknowledgement and scenario selection. Multi-action tools advertise only permitted operations.
- `--access full` retains all tools, device policies and local confirmation requirements.
  The `settings` tool accepts optional `serial` and `user` constraints. Changing expert mode requires an explicit serial and local approval. Access applies to the whole device. Setting `expert=false` in expert mode requests safe access. In other modes it leaves access unchanged. A replaced Android profile invalidates pending approval. Sync again before retrying.
  Once the current operation finishes, you can revoke write access with `policy` and mode `read` for the selected serial even if the device is offline or the inventory is stale. Revocation does not refresh the inventory. Run `sync` before making further changes.
- `--allow-tools status,sync,packages` narrows the chosen mode. Use comma-separated exact names without spaces. Invalid, duplicate or unavailable names fail startup. Leaving the UI field empty omits the option.

Development builds use the same writer for protocol replies, including ping. After stdin closes, the server waits up to five seconds to drain queued responses. A stalled shutdown returns code 3.

Since 1.6.1 a dedicated thread writes WebView replies. Keep reading stdout while requests are in flight. The window can still process status during a temporary pause, but the client must resume reading to receive replies. A full queue (64 waiting replies) or a failed write requests cancellation and session exit with code 3. Check state and history before retrying a change.

Check tools/list for effective schemas and `_meta["store.chekak/access"]`. The bundled registry documents all tools. These process controls do not isolate devices or redact tool responses. A client with independent OS process execution can start a different process.

```powershell
.\CheKakDroidTrim.exe --permissions --access inspect --allow-tools status,knowledge
.\CheKakDroidTrim.exe --mcp --access inspect --allow-tools status,sync,packages,system_health
.\CheKakDroidTrim.exe --call status '{}' --access inspect --allow-tools status
```

Use --permissions for offline validation. Supply the JSON argument object before access flags in --call mode. Neither clientInfo nor tool arguments can change a running process's permissions.

## Asynchronous analysis

For MCP 2025-11-25, check capabilities.tasks and execution.taskSupport=optional in tools/list. Include `"task":{"ttl":300000}` alongside arguments in tools/call. Keep the stdio process open. Use the returned taskId with tasks/get, tasks/result or tasks/cancel. tasks/list returns all retained client tasks. The result request waits without blocking other requests. Check isError and terminal status. Cancellation cannot undo completed actions. Wait for busy=false before starting another operation.

One operation runs at a time. Each session retains up to 12 client tasks with eight concurrent result waiters per task. TTL is measured from creation, defaults to five minutes and is clamped to 1 second through 30 minutes. Running tasks remain available until at least one second after completion. If storage fills, wait for expiry. Closing the process releases task memory. Separate reports and measurement files retain their normal storage rules.

Tasks in the desktop footer shows results including up to 12 recent local analyses. Manual tasks are hidden from the MCP client. The one-shot CLI prints a JSON-RPC creation response followed by the final result. For polling or cancellation by ID use --mcp.

```powershell
.\CheKakDroidTrim.exe --task system_health '{"serial":"emulator-5584","user":0}' --access inspect
```

## Application releases

Settings → Application releases lets you check Stable, Preview or Previous stable. Background checks use Stable. Preview selects the highest newer SemVer prerelease flagged as such by GitHub. Previous stable selects the highest stable version below the running version. These two manual searches inspect up to 100 recent releases. Save settings, snapshots and archives before downgrading. Older versions may be incompatible with newer data. An operating system or installer can refuse a downgrade.

Development builds include `release.commit` in the confirmation digest. The publisher must set target_commitish to the full commit ID. GitHub CLI checks this revision and refs/heads/main along with the repository and release workflow. The app stops verification after 120 seconds without launching the installer. Request a fresh plan after changing app versions.

Use the MCP tool `update` with `{"target":"check","channel":"rollback"}` or run the same request with `--call update`. Channels are `stable`, `preview` and `rollback`. A null `release` means there is no candidate. Inspect the file name, version and SHA-256. To proceed, send `target=install` with the same channel and the exact `release.digest` as `expectedDigest`. Local confirmation is required. The plan is checked again against GitHub before downloading. The public attestation bundle is verified by gh against this repository and its release workflow. The app checks the bytes again before opening the installer. A successful response reports `installerLaunched`. Confirm the actual installed version after restarting. Installation does not restore data or change packages on Android.

## Windows packaging in 1.7.0

Build NSIS and MSI with `cargo tauri build --bundles nsis,msi --ci -- --locked`. Run `pwsh -NoProfile -File packaging/windows/build.ps1` from the repository root with Windows SDK MakeAppx, Python 3 and Node.js available. For a native ARM64 build pass `-Architecture arm64`. The output under `target/windows-dist` includes the portable executable, NSIS, English and Russian MSI installers and an unsigned MSIX. The MSIX needs a trusted publisher signature before normal deployment and requires WebView2. Its manifest declares full trust for the desktop process and the CheKakDroidTrim.exe execution alias. The publisher identity is provisional. No publisher signature or Store approval is implied.

MSI installations check for an MSI matching the interface language. A release missing that installer cannot be selected. Packaged Windows applications must be updated through their MSIX distribution channel. NSIS and portable builds retain the NSIS installer path.

## Build inventory

The development workflow generates one CycloneDX 1.6 JSON file per target with Python 3.11+ and Cargo. Run `python packaging/cargo-sbom.py x86_64-unknown-linux-gnu target/bom` for a local example. The report lists the locked normal and build dependency graph, Cargo features, declared licenses where available, and registry package hashes. Development edges are excluded. This report does not inventory system packages, separately downloaded Java tools or the final installer payload. Linux RPM builds use RPM for in-app updates. AppImage updates remain manual.

## Linux package recipes

The Arch recipe is generated from the release DEBs and pins a separate SHA-256 for each architecture. Save the verified release recipe as PKGBUILD before running makepkg as an unprivileged user. The Flatpak uses GNOME Platform 50. To provide tools inside its sandbox, put platform-tools and build-tools under `~/.var/app/store.chekak.droidtrim/data/android-sdk/` and an optional JDK under `~/.var/app/store.chekak.droidtrim/data/jdk/`. Use the host ADB server with a test emulator. Run `flatpak run store.chekak.droidtrim --permissions --access inspect` for CLI discovery or pass `--mcp` for stdio. The recipes do not imply approval by AUR or Flathub.

### Coverage with a disposable emulator

On Windows x64 prepare the signed APK fixtures, install llvm-tools-preview, add gh to PATH and run only the disposable Api36 AVD on port 5584. Use `python docs/measure-coverage.py --apk-corpus --public-release --avd --recovery --enforce` for the full check. The recovery switch disables and restores com.android.egg for user 0 and requires local approvals. Omit it to skip these changes. The public release check downloads an installer and verifies its attestation without launching it. The lab executable flushes LLVM counters before exit. Empty profiles fail the check. See [the report](COVERAGE-2.md) for the scope of the Rust metrics.

Use compare_devices with other set to the second device serial. Optional otherUser selects its profile, defaulting to the current profile number. Matching numbers do not establish owner identity. The default response lists state differences. Set detailed to true for source, target, counts and entries including packages listed on only one side, state changes, versionCode differences and unknown versions. Missing rows have null state. Uninstalled is an explicit Android state. State and version differences can overlap. Use versionCode strings to preserve integer precision. The Center displays 50 rows at a time.

CLI and MCP validate archive IDs, transfer IDs and package lists before dispatch. Archive IDs contain ASCII digits only. Transfer IDs contain exactly 32 lowercase hexadecimal characters. Use 2–4 distinct names for compare_packages and at least one distinct package for restore_selected. Invalid arguments produce JSON-RPC error -32602 and CLI exit code 2.

The [Android 26–37 matrix](ANDROID-MATRIX.md) checks system package inventory, health and missing-profile handling on one disposable Google APIs emulator per API level. OEM simulations, mutation and recovery tests are tracked separately.

For difficult DEX methods, enable engines in dex_compare or use Compare with CFR and Vineflower in the UI. [Vineflower retry](DEX-ENGINES.md) shows a second rendering when possible and labels pseudo instructions. The original engine output and Smali remain available. The [MCP lab report](MCP-82.md) lists the tools exercised on the two disposable emulators.

The DEX comparison view exposes exception-handler counts and the original CFR output when catch order was restored. The same information is available through dex_compare with engines=true in MCP and the CLI. [Interpret results](DEX-ENGINES.md#exception-handlers).

### MCP confirmation and cancellation

In a live session, `status.confirmationStage` is null outside a client dialog. For ordinary batches, `review` means Next leads to another warning before any writes. The additional steps are `remove` and `clear`. A single-step plan uses `apply`. Guarded operations use `guardedApply` and `guardedRemove`. By the latter step packages are already disabled and cancellation starts recovery. Other values include `emergencyRestore`, `installApk`, `privacyApply`, `privacyRollback` and the generic `confirm`. The stage is informational. Only the local dialog can grant approval.

During a client confirmation, status reports busy and awaitingConfirmation. To cancel, send notifications/cancelled with the original requestId or call cancel in that session. An unrelated ID leaves the dialog open. A stopRequested response only acknowledges the request. Wait for the original result. A refusal before applying returns cancelled. If safe_apply already disabled a package, inspect applied, recovery.complete, recovery.verified and recovery.items, then call sync to refresh device state.

The desktop-backed --mcp, --call and --task processes have a 60-second deadline for the WebView handler to signal readiness. An exit code of 4 and a startup timeout on stderr indicate that no client request was dispatched. This deadline cannot interrupt an operation or confirmation after the handler is ready. Reference-only sessions and --permissions do not start a WebView.

Initial inventory runs before Ready. On Windows, Recovery and FinalRecovery mark up to two replacements of a lost WebView2 browser before accepting requests. Delays of 300 and 1500 ms count against the original 60-second deadline. RecoveryLoaded and FinalLoaded mark page loads. If the browser exits after Ready or both attempts are exhausted, the host waits for the current Android operation lock and closes the session with exit code 6. Check device state before repeating any change. Emitted, Received and Synced trace the first status event through the JS handler. Redelivery marks a single retry of a status event after two seconds without a receipt. The same token can only be accepted once. The original 30-second deadline still applies. StatusTimeout marks a missed response deadline.

For repeated exit code 6 on Windows, compare the WebView2 crash time and faulting module with the startup trace. Three consecutive crashes before Ready in a Windows x64 test occurred in RTSSHooks64.dll from RivaTuner Statistics Server. Exit code 6 alone cannot identify the cause. Share only the redacted trace, timestamp, module name and exception code. Keep memory dumps private.

After a failed APK pull with exit code 1 or offline, the app requests SHA-256 for the same path and serial. Only an offline checksum probe is retried after delays of 150, 400 and 900 ms. One more pull is allowed after a valid checksum. The local digest must match. This does not restart the ADB server or repeat Android mutations.

On Windows, an unexpected browser exit during the first 15 seconds of a CLI or MCP launch leaves an empty webview-early-exit file in local app data. For the next 24 hours, and for replacement windows, the page must respond after five seconds of browser monitoring before the bridge can become ready. Initial sync runs concurrently. The original 60-second startup deadline still applies. A first failure or a later crash may still end the session with code 6. No dispatched request is automatically repeated.

Set TRIM_BRIDGE_TRACE=1 for one run and capture stderr separately from stdout. Each trim-bridge line contains a fixed milestone name and elapsed milliseconds. Configured and Setup cover initialization. Navigation and Loaded are page events. Ready signals handler availability. Dispatch marks the first attempted event delivery to the WebView. Reply marks the first mcp_reply invocation before writing output. Expired indicates a timeout before Ready. Each milestone appears at most once. Protocol-only responses and task replies may omit milestones. The trace cannot confirm that a change succeeded. These lines omit request data, URLs and device identifiers. Other stderr messages may contain technical details.

### Interrupted backup transfers

During archive_transfer, status exposes transferProgress from the first event until completion. The transfer, stage, status and ms fields record the direction, stage, outcome and elapsed milliseconds at each event. Use history through MCP or `--call history '{}'` to see the last recorded stage. Transfer events omit the serial, package, password, path and error text. The choose stage waits for a native file picker without holding the cross-process device lock. On Windows, cancel or notifications/cancelled closes the active archive_transfer or inspect_archive picker. On Linux and macOS, dismiss the native picker manually after requesting cancellation. Import stages include unlock, unpack, verify, metadata and store. A repeated import reports replayed.

archive_transfer publishes a .tar.age export after encryption and file synchronization. Linux uses unnamed temporary storage when supported. A fallback .trim-export-*.partial file may remain after a forced exit on other filesystems or platforms. Do not rename or rely on it as a valid backup. After freeing space, retry the export. For import retries, select the same encrypted file so that the app can recognize a completed import.

### APKM inspection

For an APKM with a root info.json up to 512 KiB, inspect_archive checks apkm_version (1–5), pname and versioncode, and compares min_api when supplied. The apkm result includes version, minSdk, packageMatched, versionCodeMatched, indexSha256 and containerSignatureVerified=false. Signatures on the inner APKs do not authenticate the outer archive. A malformed index fails inspection. If there is no index, only the APK set is checked.

### XAPK inspection

The checker compares min_sdk_version and target_sdk_version with the base APK when supplied. The xapk result includes minSdk, targetSdk and the SHA-256 of manifest.json in indexSha256. Missing SDK claims are null.

With a root manifest.json of up to 512 KiB, inspect_archive checks package_name, version_code and split_apks paths and IDs against the signed APKs. Expansions must match the declared files and target `Android/obb/<package>/` on EXTERNAL_STORAGE. Up to 1024 OBB files and 16 GiB combined with APKs are accepted. The xapk field includes declaredSplits, expansionBytes and entries in expansions with name, target, bytes and a locally computed sha256. The APK signature does not establish OBB authenticity. The checker never installs the expansions. Unindexed XAPKs retain the APK-only check. Icons and other attachments remain unchecked.


## Package ID sources

In Center, select **Compare with profile** after a full sync. MCP and CLI clients can call `analyze_device` with the active `serial`, `user` and either `knowledgeQuery` (empty for all) or `evidence` (all, guard, editorial). The report shows the last scan's build, profile generation, matched and unlisted counts, and unavailable role checks in `inventory`. Each `observation` includes system list membership, state, available version code and detected role. Removed packages can remain listed. Missing observations do not imply safety. The separate `knowledge` tool stays offline.

Open the sources under a Knowledge result, or request `knowledge` with `detailed=true` through MCP or CLI. Where available, `packageReference` gives the URL, kind (`aospManifest`, `aospSource`, `playListing`, `vendorDocumentation` or third-party `integrationSource`) and date checked. Otherwise it is null. The app uses a bundled exact-ID lookup without contacting the source. These sources identify packages only. They do not certify a firmware, verify installed binaries or authorize removal.

## Device approvals and archived profile identity

Reboot, access elevation and APK backup bind the confirmation to the selected device, build, SDK and foreground profile serial. APK backup also binds the destination profile and rechecks its serial, the build fingerprint and the foreground user after copying the files. Sync again after an identity change. Revoking write access remains available offline.

In 1.7.0, `verify_apk` and `install_apk` return `targetUser` and `otherProfiles`. Other profile IDs map to Enabled, Disabled or Uninstalled. For example, `{"10":"Disabled"}` means the app is installed but disabled in profile 10. An empty object means there are no other profiles. A null value means the roster or inventory is incomplete and installation is blocked. Review the list in the confirmation window. APK code is shared across profiles. Changes to the roster, profile serials or package state in other profiles invalidate approval before installation. If verification fails after installation, check each profile before taking further action. The app does not retry the install.

After installation, `installedState` reports the package state in the target profile. `enabledSetting` is the Android setting (0 default, 1 explicitly enabled, 2 disabled, 3 disabled by user, 4 disabled until used). `stopped` reports the Android flag and does not indicate whether a process is running. Unavailable settings or flags return null. CheKakDroidTrim does not launch the installed app.

New backups retain the Android profile serial in `profileGeneration`, including encrypted transfers. The `verify_apk` result includes `sourceGeneration`, `targetGeneration` and `profileIdentity`. A match is reported as `matched`. A reused numeric profile ID (`replaced`) or unavailable current identity (`unknown`) blocks installation. Older archives without a saved serial (`legacy`) trigger a local warning and still require a verifiable current profile. A local manifest can be edited. These consistency checks do not prove archive provenance or recover app data.

## Sharing diagnostics

Use `files` with `{"action":"report","inline":true}` or save the report from Settings. Both use the same filter. Versions, numeric profile IDs, counts, timing, command categories and error categories remain visible. Command arguments, paths, package names, warning text and raw errors are excluded. Unknown categories become other. History and selection exports can contain identifiers. Review the report before sharing.

## Knowledge catalog changes

In Center, check the knowledge catalog for updates and expand Changes. Use the same `knowledge_update` request with `{"action":"check"}` via MCP or CLI. This downloads a candidate for review. Each item in `changes` identifies the package and a kind of `added`, `removed` or `changed`. Changed entries also include a `fields` array listing affected names, descriptions and metadata in the order `ru.name`, `ru.impact`, `en.name`, `en.impact`, `updated`, `source`, `evidence`. Installation requires local confirmation and a matching digest. Duplicate JSON keys invalidate the candidate.

## Settings recovery

MCP and CLI status include settingsStorage when startup preferences required repair or saving failed. The value recovered means the original text was preserved locally in settings.recovery. The value memory means settings changes apply only to this session. The field is absent during normal operation. Unreadable JSON disables automatic update checks. Review Settings and the selected profile before applying changes. The backup may contain device and app identifiers and is never included in status.

## Development towards 2.0

The impact views and the predict_impact, simulate_removal and validate_plan calls include a batch cascade. Active consumers are counted once. Direct and indirect paths use library and overlay declarations in preference to catalog hints. For catalogOnly consumers, follow parent towards root using catalogPath at each step where present. Optional libraries and visibility are excluded. This is a forecast, including when policy blocks the plan. Android links (package_links) lists ambiguous library and permission owners in conflicts for the entire profile and excludes those declarations from traversal.

Use Offline OEM simulation in the Center or pass sample to oem_catalog. Each line contains one key=value from identityKeys or a family property. Only allowlisted, distinct keys are accepted, up to 128 lines and 4096 characters. CLI and MCP can run this tool without starting a WebView or contacting Android. The simulation does not override live device detection or establish compatibility.

In 2.0 system_health rechecks an explicitly missing service once if ADB remains available. The optional recheck field never overrides the initial verdict. Write and recovery guards do not retry. In privacy_report, permissionEvidence correlates known permission and AppOps pairs across APK declarations, runtime grants, modes and events. Null means the grant is unknown. An empty event list cannot establish absence of activity, especially when eventsReadable is false. UID modes may affect multiple packages.

## Method and session diagnostics in 2.0

Use dex_compare to examine controlFlow counts and review.preferred. The review skips partial output and repaired alternatives and compares the order of handler types. It never certifies equivalence. Kotlin Continuation in a signature is a clue only. The original views remain available.

The activity tool lists up to 100 calls received by this window, with timestamps, state and elapsed milliseconds for finished calls. No arguments or returned data are logged. Native queries and other windows are outside its scope. ResultReady indicates a 30-second timeout transferring a completed ordinary call from the WebView. Check the actual state before retrying. Tasks and status use separate protocols.

On Windows, if inspect_archive or archive_transfer opens the first window, dispatch waits for five seconds of WebView2 uptime. The application can recreate a failed browser before dispatch. It never automatically repeats a dispatched operation.

## Registry updates

Use Privacy → Registry updates or knowledge_update with registry=true. The offline status includes cached changes. Check downloads the public registry and verifies its SHA-256 against the app repository. No inventory is sent. Pass the checked digest to install. Reset restores bundled data. Schedule accepts intervalDays 0 (default, manual), 1 or 7 while running. Scheduling, installation and reset require local consent. With privacy_registry, filter by category (finance, commerce, communication, utilities, travel, media, security, stores) or kind (including correction and reply). History may include the build reviewed by a source. Permission declarations alone do not establish use or transmission.

## Recovery center

Select enabled apps in simple mode and open Recovery. A trial lasts 1–30 days. The reminder appears on sync. Nothing is removed automatically. With rollback, pass action=list, recoveryCenter=true, serial and user for history, build and reboot evidence. With safe_apply, set wizard=true, to=Disabled and trialDays. Use preview=true to review without changes. To continue, replace trialDays with resume set to the trial snapshot and use to=Uninstalled. The app verifies the original APKs, generation, build and disabled state before requesting fresh consent. Use emergency_restore in safe mode to restore the apps. APK backups exclude app data.

## Demo

Choose Demo in navigation or call demo with no arguments. Append an id from actions to steps and repeat the call. Try game, backup, disable, remove, confirm, restore. The system and privacy lessons use synthetic packages. No demo step reads or writes your device.
