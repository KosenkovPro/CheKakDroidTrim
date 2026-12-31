# CheKakDroidTrim 2.4.0

[Изменения с 2.3.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.3.0...v2.4.0) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.4.0.md)

- При заглушке JADX в режиме auto приложение повторяет разбор того же метода в FALLBACK. Исходная диагностика сохраняется. Псевдокод следует сверять со Smali.
- Каталог OEM дополнен профилями Volvo, Renault, Ford, Amazon, XREAL и PICO. Совпадение имени производителя служит подсказкой. Привилегии пакетов определяются отдельно.
- Изменения доступны в UI, MCP и CLI через dex_compare, oem_catalog и oem_audit.
- Стабилизированы идентификаторы и даты MSI, изменена упаковка образов macOS.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

JADX auto retries stub methods in FALLBACK mode alongside the original diagnostics. Treat this as pseudocode and compare it with Smali. Six new OEM profiles are available through the UI, MCP and CLI. Updated MSI and macOS packaging for reproducibility.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
