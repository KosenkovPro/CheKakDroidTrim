# Приёмка инструментов MCP на 1cf9b6f

24 декабря 2026 года, Windows x64, [код приложения](https://github.com/KosenkovPro/CheKakDroidTrim/commit/1cf9b6f). Изолированная сборка SHA-256 `FC2E7A3C011AEBC9A4026EBB244161F94BD55FE856E9CE5E3BE364F70B78F52B`. Android проверялся только на одноразовых эмуляторах Api36, профиль 0, режим read. Все сценарии использовали stdio. Мы учитываем инструмент один раз при наличии хотя бы одного успешного ответа. Отказы, вызовы CLI и испытания ядра не увеличивают число инструментов.

В первоначальной серии **74 из 82** инструментов вернули успешные ответы в нескольких процессах. Для всех 82 проверен отказ при недопустимых аргументах. Отдельно проверены отмены и аварийное завершение [при потере WebView2](ACCEPTANCE-1cf9b6f.md).

## Как повторить

Используйте сборку с отдельным identifier вида store.chekak.droidtrim.transfertest и числовым суффиксом. Задайте TAURI_CONFIG с этим identifier и TRIM_COVERAGE_EXE с путём этой сборки. Для одиночных сценариев нужен один Api36 на 5584. Не подключайте физические устройства. Код сценариев находится в [access-lab.cjs](access-lab.cjs) и [mcp-lab.cjs](mcp-lab.cjs).

| Сценарий Node.js | Проверка |
|---|---|
| docs/access-lab.cjs --matrix | Все 49 инструментов inspect. Подготовка локального снимка и аварийного комплекта через CLI, сверка комплекта в MCP, отмена активного package_links с ответами по двум идентификаторам и повторным status. Для verify_apk нужен существующий архив com.android.egg в хранилище тестового профиля. |
| docs/mcp-lab.cjs --engines-only | Преобразование отдельных методов, перегрузки, обработчики исключений и псевдокод. |
| docs/mcp-lab.cjs --apk-view-only | Проверка подписантов, ресурсов и многочастного APK. Для сценария нужен обновлённый com.android.vending с семью частями. |
| docs/mcp-lab.cjs --dex-index-only | Классы, методы, ссылки, варианты кода и отмена чтения. |
| docs/mcp-lab.cjs --desktop-only | Выбор, навигация, смена и возврат темы, метаданные, список ранее сохранённых адресов, проверка обновления, декомпиляция, отчёт качества, поиск и экспорт. |
| docs/mcp-lab.cjs --twins-only | Два Api36 на 5584 и 5588. История и двустороннее сравнение профилей. Для проверки одного различия задайте TRIM_TWIN_DIFFERENCE=com.android.egg и отключите пакет только на 5588 перед тестом. Сценарий сам состояние не меняет. |

## Условия и результаты

Для verify_apk использована ранее сохранённая лабораторная копия com.android.egg, SHA-256 `35ee65605e43f15420d01565ede4b648c06e9d48e36affee04b0fb1178e74a60`. Отпечаток системы совпал, хеш сверен с APK эмулятора. Проверены совместимость, подпись и имя пакета. Создание новой копии через backup_apk в этот результат не входит.

Первый запуск проверки сертификатов сообщил об отсутствии JADX в новом хранилище. После подготовки локальных зависимостей со сверкой SHA-256 повтор прошёл. Вызовы настройки проверялись с имеющимися файлами. Повторное скачивание не проверялось. Для com.android.egg JADX выдал 1865 Java-файлов, partial=true, четыре файла остались проблемными. Проверены поиск с переходом между страницами, открытие исходника, экспорт одного файла и сверка SHA-256 архива из 1919 записей размером 2800619 байт.

Сначала одинаковые профили дали ноль различий. При отключении com.android.egg на 5588 найдено одно различие и подтверждено обратное направление. Пакет возвращён в исходный режим enabled=1. После сверки обоих эмуляторов они остановлены без сохранения.

## Успешные вызовы

В таблице учтены отмеченные в журналах проверки PASS и OK. Вспомогательные вызовы без отдельной отметки и ожидаемые отказы исключены. Строки twins и twins-diff относятся к запускам --twins-only с одинаковыми профилями и с различием в одном пакете.

| Инструмент | Сценарии | Отметок успеха |
|---|---|---:|
| status | desktop, matrix | 2 |
| sync | apk-view, desktop, dex-index, engines, matrix, twins, twins-diff | 13 |
| profile | matrix | 1 |
| packages | matrix | 1 |
| details | matrix | 1 |
| select | desktop | 1 |
| preview | matrix | 1 |
| cancel | dex-index, matrix | 2 |
| settings | desktop | 2 |
| navigate | desktop | 2 |
| files | desktop | 1 |
| snapshot | matrix | 1 |
| history | twins, twins-diff | 2 |
| update | desktop | 1 |
| policy | matrix | 1 |
| analyze_device | matrix | 1 |
| assess_risk | matrix | 1 |
| dependencies | matrix | 1 |
| explain_package | matrix | 1 |
| recommend | matrix | 1 |
| compare_packages | matrix | 1 |
| compare_devices | twins, twins-diff | 4 |
| permissions | matrix | 1 |
| performance | matrix | 1 |
| storage | matrix | 1 |
| restore_selected | matrix | 1 |
| rollback | matrix | 1 |
| presets | desktop | 1 |
| health_check | matrix | 1 |
| wireless | desktop | 1 |
| changes | matrix | 1 |
| reactivation_history | matrix | 1 |
| ota_report | matrix | 1 |
| metadata | desktop | 1 |
| view | desktop | 1 |
| trash | matrix | 1 |
| activity | desktop | 1 |
| knowledge_update | matrix | 1 |
| knowledge | matrix | 1 |
| archive_versions | matrix | 1 |
| verify_apk | matrix | 1 |
| privacy_profile | matrix | 1 |
| privacy_report | matrix | 1 |
| dex_scan | matrix | 1 |
| firmware | matrix | 1 |
| scenario | matrix | 1 |
| graph | matrix | 1 |
| package_links | matrix | 1 |
| jadx_setup | desktop | 1 |
| dex_engines_setup | engines | 1 |
| decompile_dex | desktop | 1 |
| dex_classes | dex-index | 1 |
| dex_methods | dex-index, engines | 6 |
| dex_compare | dex-index, engines | 17 |
| dex_references | dex-index | 1 |
| dex_sources | desktop | 2 |
| dex_quality_report | desktop | 1 |
| dex_search | desktop | 2 |
| dex_export | desktop | 2 |
| oem_catalog | matrix | 1 |
| oem_profile | matrix | 1 |
| oem_audit | matrix | 1 |
| dependency_tree | matrix | 1 |
| dependency_paths | matrix | 1 |
| apk_manifest | matrix | 1 |
| apk_certificates | apk-view | 2 |
| apk_resources | apk-view | 4 |
| apk_components | matrix | 1 |
| predict_impact | matrix | 1 |
| simulate_removal | matrix | 1 |
| validate_plan | matrix | 1 |
| system_health | matrix | 1 |
| recovery_kit | matrix | 1 |
| profile_dependencies | matrix | 1 |

## Сравнение inspect с CLI

На исходной сборке FC2E7A3C… выполнен отдельный [сценарий --compare-cli](TESTING.md#сверка-режима-inspect-между-mcp-и-cli). [Журнал 97 проверок](inspect-1cf9b6f.txt) содержит 49 успешных проверок через MCP и 48 через CLI. Единственное отличие списков — cancel. В MCP он прервал активный package_links, одноразовый CLI запускался для каждого другого запроса независимо. Во всех 48 парах совпали тип ответа, для объектов также ключи верхнего уровня и типы значений. Совпали проверяемые скалярные идентификаторы. Изменяемые показатели и вложенные результаты целиком не сравнивались. Сеанс восстановления ожидал подтверждения и в это время не менял состояние эмулятора.

## Дополнительная проверка восстановления

Отдельная сборка Windows x64 на d35cec5 с тем же кодом приложения, SHA-256 `B6A9E2732C465C2D0B199595860C5ECF33D6FEFB803D1D4AD5098AECA1B24B2D`. Запуск [--recovery-only](TESTING.md#восстановление-через-mcp-на-одном-api36) в новом хранилище с заранее заданным advanced. Только одноразовый Api36 на 5584. Повышение уровня доступа в этом сценарии не проверяется.

| Инструмент | Наблюдение |
|---|---|
| backup_apk | Новая копия com.android.egg для владельца, 2 193 859 байт. SHA-256 совпал с указанным выше. Последняя версия в archive_versions соответствует ответу. |
| inspect_archive | В системном диалоге выбран файл .apk с байтами нового объекта. Совпали пакет и SHA-256. |
| archive_transfer | Экспорт и импорт с вводом тестовой фразы в локальном окне. Списки файлов и результаты верификации совпали, идентификаторы архивов разные. |
| safe_apply | После подтверждения отключения создан снимок и аварийный комплект. Повторный recovery_kit дал тот же SHA-256. Режим владельца изменился с 1 на 3. |
| emergency_restore | Получено recovery.verified. По dumpsys package режим владельца вернулся к 1. Во втором профиле 10 пакет остался установлен с enabled=0. |

Сценарий --recovery-only завершился по 20-минутному таймеру клиента во втором окне удаления без подтверждения. Этот запуск не зачтён как полное восстановление. После закрытия stdin процесс приложения завершился, в тестовом хранилище установлен read. До и после тайм-аута совпали boot_id, состояния com.android.egg и списки активных и отключённых пакетов обоих профилей.

## Отмена и перезагрузка

[Журнал --reboot-only](reboot-1cf9b6f.txt), сборка c65959d с тем же кодом приложения, SHA-256 `D80183C6179C985EDFF4B50D2C2352683536C073CFC3DCCC4A3B5D678F93095A`. Сценарий завершился с кодом 0. Новое хранилище, исходный режим advanced, тот же одноразовый Api36. При переходах review → clear и review → remove клиент получил вторую стадию через status и запросил cancel. В обоих случаях apply вернул ошибку cancelled, окно закрылось, статус стал свободным, boot_id и enabled=1 не изменились.

| Инструмент | Наблюдение |
|---|---|
| apply | Проверены отключение без очистки и повторное включение только в профиле 0. В каждом вызове совпал отпечаток с preview и подтверждено одно изменение. |
| reboot | После перезагрузки изменился boot_id. Оба профиля доступны, у владельца сохранилось enabled=3. После включения вернулось enabled=1. В профиле 10 сохранилось enabled=0. |

В конце статус и файл режима показали read. Отдельная сверка списков активных и отключённых пакетов обоих профилей с исходными показала ноль различий.

## Оставшиеся проверки

В совокупности получены успешные ответы от 81 из 82 инструментов в трёх сборках с одним кодом приложения. Остался успешный вызов install_apk. В этом прогоне проверялись только отдельные варианты действий. Полный паритет с интерфейсом и CLI требует отдельной приёмки.
