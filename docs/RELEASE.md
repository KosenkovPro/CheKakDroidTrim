# CheKakDroidTrim 2.7.0

[Изменения с 2.6.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.6.0...v2.7.0) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.7.0.md)

- Простой вид открывается по умолчанию. Выберите «Найти лишнее», чтобы проверить кандидатов на отключение, или откройте отключённые и удалённые приложения. Счётчики относятся к текущему профилю с учётом фильтра избранного.
- В карточке видны назначение, известные зависимости и действия «Отключить», «Удалить», «Вернуть». Для групповых действий в простом виде весь выбор должен быть видимым и подходить для операции. Удаление может привести к потере данных.
- Меню «Вид» переключает простой, расширенный и экспертный интерфейсы без изменения разрешений. Для языка доступны русский, английский и автоматический выбор по языку WebView. Для остальных локалей используется английский.
- Новые варианты navigate и settings доступны в MCP и CLI. В details добавлена оценка пакета.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

Simple view opens by default. Review suggestions, disabled apps and removed apps in the active profile. App cards show known dependencies and separate Disable, Remove and Restore buttons. Review suggestions are not a guarantee of safety. Removal can delete app data. Switch between Simple, Advanced and Expert without changing device permissions. Choose Russian, English or automatic language detection with English fallback. MCP and CLI expose the same choices via navigate and settings, plus package assessment in details.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
