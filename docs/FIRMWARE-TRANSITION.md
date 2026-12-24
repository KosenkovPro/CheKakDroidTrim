# Смена сборки Android 16 на Api36

На Windows x64 в Android Emulator 36.4.10 выполнен переход между двумя образами Google Play x86_64 с сохранением диска данных. В журнале PackageManager зарегистрирован переход от `BP22.250221.010/13193326` к `BE2A.250530.026.D1/13818094`. Оба отпечатка и выборка состояний и версий доступны в [данных теста](firmware-36-diff.json). Образы SDK заменялись при остановленном AVD. OTA-пакет не устанавливался. Сторонние сборки OEM в этот прогон не входят.

| Параметр | Ревизия 5 | Ревизия 7 |
|---|---|---|
| Исправления безопасности | 2025-03-05 | 2025-07-05 |
| API | 36 | 36 |
| Пользователи и serialNo | 0 → 0, 10 → 10 | 0 → 0, 10 → 10 |
| Системных пакетов в каждом профиле | 243 | 249 |
| OEM, согласованность сигналов, признаки альтернативных систем | Google, consistent, unknown | Google, consistent, unknown |

## Результат

Перед остановкой первой сборки тест отключил com.android.egg у владельца и com.android.dreams.basic у пользователя TrimFirmware. После перехода до запуска приложения оба пакета оставались отключены. Затем тест включил com.android.dreams.basic только в профиле 10. Источник этой активации известен. Приписывать её обновлению Android нельзя.

| Проверка через MCP | Профиль 0 | Профиль 10 |
|---|---:|---:|
| Появилось пакетов | 6 | 6 |
| Исчезло пакетов | 0 | 0 |
| Код версии вырос | 29 | 29 |
| Код версии уменьшился | 0 | 0 |
| Переход Disabled → Enabled | 0 | 1 |
| Различных затронутых пакетов | 35 | 36 |
| Из них без записей испытаний на целевой сборке | 35 | 36 |

События `reactivation_history` для новой сборки проверены по профилям и двум отпечаткам. После сохранения второго снимка тест вернул com.android.egg в Enabled. CLI увидел это отдельным событием в рамках одной сборки. Обе исходные цели в конце включены. В режиме read приложение не меняло состояния пакетов. Два отключения и возврат выполнял [испытательный сценарий](firmware-transition.cjs) через ADB на одноразовом эмуляторе.

Сборка приложения для этапов before и after имела SHA-256 `5B714F8E2A87311C602A1936CC7E89DCE74243B13EFAD1654C72792F491B3EE0`. Исходное сравнение показало 35 различий в таблице кодов версий. После разделения на группы выполнен этап verify с теми же двумя снимками и SHA-256 приложения `9F1669B3EFEE833915C6B3CD6AB6BD9A2DEE60B88227AF5E70E0C3EFF4ABA80C`. Состав каждой группы сверялся с прямым сравнением записей в файлах. По обоим профилям проверены `changes`, `ota_report` и обратное направление. У владельца ответы обоих инструментов полностью совпали в CLI и MCP. Двуязычный интерфейс проверен отдельно в Edge с имитацией транспорта.

## Повторение

1. Используйте новый каталог ANDROID_AVD_HOME под именем `sdk-transition-<буквы или цифры>`, новый Api36 на порту 5584 без других подключённых устройств. В каталоге нужен только одноразовый стенд. Образы Google Play x86_64 для API 36 берутся из [ревизии 5](https://dl.google.com/android/repository/sys-img/google_apis_playstore/x86_64-36_r05.zip) и [ревизии 7](https://dl.google.com/android/repository/sys-img/google_apis_playstore/x86_64-36_r07.zip). Распакуйте в разные каталоги. Для каждой загрузки используйте `-avd Api36 -port 5584 -no-snapshot -sysdir <каталог с system.img и vendor.img>`. Диск данных должен сохраняться после остановки. Не используйте чужие AVD или данные.
2. Загрузите ревизию 5, отключите сеть, убедитесь в наличии только пользователя 0. На выделенном эмуляторе создайте профиль командой `adb -s emulator-5584 shell pm create-user TrimFirmware`. Ожидается ID 10. В PowerShell задайте переменные и соберите приложение из корня проекта.

```powershell
$id = 'store.chekak.droidtrim.firmwaretest' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$env:TAURI_CONFIG = @{identifier=$id} | ConvertTo-Json -Compress
$env:TRIM_FIRMWARE_AVD = 'emulator-5584'
cargo build --locked --release --bin CheKakDroidTrim
if ($LASTEXITCODE) { throw 'Build failed' }
$env:TRIM_COVERAGE_EXE = (Resolve-Path target/release/CheKakDroidTrim.exe).Path
node docs/firmware-transition.cjs before
```

3. После PASS before синхронизируйте файловую систему и остановите эмулятор. Сохраните локальную копию всего одноразового каталога Api36.avd. При первом запуске ревизии 7 Android Emulator создал новое состояние без профиля 10. На этом этапе не запускайте приложение. Остановите AVD. В нашем прогоне мы сохранили и этот чистый диск отдельно, затем перенесли из первой копии согласованный набор `userdata-qemu.img`, `userdata-qemu.img.qcow2`, `encryptionkey.img` и `encryptionkey.img.qcow2` в остановленный одноразовый AVD ревизии 7. Все диски и ключи остаются на стенде.
4. Снова загрузите ревизию 7 без Quick Boot, отключите сеть. При наличии первоначального профиля 10 сразу выполните `node docs/firmware-transition.cjs after` в том же окружении. Проверка требует записи PackageManager с обоими отпечатками в журнале загрузки и обоих отключённых пакетов. После PASS after выполните `node docs/firmware-transition.cjs verify`. Эта фаза повторяет сравнение без изменения Android. Проверьте включение обоих пакетов и остановите стенд.
5. Для автономного повтора запустите `node --test docs/firmware.test.cjs`. Фикстура включает только 36 затронутых пакетов. Порядок значений в массивах соответствует списку packages. Время в автономном тесте задаёт только порядок сборок.

| SHA-256 | Ревизия 5 | Ревизия 7 |
|---|---|---|
| system.img | `aeff012340ed0ee5013b48b89a634dfdbc94dd53e4a3d5ba224fe2596636179c` | `f72e0e86bc3476abcabd9437cad6459a7a515d585e219fd8fbb6de07b435258d` |
| vendor.img | `1978063dd3c72c05f90f2a6f1b8f72f80b5a93586f52cb180f8918b87e3b57c5` | `e7acbd58e5db6faf995d4af47d2078ea793ad4499287f0c2fb3ef906553ae046` |

## Reading the reports

The Center tab, MCP and CLI distinguish state changes from version changes. Use `ota_report` or `changes` with `id` for the older snapshot and `other` for the newer one. Select the matching profile first. Without `other`, the target is the latest synchronized inventory.

The raw `versions` list includes newly listed packages. Use `versionChanges.higher` and `lower` for changes in numeric version codes, `added` and `missing` for inventory differences and `unknown` for entries without reliable codes. A null result means the versions or profiles cannot be compared. Reversing the inputs reverses the direction and suppresses reactivation claims. In `ota_report`, `compatibility.affected` counts distinct packages with state or numeric version changes. A package without a matching test record appears in `untestedChanges`.

The emulator migrated real user data between two Android 16 builds. The controlled reactivation happened after boot. This test does not demonstrate OTA package delivery, an automatic app reactivation or compatibility with a third-party OEM image.
