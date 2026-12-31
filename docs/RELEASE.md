# CheKakDroidTrim 2.6.0

[Изменения с 2.5.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.5.0...v2.6.0) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.6.0.md)

- В псевдокоде DEX стрелки влево связывают входной регистр с последней записью, источником копии и вызовом, который вернул значение. Для числовых констант показаны биты.
- В UI откройте «Псевдокод по регистрам DEX». В MCP и CLI используйте dex_compare и поле effects.events[].inputs. Дополнительные движки не нужны. Трассировка ограничена прямолинейными участками.
- На эмуляторах Polestar и Google отдельно проверяем состояния защищённых пакетов и различия профилей через PackageManager.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

DEX comparison traces register inputs to writes, copies, constants and call results within straight-line blocks. The UI, MCP and CLI expose the same links. Emulator tests now cross-check protected packages and profile differences against PackageManager on Polestar and Google images.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
