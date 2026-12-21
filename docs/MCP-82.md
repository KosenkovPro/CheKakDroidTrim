# Прогон 82 инструментов MCP

Повторная приёмка 1.6.0 на Windows x64. [Ревизия приложения cddf42d](https://github.com/KosenkovPro/CheKakDroidTrim/commit/cddf42d943619bdfac4ece4e4e3ea1d1142ab47c), идентификатор store.chekak.droidtrim.lab, SHA-256 лабораторного исполняемого файла `346e733816756893935880ab4f4129fa3c9bc8b4d778203a4f0b2d2215ac861e`. Состав успешных вызовов совпал с предыдущим прогоном 5f0b244. [Клиент](mcp-lab.cjs) проверяет совпадение tools/list с mcp-tools.json.

Один процесс с --mcp, протокол 2025-11-25. Только одноразовые копии Api36, emulator-5584 с пользователями 0 и 10 (TrimLab), emulator-5588 с пользователем 0. На обоих эмуляторах отключены Wi-Fi и мобильная передача данных до начала испытания. Для лабораторных диалогов подтверждения использована автоматизация интерфейса Windows с проверкой процесса и эмулятора. Проверки ответов различаются по инструментам. Каждый инструмент вернул хотя бы один успешный результат. Отдельные отрицательные запросы и проверка отказа не засчитываются в таблице.

## Контрольные результаты

- Список инструментов полностью совпал с mcp-tools.json. Сверены идентификаторы профилей и состояние пакета. Все 13 показателей system_health вернули ok. Прогноз, симуляция и проверка плана с защищёнными компонентами заблокированы. Перечни пакетов до и после этих запросов совпали.
- Проверены подписи семи APK и 41 496 записей ресурсов, 11 частей пяти приложений для profile_dependencies. Проверка альтернативных декомпиляторов на методе read дала два результата parsed. JADX обработал 1865 файлов. В отчёте осталось четыре файла с проблемами. Сверена контрольная сумма ZIP.
- Архив com.android.egg совпал с отдельно выгруженной копией APK по SHA-256. Зашифрованный перенос вернул новый ID импорта и исходные файлы. Установка из архива успешна.
- После отмены выполнена отдельная подтверждённая операция с двумя профилями. Проверены отключение, rollback, предварительный выборочный план, полное восстановление снимка, safe_apply, emergency_restore, переустановка и перезагрузка. После перезагрузки ADB подтвердил включённый пакет в обоих профилях. Приложение переведено в режим read.

## Успешные вызовы

Данные извлечены из строк OK полного журнала. Сохранены имена и варианты действий без содержимого APK, исходных текстов и секретов. Для команд с несколькими действиями проверены только использованные варианты. Прогон не доказывает покрытие всех сочетаний параметров и каналов UI и CLI.

| Инструмент | Вызовы | Значения action или target |
|---|---:|---|
| status | 1 | — |
| sync | 4 | — |
| profile | 1 | — |
| packages | 1 | — |
| details | 1 | — |
| select | 1 | — |
| preview | 3 | — |
| apply | 3 | — |
| reboot | 1 | — |
| cancel | 1 | — |
| settings | 2 | — |
| navigate | 3 | — |
| files | 3 | export, report, txt |
| snapshot | 5 | compare, list, restore, save |
| history | 1 | — |
| update | 2 | NG, UAD |
| policy | 4 | — |
| analyze_device | 1 | — |
| assess_risk | 1 | — |
| dependencies | 1 | — |
| explain_package | 1 | — |
| recommend | 1 | — |
| compare_packages | 1 | — |
| compare_devices | 1 | — |
| permissions | 1 | — |
| performance | 1 | record |
| storage | 1 | — |
| backup_apk | 1 | — |
| restore_selected | 1 | preview |
| rollback | 2 | apply, preview |
| presets | 3 | delete, load, save |
| health_check | 1 | — |
| wireless | 2 | discover, list |
| changes | 2 | — |
| reactivation_history | 1 | — |
| ota_report | 1 | — |
| metadata | 1 | — |
| view | 1 | — |
| trash | 1 | — |
| activity | 1 | — |
| knowledge_update | 1 | status |
| knowledge | 1 | — |
| inspect_archive | 1 | — |
| archive_transfer | 2 | export, import |
| archive_versions | 1 | — |
| verify_apk | 1 | — |
| install_apk | 1 | — |
| privacy_profile | 1 | preview |
| privacy_report | 1 | — |
| dex_scan | 1 | — |
| firmware | 1 | — |
| scenario | 1 | — |
| graph | 1 | — |
| package_links | 1 | — |
| jadx_setup | 1 | — |
| dex_engines_setup | 1 | — |
| decompile_dex | 1 | — |
| dex_classes | 1 | — |
| dex_methods | 4 | — |
| dex_compare | 12 | — |
| dex_references | 1 | — |
| dex_sources | 6 | — |
| dex_quality_report | 1 | — |
| dex_search | 2 | — |
| dex_export | 2 | — |
| oem_catalog | 1 | — |
| oem_profile | 1 | — |
| oem_audit | 1 | — |
| dependency_tree | 1 | — |
| dependency_paths | 1 | — |
| apk_manifest | 1 | — |
| apk_certificates | 2 | — |
| apk_resources | 4 | — |
| apk_components | 1 | — |
| predict_impact | 1 | — |
| simulate_removal | 1 | — |
| validate_plan | 1 | — |
| system_health | 1 | — |
| safe_apply | 1 | — |
| recovery_kit | 1 | — |
| emergency_restore | 1 | — |
| profile_dependencies | 1 | — |

Итого 133 успешных ответов. Клиент завершился с кодом 0 и строкой PASS 82 MCP tools.
