# CheKakDroidTrim 1.6.1

- Исправлено зависание окна, когда клиент MCP временно перестаёт читать большой ответ. В Windows до приёма команд приложение может восстановить WebView2 дважды. При сбое после начала сеанса команды не повторяются.
- Откат партии учитывает выбранный профиль и перепроверяет все цели до первой записи. Если состояние изменилось, синхронизируйте список и проверьте новый план. Вернуться в режим чтения можно даже при устаревшем списке.
- Улучшены навигация с клавиатуры, длинные диалоги подтверждения и отчёты о зависимостях. В просмотрщике APKS можно оценить выбор частей для устройства, а при сравнении DEX проверить инструкции выделения объекта и выброса исключения.
- Если чтение APK оборвалось, перед повторным копированием приложение проверяет контрольную сумму на том же устройстве. Запись на Android автоматически не повторяется.

[Испытания WebView2](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.6.1/docs/ACCEPTANCE-14e4d85.md) · [82 инструмента MCP](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.6.1/docs/MCP-7ee2117.md) · [Руководство](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.6.1/README.md)

Анализируйте только пакеты, которые вправе проверять. Диагностика и декомпилированный код могут попасть в контекст клиента MCP.

**Сохраните данные приложений отдельно.** Снимки восстанавливают состояния пакетов, а резервные копии APK содержат установочные файлы. Декомпиляция может быть неполной. Испытания Android проводились исключительно на эмуляторах.

Проверяйте SHA256SUMS.txt и аттестации GitHub. **Нет подписи издателя Windows, Apple Developer ID и нотарификации macOS.** Неподписанный MSIX предназначен для тестов. Для обычной установки Windows используйте setup.exe или MSI для вашей архитектуры.

### English

This release fixes a WebView freeze when an MCP client pauses reading a large reply. Windows can recover from two browser failures before accepting requests. Batch rollback respects the selected profile and validates all targets before writing. The release also improves keyboard navigation, APKS previews and DEX inspection.

Android testing used emulators only. Back up app data separately. Decompilation can be incomplete. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or macOS notarization is provided. The unsigned MSIX is for testing. [English guide](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v1.6.1/docs/EN.md).
