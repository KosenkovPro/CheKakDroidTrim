# CheKakDroidTrim 1.7.0

[Все изменения с 1.6.1](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v1.6.1...v1.7.0)

### Что изменилось

- **Сравнение устройств.** В Центре можно выбрать разные номера профилей на двух устройствах. Таблица отдельно показывает изменения состояния, версии и пакеты, найденные только с одной стороны. Неизвестные версии видны отдельно. В отчётах о снимках и прошивках обновление версии отделено от новой установки.
- **Подтверждение изменений.** Приложение проверяет, не заменён ли профиль Android под прежним номером. При изменении сборки, состава пакетов или подтверждённого плана потребуется повторная проверка. Удаление подтверждается отдельно. При восстановлении APK видны другие профили, которые используют тот же код приложения.
- **Восстановление.** Усилена проверка зависимостей частей split APK, в том числе циклов. При просмотре APKS можно смоделировать страну и группы устройств. Аварийный комплект можно проверить локально без запуска восстановления.
- **MCP и WebView.** Инициализация протокола и запрос списка инструментов больше не требуют открытия окна. Непринятый запрос к WebView истекает через 30 секунд и не может выполниться позже. Для status возможна одна повторная доставка с защитой от дублей. Принятые команды изменения Android автоматически не повторяются. В Windows можно отменить выбор архива, пока открыт системный диалог.
- **Анализ APK и DEX.** Из заглушки JADX можно перейти к поиску подходящих методов в том же APK и сравнить альтернативные представления. Совпадение по подсказке требует проверки. Декомпиляция может быть неполной.
- **Диагностика и интерфейс.** Уточнены причины противоречий в списках Android, сравнение замеров производительности и сведения об источниках базы пакетов. Улучшена навигация с клавиатуры. При повреждении настроек сохраняется резервная копия. Из отчёта для передачи исключены аргументы команд и исходные ошибки инвентаризации.

### Для пользователей MCP и CLI

Доступны 82 инструмента, 23 поддерживают фоновые задачи. Уточните доступные параметры через `tools/list` с вашими правами.

- `compare_devices` принимает `otherUser` и `detailed`. По умолчанию сохраняется прежний массив различий.
- В `apply`, `snapshot` и `rollback` можно передать `expectedDigest` от просмотра плана. При несовпадении получите свежий план перед новым подтверждением.
- В `settings` при включении экспертного режима обязательно укажите серийный номер устройства. Номер профиля можно указать для дополнительной проверки. В `recovery_kit` добавлен `verifyKit`.
- При ошибке `-32001` смотрите `error.data.lastStage`. В CLI используется код выхода 5. Если команда уже была принята, проверьте состояние и журнал перед повтором.

[Руководство MCP и CLI](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.7.0/docs/MCP.md)

### Установка и ограничения

Windows и Linux доступны для x64 и ARM64, macOS для Intel и Apple Silicon. Для обычной установки Windows выбирайте setup.exe или MSI. Неподписанный MSIX предназначен для испытаний.

Проверяйте SHA256SUMS.txt и аттестации GitHub. **Нет подписи издателя Windows, Apple Developer ID и нотарификации macOS.** Аттестации подтверждают происхождение сборки.

Сохраняйте пользовательские данные отдельно. Снимки содержат состояния пакетов, а резервные копии APK содержат установочные файлы. Испытания Android проводились только на эмуляторах. Симуляции OEM не подтверждают работу на конкретной прошивке.

### English

Compare different Android profiles across devices, including package states, version codes and missing entries. Review profile identity and affected users before changes, validate split APK dependencies and check recovery kits offline. Follow JADX stubs to candidate methods in the same APK. Decompilation can remain incomplete.

MCP discovery now works without opening a desktop window. Unaccepted WebView calls expire after 30 seconds. Accepted changes are never replayed automatically. Check `error.data.lastStage` on -32001 and review device state before retrying. The registry still contains 82 tools, including 23 with task support. See the [English guide](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.7.0/docs/EN.md).

Back up app data separately. Android testing used emulators only. Verify SHA256SUMS.txt and GitHub attestations. **No Windows publisher signature, Apple Developer ID signature or macOS notarization.** Use setup.exe or MSI for Windows. The unsigned MSIX is for testing.
