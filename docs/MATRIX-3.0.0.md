# Матрица проверок 3.0.0

89 инструментов. Значений перечислимых параметров по всем схемам — 175. Комбинации параметров здесь не подсчитываются.

✓ означает один успешный сценарий в [режиме чтения](access-3.0.0.txt) или [фоновом тесте](tasks-3.0.0.json). Прочерк означает отсутствие свидетельства в этих двух прогонах. Другие испытания описаны в [протоколе](ACCEPTANCE-3.0.0.md).
Сравнение CLI и MCP проверяет структуру ответа и отдельные поля. Варианты из столбца параметров не засчитываются автоматически. Локальные подтверждения и прямой запуск из UI проверяются отдельно.

Инструмент | Параметры | MCP | CLI | Явный вариант в inspect | Задача
--- | --- | --- | --- | --- | ---
`status` | — | ✓ | ✓ | — | —
`sync` | — | ✓ | ✓ | — | —
`profile` | — | ✓ | ✓ | — | —
`packages` | — | ✓ | ✓ | — | —
`details` | — | ✓ | ✓ | — | —
`select` | mode = add, remove, replace, allFiltered, clearFiltered, clear | — | — | — | —
`preview` | to = Enabled, Disabled, Uninstalled | ✓ | ✓ | to=Disabled | —
`apply` | to = Enabled, Disabled, Uninstalled | — | — | — | —
`reboot` | — | — | — | — | —
`cancel` | — | ✓ | — | — | —
`settings` | key = en, light, autoLanguage, language.ru, language.en, language.zh-Hans, language.zh-Hant, language.es, language.de, language.fr, language.pt, language.it, language.ja, language.ko, language.tr, language.pl, manual, all, disable, force, wipe, expert, auto, legacyClear, archive | — | — | — | —
`navigate` | page = apps, snapshots, history, settings, about, github, store, telegram, mail, apps_simple, apps_advanced, apps_expert, all_apps, recommendations, disabled, removed, center | — | — | — | —
`files` | action = adb, path, txt, export, catalog, report, logs, backups | — | — | — | —
`snapshot` | action = save, list, compare, restore | ✓ | ✓ | action=list | —
`history` | — | — | — | — | —
`update` | target = check, install, UAD, NG<br>channel = stable, preview, rollback | — | — | — | —
`policy` | mode = read, safe, advanced, expert | ✓ | ✓ | — | —
`analyze_device` | evidence = all, guard, editorial | ✓ | ✓ | — | —
`assess_risk` | — | ✓ | ✓ | — | —
`dependencies` | — | ✓ | ✓ | — | —
`explain_package` | — | ✓ | ✓ | — | —
`recommend` | preset = cautious, standard, privacy, battery, child, gaming, custom | ✓ | ✓ | — | —
`compare_packages` | — | ✓ | ✓ | — | ✓
`compare_devices` | — | — | — | — | —
`permissions` | — | ✓ | ✓ | — | —
`performance` | action = record, history, show, compare | ✓ | ✓ | action=history | ✓
`storage` | — | ✓ | ✓ | — | —
`backup_apk` | — | — | — | — | —
`restore_selected` | action = preview, apply | ✓ | ✓ | action=preview | —
`rollback` | action = list, preview, apply | ✓ | ✓ | action=list | —
`presets` | action = list, save, load, delete | — | — | — | —
`health_check` | — | ✓ | ✓ | — | —
`wireless` | action = discover, connect, disconnect, pair, list, forget | — | — | — | —
`changes` | — | ✓ | ✓ | — | —
`reactivation_history` | — | ✓ | ✓ | — | —
`ota_report` | transition = unknown, sdkImage, ota | ✓ | ✓ | — | —
`metadata` | — | — | — | — | —
`view` | sort = p, name, risk, s, cat<br>secondary = p, name, risk, s, cat | — | — | — | —
`trash` | — | ✓ | ✓ | — | —
`activity` | — | — | — | — | —
`knowledge_update` | action = status, check, install, reset, schedule | ✓ | ✓ | action=status | —
`privacy_watch` | format = json, html, pdf<br>scenario = idle, active, update<br>action = record, history, show, compare | ✓ | ✓ | — | ✓
`privacy_scan` | — | ✓ | ✓ | — | —
`privacy_file` | — | — | — | — | —
`demo` | — | ✓ | ✓ | — | —
`privacy_registry` | — | ✓ | ✓ | — | —
`knowledge` | evidence = all, guard, editorial | ✓ | ✓ | — | —
`inspect_archive` | — | — | — | — | —
`archive_transfer` | action = export, import | — | — | — | —
`archive_versions` | — | ✓ | ✓ | — | —
`verify_apk` | — | ✓ | ✓ | — | —
`install_apk` | — | — | — | — | —
`privacy_profile` | preset = background, camera, microphone, notifications, contacts<br>action = preview, apply, preview_rollback, rollback | ✓ | ✓ | preset=background, action=preview | —
`privacy_report` | — | ✓ | ✓ | — | ✓
`dex_scan` | — | ✓ | ✓ | — | ✓
`firmware` | — | ✓ | ✓ | — | —
`scenario` | — | ✓ | ✓ | — | —
`graph` | — | ✓ | ✓ | — | ✓
`package_links` | — | ✓ | ✓ | — | ✓
`jadx_setup` | — | — | — | — | —
`dex_engines_status` | — | ✓ | ✓ | — | —
`build_compare` | — | ✓ | ✓ | — | —
`dex_engines_setup` | — | — | — | — | —
`decompile_dex` | mode = auto, simple, fallback, quality | — | — | — | ✓
`dex_classes` | — | — | — | — | ✓
`dex_methods` | — | — | — | — | ✓
`dex_compare` | variant = auto, restructure, simple, fallback | — | — | — | ✓
`dex_references` | — | — | — | — | ✓
`dex_sources` | variant = original, best, structured, simple, inference, fallback | — | — | — | —
`dex_quality_report` | — | — | — | — | —
`dex_search` | variant = original, best | — | — | — | —
`dex_export` | variant = original, best, all, structured, simple, inference, fallback | — | — | — | —
`oem_catalog` | — | ✓ | ✓ | — | —
`oem_profile` | — | ✓ | ✓ | — | —
`oem_audit` | — | ✓ | ✓ | — | ✓
`dependency_tree` | — | ✓ | ✓ | — | ✓
`dependency_paths` | — | ✓ | ✓ | — | ✓
`apk_manifest` | — | ✓ | ✓ | — | ✓
`apk_certificates` | — | — | — | — | ✓
`apk_resources` | — | — | — | — | ✓
`apk_components` | — | ✓ | ✓ | — | ✓
`predict_impact` | — | ✓ | ✓ | — | ✓
`simulate_removal` | — | ✓ | ✓ | — | ✓
`validate_plan` | to = Disabled, Uninstalled | ✓ | ✓ | to=Disabled | ✓
`system_health` | — | ✓ | ✓ | — | ✓
`safe_apply` | to = Disabled, Uninstalled | — | — | — | —
`recovery_kit` | — | ✓ | ✓ | — | —
`emergency_restore` | — | — | — | — | —
`profile_dependencies` | — | ✓ | ✓ | — | ✓
