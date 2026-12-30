# Матрица проверок 30fbccf

82 инструмента. Значений перечислимых параметров по всем схемам — 133. Комбинации параметров здесь не подсчитываются.

✓ означает один успешный сценарий в [режиме чтения](access-30fbccf.txt) или [фоновом тесте](tasks-30fbccf.json). Прочерк означает отсутствие свидетельства в этих двух прогонах. Другие испытания описаны в [протоколе](ACCEPTANCE-2.0.0.md).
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
`settings` | key = en, light, manual, all, disable, force, wipe, expert, auto, legacyClear, archive | — | — | — | —
`navigate` | page = apps, snapshots, history, settings, about, github, store, telegram, mail, center | — | — | — | —
`files` | action = adb, path, txt, export, catalog, report, logs, backups | — | — | — | —
`snapshot` | action = save, list, compare, restore | ✓ | ✓ | action=list | —
`history` | — | — | — | — | —
`update` | target = check, install, UAD, NG<br>channel = stable, preview, rollback | — | — | — | —
`policy` | mode = read, safe, advanced, expert | ✓ | ✓ | — | —
`analyze_device` | evidence = all, guard, editorial | ✓ | ✓ | — | —
`assess_risk` | — | ✓ | ✓ | — | —
`dependencies` | — | ✓ | ✓ | — | —
`explain_package` | — | ✓ | ✓ | — | —
`recommend` | — | ✓ | ✓ | — | —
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
`ota_report` | — | ✓ | ✓ | — | —
`metadata` | — | — | — | — | —
`view` | sort = p, name, risk, s, cat<br>secondary = p, name, risk, s, cat | — | — | — | —
`trash` | — | ✓ | ✓ | — | —
`activity` | — | — | — | — | —
`knowledge_update` | action = status, check, install, reset | ✓ | ✓ | action=status | —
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
