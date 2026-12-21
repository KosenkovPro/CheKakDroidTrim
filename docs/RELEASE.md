# CheKakDroidTrim 1.6.0

- Перед изменениями можно проверить зависимости системных пакетов и манифесты split APK, посмотреть прогноз последствий и выполнить пробное отключение с аварийным комплектом.
- Добавлены версии архивов, шифрованный перенос, выборочное восстановление, анализ APK, APKS, APKM и XAPK. Метаданные сторонних архивов могут отличаться. Файлы OBB не имеют подтверждения подписью APK.
- Для DEX доступны поиск, экспорт и сравнение методов по Smali, JADX, CFR и Vineflower. Восстановленный код может быть неполным. Для дополнительных движков нужен JDK 21.
- В Центре доступны профили ограничений, наблюдения AppOps, сравнение замеров и снимков прошивок, каталог знаний и асинхронные задачи.
- 82 инструмента MCP, 23 варианта асинхронного запуска, Resources и Prompts. Локальные подтверждения привязаны к устройству, профилю и запросу.
- При аварийном завершении браузера WebView2 во время запуска MCP приложение один раз пересоздаёт окно до приёма команд. При зависании status возвращается ошибка через 30 секунд. Ответы с опозданием отбрасываются.
- Испытания Android проводились только на эмуляторах. Симуляции 36 семейств OEM не подтверждают совместимость с конкретной серийной прошивкой.

Обрабатывайте только пакеты, которые вправе анализировать. Полученный код и диагностика могут включать конфиденциальные данные. При чтении через MCP они могут попадать в контекст клиента.

[Каталог проверенных сборок](https://kosenkovpro.github.io/CheKakDroidTrim/) содержит только испытанные на эмуляторах сценарии.

Для проверки архива установите Java и Android SDK Build Tools. Установка доступна для удалённого системного приложения при совпадении сборки и подписи системного оригинала. Изменения кода приложения могут затронуть другие профили. Перед установкой проверьте профиль и пакет.

В «Центре» доступны режим доступа, проверка устройства, сравнение профилей и снимков, список отключённых и удалённых системных пакетов, откат партий, сценарии и подключение по Wi-Fi. Все новые инструменты доступны локально через MCP и CLI.

**Новые устройства открываются только для чтения. Ранее выбранные режимы сохраняются.** Проверьте серийный номер и профиль. Если нужны изменения, выберите режим в «Центре». Начните с отключения одного приложения. Любая оценка риска может быть неполной, особенно на модифицированных прошивках.

| Платформа | Окончание имени файла |
|---|---|
| Windows x64 / ARM64 | x64-setup.exe / arm64-setup.exe или portable.exe, MSI (ru-RU, en-US), неподписанный MSIX |
| Debian, Ubuntu x64 / ARM64 | amd64.deb / arm64.deb |
| Linux x64 / ARM64 | AppImage, RPM, Flatpak, PKGBUILD |
| macOS Intel / Apple Silicon | x64.dmg / aarch64.dmg |

Нужны [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools) и, для Windows, WebView2. Portable запускается без установки и хранит настройки в профиле ОС. Для чтения имён, значков и проверки совместимости APK установите Android SDK Build Tools с aapt. Программа использует ANDROID_HOME или ANDROID_SDK_ROOT.

**Сделайте отдельную резервную копию данных.** Откат меняет только состояния пакетов. Копии APK сохраняют установочные файлы без данных. Возврат через Android зависит от наличия пакета в системе. Не отключайте приложения, назначение которых неизвестно.

Проверяйте SHA256SUMS.txt и аттестации сборок GitHub. Для встроенной установки следующих обновлений нужен настроенный GitHub CLI. Ручная установка доступна через Releases. **Нет подписи издателя Windows, Apple Developer ID и нотарификации macOS.** Основные испытания ADB проводились на эмуляторах под Windows. Сопряжение по коду проверено через проброс портов эмулятора. Проверки установщиков в CI не заменяют тестирование на каждом компьютере.

[Отчёт приёмки](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.6.0/docs/ACCEPTANCE-1.6.md) · [Руководство](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.6.0/README.md) · [English](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.6.0/docs/EN.md) · [MCP](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.6.0/docs/MCP.md)

### English

Release 1.6.0 adds dependency and impact analysis, reversible changes and recovery kits, versioned APK backups, method comparison, privacy controls, measurements, and 82 MCP tools. Windows can recover a failed WebView2 window once before processing requests. The status timeout does not retry changes. Android testing used emulators only. Back up app data separately. Windows binaries lack publisher signatures and macOS builds lack Developer ID signing and notarization. Verify GitHub attestations and SHA256SUMS.txt.
