# CheKakDroidTrim 2.5.0

[Изменения с 2.4.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.4.0...v2.5.0) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.5.0.md)

- В сравнении методов появился псевдокод по регистрам DEX. Видны привязки this и параметров, условия, аргументы вызовов, записи полей и массивов, а также регистры результатов. Данные берутся из байткода и доступны при ошибках декомпиляторов. Для проверки полного потока инструкций используйте Smali.
- CLI и MCP возвращают те же данные через dex_compare. Дополнительные движки для этой функции не требуются.
- Расширены испытания изоляции профилей и восстановления пакетов после перезагрузки на эмуляторах Polestar API 28 и 29.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

DEX comparison now maps parameters to physical registers, shows branch conditions and call operands, and links results to move-result instructions. The UI, MCP and CLI expose the same event data. This is a partial listing for comparison with Smali. Polestar emulator checks now cover profile isolation across a reboot.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
