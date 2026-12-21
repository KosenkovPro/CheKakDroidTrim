# Покрытие Rust перед выпуском 2.0.0

Локальный прогон на Windows x64, rustc 1.100.0, LLVM 23.1.5. В обычном прогоне прошли 18 и 114 тестов. Из 24 пропущенных отдельно запущены 8 тестов набора подписанных APK и проверка опубликованного установщика без запуска. Измеряется доля исполняемых строк производственного кода, для которых llvm-cov сообщил ненулевой счётчик. Результат не измеряет покрытие ветвей, тесты Edge, JavaScript или код самой Android.

| Группа | Строк выполнено | Всего | Покрытие | Порог |
|---|---:|---:|---:|---:|
| Ядро | 839 | 910 | 92.20% | 80% |
| Критические модули | 4801 | 5315 | 90.33% | 90% |

## Состав критической группы

Выбран консервативный перечень целых модулей обработки команд, проверки пакетов, полномочий, изменений и возврата состояния. В него входит всё ядро. Остальные части приложения, включая серверные модули анализа DEX и интерфейс, не входят в этот показатель. Наличие покрытия строки не доказывает правильность её работы. При добавлении новых операций нужно пересмотреть перечень.

| Модуль | Выполнено | Всего | Не выполнено | Покрытие |
|---|---:|---:|---:|---:|
| [src/updates.rs](../src/updates.rs) | 238 | 300 | 62 | 79.33% |
| [src/dispatch.rs](../src/dispatch.rs) | 285 | 342 | 57 | 83.33% |
| [src/lab.rs](../src/lab.rs) | 267 | 308 | 41 | 86.69% |
| [src/safe.rs](../src/safe.rs) | 315 | 354 | 39 | 88.98% |
| [src/mcp.rs](../src/mcp.rs) | 338 | 376 | 38 | 89.89% |
| [core/src/manifest.rs](../core/src/manifest.rs) | 126 | 157 | 31 | 80.25% |
| [src/main.rs](../src/main.rs) | 304 | 335 | 31 | 90.75% |
| [src/knowledge.rs](../src/knowledge.rs) | 164 | 194 | 30 | 84.54% |
| [src/archive.rs](../src/archive.rs) | 319 | 342 | 23 | 93.27% |
| [src/containers.rs](../src/containers.rs) | 149 | 172 | 23 | 86.63% |
| [src/privacy_profile.rs](../src/privacy_profile.rs) | 221 | 239 | 18 | 92.47% |
| [core/src/health.rs](../core/src/health.rs) | 188 | 205 | 17 | 91.71% |
| [src/transfer.rs](../src/transfer.rs) | 199 | 214 | 15 | 92.99% |
| [src/vault.rs](../src/vault.rs) | 265 | 279 | 14 | 94.98% |
| [src/oem.rs](../src/oem.rs) | 89 | 100 | 11 | 89.00% |
| [core/src/data.rs](../core/src/data.rs) | 76 | 85 | 9 | 89.41% |
| [src/mcp/browser.rs](../src/mcp/browser.rs) | 38 | 47 | 9 | 80.85% |
| [src/mcp/status.rs](../src/mcp/status.rs) | 41 | 50 | 9 | 82.00% |
| [core/src/lib.rs](../core/src/lib.rs) | 319 | 327 | 8 | 97.55% |
| [core/src/actions.rs](../core/src/actions.rs) | 130 | 136 | 6 | 95.59% |
| [src/selection.rs](../src/selection.rs) | 119 | 124 | 5 | 95.97% |
| [src/apk_manifest.rs](../src/apk_manifest.rs) | 102 | 106 | 4 | 96.23% |
| [src/mcp/access.rs](../src/mcp/access.rs) | 84 | 88 | 4 | 95.45% |
| [src/containers/toc.rs](../src/containers/toc.rs) | 74 | 77 | 3 | 96.10% |
| [src/guard.rs](../src/guard.rs) | 156 | 159 | 3 | 98.11% |
| [src/recovery.rs](../src/recovery.rs) | 96 | 99 | 3 | 96.97% |
| [src/containers/xapk.rs](../src/containers/xapk.rs) | 99 | 100 | 1 | 99.00% |

Количество профилей CLI и MCP составляет 104. Файлы получены с одноразового Api36. Проверены отказы по всем 82 инструментам, подтверждения действий и итоговое восстановление com.android.egg. Для воспроизведения необходимы локальные подтверждения. Подробности в [методике](TESTING.md).

## Воспроизведение

~~~powershell
rustup component add llvm-tools-preview
python docs/measure-coverage.py --core-only --enforce
python docs/build-apk-corpus.py
python -I docs/build-bundle-corpus.py
python -I docs/build-xapk-corpus.py
python docs/measure-coverage.py --apk-corpus --public-release --avd --recovery --enforce
~~~

[Сценарий](measure-coverage.py) компилирует каждый тестовый исполняемый файл через cargo rustc --profile test с instrument-coverage. Требуются Python 3.9+, Rust и зависимости настольного приложения. При запуске только ядра зависимости Tauri не нужны. Результаты сохраняются в target/coverage. Файлы core.lcov и desktop.lcov содержат исходный экспорт. Файлы core-summary.json и summary.json содержат показатели и номера непокрытых строк. Для подсчёта берутся записи DA. Исключаются core/src/tests.rs, src/oem_lab.rs, src/archive/corpus.rs и блоки тестов с атрибутами test и cfg(test) по отступам rustfmt. С параметром --apk-corpus отдельно запускаются восемь тестов с локальными APK, APKS и XAPK. Параметр --public-release отдельно включает скачивание опубликованного установщика 1.4.0 и проверку его аттестации через gh в PATH. Понадобится сеть. Их счётчики объединяются с обычным прогоном через llvm-profdata. Требования к SDK и Java описаны в [TESTING.md](TESTING.md). Для дополнительного запуска на Windows x64 нужен единственный одноразовый эмулятор Api36 на порту 5584. Параметр --avd включает запуск отдельных процессов CLI и MCP, анализ манифеста и зависимостей, проверку прогноза последствий. Флаг --recovery дополнительно отключает и восстанавливает com.android.egg для пользователя 0. Применяется отдельный идентификатор приложения store.chekak.droidtrim.lab. Для этих запусков компилируется двоичный файл release с instrument-coverage и trim_coverage. Перед выходом он сохраняет счётчики LLVM. Пустой профиль прерывает замер. При экспорте llvm-cov передаются оба исполняемых файла. Версия компилятора, платформа и условная компиляция могут менять число строк.

Параметр --enforce возвращает ошибку для любого непройденного порога в выбранном наборе. Сейчас в CI для Windows x64 включён порог ядра. Перед выпуском необходим полный прогон с обоими порогами. Локальный прогон с --enforce прошёл оба порога. Запас критической группы в строках при текущем знаменателе равен 17.
