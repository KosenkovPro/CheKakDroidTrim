# CheKakDroidTrim 2.8.0

[Изменения с 2.7.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.7.0...v2.8.0) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.8.0.md)

- Откройте карточку активного приложения или выделите несколько активных пакетов и нажмите «Мастер удаления». Проверьте устройство, профиль и список. На следующем шаге видны риски и зависимости. До начала операции можно вернуться назад.
- Мастер блокирует изменение защищённых пакетов, пакетов с высокой оценкой риска и известных активных зависимостей. Это дополнительная проверка, гарантий безопасности для конкретной прошивки нет.
- Перед пробным отключением приложение проверяет Android, сохраняет снимок, APK и комплект восстановления. Для удаления после проверки требуется отдельное подтверждение. Отказ запускает попытку возврата. В отчёте доступно восстановление по снимку. Личные данные не копируются и могут быть потеряны.
- В MCP и CLI используйте safe_apply с preview=true для просмотра или wizard=true для пошагового запуска. Существующие вызовы без этих параметров совместимы с предыдущей версией.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

The removal wizard reviews one profile, checks known risks and dependencies, backs up APKs and a snapshot, then tries disabling and checks Android health. Removal requires a separate approval. Declining it triggers an attempted rollback. The result links to snapshot recovery. App data is excluded and can be lost. In MCP and CLI use safe_apply with preview=true for a plan or wizard=true for guided execution.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
