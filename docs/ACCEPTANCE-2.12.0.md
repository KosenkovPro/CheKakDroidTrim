# Приёмка 2.12.0

[Интерфейсы и ограничения](MCP.md) · [Изменения](RELEASE.md) · [Методика реестра](https://github.com/KosenkovPro/CheKakPrivacyRegistry/blob/v2.11.0/README.md)

## Локальные проверки

Все испытания Android выполнялись на эмуляторах. В изолированной сессии Api36 на emulator-5584 включён режим чтения. Физических устройств не было. Проверяемые APK не запускались анализатором.

- [WebView2](privacy-scan-ui-lab.ps1) открыл отчёт com.android.egg, показал classes.dex и вернулся к списку. Проверены поиск и переход между продуктами издателя. [Edge](test.cjs) проверяет оба вида анализа с тестовыми ответами, сопоставление карточки, экранирование разметки и совместимость со старым отчётом приватности.
- [CLI и MCP](privacy-scan-lab.cjs) вернули одинаковые результаты для com.android.egg (1 DEX), store.chekak.translator.debug.test (4 DEX), com.android.settings (3 DEX) и com.android.vending (7 APK, 8 DEX). SHA-256 всех частей сверены с sha256sum на эмуляторе. Отдельно проверен отказ для недопустимого ID.
- [Выбор файлов в Windows](privacy-file-lab.ps1) проверен для APK из эмулятора и отдельно извлечённого classes.dex через CLI и MCP. Хеш DEX совпал в обоих отчётах. Самостоятельному DEX не присвоена карточка пакета.
- Пройдено 208 тестов Rust и 65 тестов JavaScript. В стандартном локальном запуске пропущен 41 тест Rust. Проверены схемы 87 инструментов и 53 инструмента режима inspect.
- Два аварийных отчёта WebView2 в ходе испытаний Windows указывали на RTSSHooks64.dll. Добавлена ограниченная замена окна до готовности интерфейса при раннем завершении WebView2, без повторного выполнения команд. Повторный сценарий интерфейса прошёл. Внешний модуль не менялся, устранение его сбоя не заявлено.

## Границы интерпретации

Для сопоставления используется неизменённый снимок CheKakPrivacyRegistry 2.11.0. На образе не было APK исследованных продуктов. Сопоставление по темам и связи издателей проверялись на тестовых данных. Реальные пакеты эмулятора использованы для проверки извлечения признаков. Эти тесты не подтверждают передачу данных и не воспроизводят исследования RKS Global.

## Приёмка и публикация на GitHub

Коммит [0d1fd46](https://github.com/KosenkovPro/CheKakDroidTrim/commit/0d1fd467bb2eb24d84f1c9ff18fb4cb31d665b72) прошёл [матрицу эмуляторов Android API 26–37](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/53171658032), [проверку обновления Windows](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/53171658054) и [проверку сборок и переходов между версиями](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/53171658188) на Windows, Linux и macOS для x64 и ARM64.

Из того же коммита выполнена [релизная сборка](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/53174465331). [Проверка обновления и отката опубликованных пакетов](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/53174465327) прошла после перезапуска задания macOS ARM64, для которого GitHub не выделил исполнителя с первой попытки.

Из [стабильного релиза](https://github.com/KosenkovPro/CheKakDroidTrim/releases/tag/v2.12.0) скачаны 27 файлов и SHA256SUMS.txt. У всех 27 совпали SHA-256 со списком, контрольными суммами GitHub и [обеими сборками](BUILD-COMPARE-2.12.0.json). Для каждого проверена аттестация GitHub по коммиту, ветке main и release.yml. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.
