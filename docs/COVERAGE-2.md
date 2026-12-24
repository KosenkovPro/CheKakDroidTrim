# Покрытие Rust перед выпуском 2.0.0

## Проверка split APK и восстановления, Windows x64, Api36, 24 декабря 2026

Замер для кода приложения [bef6a27](https://github.com/KosenkovPro/CheKakDroidTrim/commit/bef6a27). Rust 1.100.0. [Инструкция](TESTING.md#замер-покрытия-с-проверкой-отката) и [сценарий](measure-coverage.py).

```powershell
python -u -I docs/measure-coverage.py --apk-corpus --public-release --avd --fresh --faults --enforce
```

| Группа | Выполнено | Всего | Покрытие | Порог |
|---|---:|---:|---:|---:|
| Ядро, 7 файлов | 1023 | 1121 | 91,26% | 80% |
| Критические модули, включая ядро, 37 файлов | 6632 | 7264 | 91,30% | 90% |

Обычный запуск прошли 24 теста ядра и 145 тестов приложения. Из пропущенных отдельно прошли 12 тестов корпуса APK, проверка опубликованной версии, выбор частей APKS, применение с полным и выборочным восстановлением и проверка возврата после сбоев. Прогон включал сбой WebView2 и остановку чтения ответов MCP. На одноразовом Api36 временно отключались пакеты com.android.egg и com.android.dreams.basic. Полное аварийное восстановление с флагом `--recovery` в этот замер не входит.

В таблице учтены исполняемые строки Rust из записей DA экспорта LLVM после исключения тестов. Порог применяется ко всей группе по сумме строк. Это не оценка покрытия ветвей, JavaScript или всего приложения. Данные для сверки после запуска находятся в `target/coverage/summary.json`, `core.lcov` и `desktop.lcov` в том же каталоге.

| Файл | Выполнено | Всего |
|---|---:|---:|
| `core/src/actions.rs` | 130 | 136 |
| `core/src/counters.rs` | 91 | 103 |
| `core/src/data.rs` | 76 | 85 |
| `core/src/health.rs` | 229 | 249 |
| `core/src/identity.rs` | 34 | 42 |
| `core/src/lib.rs` | 337 | 349 |
| `core/src/manifest.rs` | 126 | 157 |
| `src/apk_manifest.rs` | 100 | 103 |
| `src/apk_manifest/splits.rs` | 78 | 81 |
| `src/archive.rs` | 370 | 391 |
| `src/containers.rs` | 184 | 210 |
| `src/containers/apkm.rs` | 18 | 18 |
| `src/containers/selection.rs` | 432 | 446 |
| `src/containers/toc.rs` | 78 | 81 |
| `src/containers/toc/delivery.rs` | 105 | 114 |
| `src/containers/xapk.rs` | 103 | 104 |
| `src/dispatch.rs` | 376 | 452 |
| `src/firmware.rs` | 32 | 32 |
| `src/guard.rs` | 154 | 159 |
| `src/knowledge.rs` | 171 | 198 |
| `src/lab.rs` | 342 | 388 |
| `src/links.rs` | 148 | 156 |
| `src/main.rs` | 319 | 353 |
| `src/mcp.rs` | 407 | 446 |
| `src/mcp/access.rs` | 84 | 88 |
| `src/mcp/browser.rs` | 84 | 99 |
| `src/mcp/reference.rs` | 78 | 79 |
| `src/mcp/status.rs` | 41 | 52 |
| `src/oem.rs` | 92 | 103 |
| `src/privacy_profile.rs` | 231 | 256 |
| `src/reactivation.rs` | 194 | 200 |
| `src/recovery.rs` | 116 | 119 |
| `src/safe.rs` | 349 | 390 |
| `src/selection.rs` | 204 | 213 |
| `src/transfer.rs` | 204 | 221 |
| `src/updates.rs` | 238 | 300 |
| `src/vault.rs` | 277 | 291 |

В группу добавлены проверка метаданных APKM и проверка состава split APK. [Замер для ceb8f0c](https://github.com/KosenkovPro/CheKakDroidTrim/blob/6d1af5d/docs/COVERAGE-2.md) для 35 файлов дал 6277 из 6894 строк критической группы и 1014 из 1108 строк ядра.

Предыдущий [замер для 300d135](https://github.com/KosenkovPro/CheKakDroidTrim/blob/300d135/docs/COVERAGE-2.md) для тех же 35 файлов дал 6206 из 6820 строк критической группы и 1014 из 1108 строк ядра.

[Предыдущий прогон 1e13a54](ACCEPTANCE-1e13a54.md#покрытие-строк-rust) охватывает 29 критических модулей. Для повторного запуска используйте [инструкцию с проверкой отката](TESTING.md#замер-покрытия-с-проверкой-отката).

## Исторический замер

Код приложения 7ee2117. Локальный прогон на Windows x64, rustc 1.100.0, LLVM 23.1.5. В обычном прогоне прошли 18 и 126 тестов. Из 32 пропущенных отдельно запущены 12 тестов набора подписанных APK и проверка опубликованного установщика без запуска. Измеряется доля исполняемых строк производственного кода, для которых llvm-cov сообщил ненулевой счётчик. Результат не измеряет покрытие ветвей, тесты Edge, JavaScript или код самой Android.

| Группа | Строк выполнено | Всего | Покрытие | Порог |
|---|---:|---:|---:|---:|
| Ядро | 839 | 910 | 92.20% | 80% |
| Критические модули | 4929 | 5458 | 90.31% | 90% |

## Состав критической группы

Выбран консервативный перечень целых модулей обработки команд, проверки пакетов, полномочий, изменений и возврата состояния. В него входит всё ядро. Остальные части приложения, включая серверные модули анализа DEX и интерфейс, не входят в этот показатель. Наличие покрытия строки не доказывает правильность её работы. При добавлении новых операций нужно пересмотреть перечень.

| Модуль | Выполнено | Всего | Не выполнено | Покрытие |
|---|---:|---:|---:|---:|
| [src/updates.rs](../src/updates.rs) | 238 | 300 | 62 | 79.33% |
| [src/dispatch.rs](../src/dispatch.rs) | 289 | 350 | 61 | 82.57% |
| [src/lab.rs](../src/lab.rs) | 291 | 335 | 44 | 86.87% |
| [src/mcp.rs](../src/mcp.rs) | 358 | 398 | 40 | 89.95% |
| [src/safe.rs](../src/safe.rs) | 326 | 365 | 39 | 89.32% |
| [src/main.rs](../src/main.rs) | 308 | 341 | 33 | 90.32% |
| [core/src/manifest.rs](../core/src/manifest.rs) | 126 | 157 | 31 | 80.25% |
| [src/knowledge.rs](../src/knowledge.rs) | 171 | 198 | 27 | 86.36% |
| [src/containers.rs](../src/containers.rs) | 161 | 186 | 25 | 86.56% |
| [src/archive.rs](../src/archive.rs) | 323 | 342 | 19 | 94.44% |
| [src/privacy_profile.rs](../src/privacy_profile.rs) | 221 | 239 | 18 | 92.47% |
| [core/src/health.rs](../core/src/health.rs) | 188 | 205 | 17 | 91.71% |
| [src/transfer.rs](../src/transfer.rs) | 199 | 214 | 15 | 92.99% |
| [src/mcp/browser.rs](../src/mcp/browser.rs) | 53 | 67 | 14 | 79.10% |
| [src/vault.rs](../src/vault.rs) | 265 | 279 | 14 | 94.98% |
| [src/mcp/status.rs](../src/mcp/status.rs) | 41 | 52 | 11 | 78.85% |
| [src/oem.rs](../src/oem.rs) | 89 | 100 | 11 | 89.00% |
| [core/src/data.rs](../core/src/data.rs) | 76 | 85 | 9 | 89.41% |
| [core/src/lib.rs](../core/src/lib.rs) | 319 | 327 | 8 | 97.55% |
| [core/src/actions.rs](../core/src/actions.rs) | 130 | 136 | 6 | 95.59% |
| [src/guard.rs](../src/guard.rs) | 154 | 159 | 5 | 96.86% |
| [src/selection.rs](../src/selection.rs) | 144 | 149 | 5 | 96.64% |
| [src/apk_manifest.rs](../src/apk_manifest.rs) | 102 | 106 | 4 | 96.23% |
| [src/mcp/access.rs](../src/mcp/access.rs) | 84 | 88 | 4 | 95.45% |
| [src/containers/toc.rs](../src/containers/toc.rs) | 78 | 81 | 3 | 96.30% |
| [src/recovery.rs](../src/recovery.rs) | 96 | 99 | 3 | 96.97% |
| [src/containers/xapk.rs](../src/containers/xapk.rs) | 99 | 100 | 1 | 99.00% |

Количество профилей CLI и MCP составляет 103. Файлы получены с одноразового Api36. Проверены отказы по всем 82 инструментам, подтверждения действий и итоговое восстановление com.android.egg. Для воспроизведения необходимы локальные подтверждения. Подробности в [методике](TESTING.md).

## Воспроизведение

~~~powershell
rustup component add llvm-tools-preview
python docs/measure-coverage.py --core-only --enforce
python docs/build-apk-corpus.py
python -I docs/build-bundle-corpus.py
python -I docs/build-xapk-corpus.py
python docs/measure-coverage.py --apk-corpus --public-release --avd --recovery --fresh --enforce
~~~

[Сценарий](measure-coverage.py) компилирует каждый тестовый исполняемый файл через cargo rustc --profile test с instrument-coverage. Требуются Python 3.9+, Rust и зависимости настольного приложения. При запуске только ядра зависимости Tauri не нужны. Результаты сохраняются в target/coverage. Файлы core.lcov и desktop.lcov содержат исходный экспорт. Файлы core-summary.json и summary.json содержат показатели и номера непокрытых строк. Для подсчёта берутся записи DA. Исключаются core/src/tests.rs, src/oem_lab.rs, src/archive/corpus.rs и блоки тестов с атрибутами test и cfg(test) по отступам rustfmt. С параметром --apk-corpus отдельно запускаются двенадцать тестов с локальными APK, APKS и XAPK. Параметр --public-release отдельно включает скачивание опубликованного установщика 1.4.0 и проверку его аттестации через gh в PATH. Понадобится сеть. Их счётчики объединяются с обычным прогоном через llvm-profdata. Требования к SDK и Java описаны в [TESTING.md](TESTING.md). Для дополнительного запуска на Windows x64 нужен единственный одноразовый эмулятор Api36 на порту 5584. Параметр --avd включает запуск отдельных процессов CLI и MCP, анализ манифеста и зависимостей, проверку прогноза последствий. Флаг --recovery дополнительно отключает и восстанавливает com.android.egg для пользователя 0. С --fresh используется новый идентификатор store.chekak.droidtrim.coveragetest с числовым суффиксом и начальным режимом safe. Для этих запусков компилируется двоичный файл release с instrument-coverage и trim_coverage. Перед выходом он сохраняет счётчики LLVM. Пустой профиль прерывает замер. При экспорте llvm-cov передаются оба исполняемых файла. Версия компилятора, платформа и условная компиляция могут менять число строк.

Параметр --enforce возвращает ошибку для любого непройденного порога в выбранном наборе. Сейчас в CI для Windows x64 включён порог ядра. Перед выпуском необходим полный прогон с обоими порогами. Локальный прогон с --enforce прошёл оба порога. Запас критической группы в строках при текущем знаменателе равен 16.
