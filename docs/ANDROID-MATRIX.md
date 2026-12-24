# Проверка ядра на Android API 26–37

## Регрессия 6d44c79, 24 декабря 2026

[Матрица на GitHub](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776) выполнила 12 заданий на отдельных эмуляторах. По журналам проверены выбранные образы, инвентаризация без ошибок, результаты 13 проверок, чтение счётчиков CPU и сети и повторная сверка при имитации конфликта. На каждом образе [тест](../core/tests/avd.rs) отключил мини-игру у владельца, проверил смену идентификатора загрузки, сохранение отключения, отказ устаревшего плана и включение. В конце тест вернул системный режим по умолчанию через pm default-state. Переход настройки во всех 12 случаях составил 0 → 3 → 1 → 0.

| API | Образ | ABI | Системные пакеты | Диагностика | Пакет | Исходный enabled |
|---:|---|---|---:|---:|---|---:|
| [26](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832644) | google_apis | x86_64 | 97 | 13/13 | com.android.egg | 0 |
| [27](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832090) | google_apis | x86 | 99 | 13/13 | com.android.egg | 0 |
| [28](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832565) | google_apis | x86_64 | 109 | 13/13 | com.android.egg | 0 |
| [29](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832590) | google_apis | x86_64 | 176 | 13/13 | com.android.egg | 0 |
| [30](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832686) | google_apis | x86_64 | 200 | 13/13 | com.android.egg | 0 |
| [31](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832618) | google_apis | x86_64 | 176 | 13/13 | com.android.egg | 0 |
| [32](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832658) | google_apis | x86_64 | 180 | 13/13 | com.android.egg | 0 |
| [33](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832825) | google_apis | x86_64 | 205 | 13/13 | com.android.egg | 0 |
| [34](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832634) | google_apis | x86_64 | 223 | 13/13 | com.android.egg | 0 |
| [35](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832698) | google_apis | x86_64 | 241 | 13/13 | com.android.egg | 0 |
| [36](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832771) | google_apis | x86_64 | 248 | 13/13 | com.android.egg | 0 |
| [37](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817776/job/159478832892) | google_apis | x86_64 | 264 | 13/13 | com.android.egg | 0 |

Матрица использует Google APIs. Она не проверяет прошивки производителей. [Установка из архива через графический интерфейс и MCP](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51597817769/job/159478832448) проверялась отдельно на API 36.

## Чтение и диагностика

[Запуск GitHub Actions](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361) на ревизии eb43d0a. Ссылки в таблице ведут к отдельным заданиям. Для каждого API [сценарий](avd-ci.sh) создаёт одноразовый AVD в отдельном окружении. [Тест](../core/tests/avd.rs) проверяет единственный эмулятор, имя AVD, признак QEMU, фактический API и текущего пользователя. Затем читает системные пакеты, проверяет состояние пакета android, диагностику профиля 0 и отказ для отсутствующего профиля 900.

| API | Образ | ABI | Системные пакеты профиля 0 | Проверки со статусом ok |
|---:|---|---|---:|---:|
| [26](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608839) | google_apis | x86_64 | 97 | 13/13 |
| [27](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608828) | google_apis | x86 | 99 | 13/13 |
| [28](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608825) | google_apis | x86_64 | 109 | 13/13 |
| [29](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608850) | google_apis | x86_64 | 176 | 13/13 |
| [30](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644609088) | google_apis | x86_64 | 200 | 13/13 |
| [31](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608815) | google_apis | x86_64 | 176 | 13/13 |
| [32](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644609207) | google_apis | x86_64 | 180 | 13/13 |
| [33](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608987) | google_apis | x86_64 | 205 | 13/13 |
| [34](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608749) | google_apis | x86_64 | 223 | 13/13 |
| [35](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608943) | google_apis | x86_64 | 241 | 13/13 |
| [36](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608478) | google_apis | x86_64 | 248 | 13/13 |
| [37](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608814) | google_apis | x86_64 | 264 | 13/13 |

Результат относится к чтению состояния и диагностике ядра. Изменения пакетов, восстановление, обновления OTA и интерфейс требуют отдельных испытаний. Здесь нет физических устройств и прошивок сторонних производителей. [Симуляции OEM](OEM-MATRIX.md) учитываются отдельно.

Для повтора используйте [Android emulator matrix](../.github/workflows/android.yml). Команда cargo test без явного выбора игнорируемого теста не обращается к эмулятору.

## Отключение, перезагрузка и возврат пакета

В [первом прогоне 4689ca6](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51569757259) немедленная перезагрузка после подтверждённого отключения привела к потере изменения на API 26–29 и 31–37. До перезагрузки Android сообщал enabled=3, после загрузки вернул 0. Полный цикл прошёл только на API 30. В [Android 10](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-10.0.0_r1/services/core/java/com/android/server/pm/PackageManagerService.java#L2114-L2124) запись настроек пакетов отложена. Это возможное объяснение. Системные файлы эмуляторов напрямую не проверялись.

В [повторном прогоне b810788](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339) ядро ждёт 12 секунд перед отправкой reboot. Пауза снижает риск потери изменений, но не гарантирует запись на всех прошивках. В приложении до отправки команды можно отменить операцию. После ожидания приложение повторно сверяет устройство, профили и режим доступа.

При TRIM_ROUNDTRIP=1 на одноразовых эмуляторах GitHub Actions тест проверяет исходный режим, отключает один пакет пользователя 0 и сопоставляет dumpsys с инвентаризацией. После смены boot_id проверяет сохранение отключения, отказ устаревшего плана и включение через ядро. Возврат из явного включения (1) в режим по умолчанию (0) выполняет сам тест. Этот прогон не проверяет safe_apply, OTA или прошивки OEM.

В повторном прогоне прошли 12 из 12 заданий. Во всех журналах для com.android.egg зафиксированы значения enabled 0 → 3 → 3 после перезагрузки → 1 → 0. Журналы доступны для [API 26](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390141283), [API 27](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390141058), [API 28](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390141012), [API 29](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390141079), [API 30](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390141177), [API 31](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390141032), [API 32](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390141104), [API 33](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390140538), [API 34](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390140990), [API 35](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390140998), [API 36](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390140966), [API 37](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51571217339/job/159390140968).

[Повтор после дополнения ядра для возврата режима по умолчанию](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/51572897532) на 9a20259 также завершился успешно на всех 12 API. Проверку самого механизма отката выполняет [отдельный тест на Api36](TESTING.md#восстановление-исходного-режима-включения).
