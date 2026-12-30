# CheKakDroidTrim 2.3.0

[Изменения с 2.2.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.2.0...v2.3.0) · [Примеры UI, MCP и CLI](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v2.3.0/docs/MCP.md) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.3.0.md)

В Центре появился раздел «Проверка сборок и движков». Оба новых инструмента работают без выбранного устройства и доступны через MCP и CLI, в том числе в режиме inspect.

- dex_engines_status сверяет SHA-256 файлов JADX, dex2jar, CFR и Vineflower без загрузки и запуска Java. Для декомпиляции нужен JDK 17+.
- build_compare принимает два отчёта из сводок заданий Desktop release. Исполняемый файл, пакеты и ведомость зависимостей сравниваются отдельно. Происхождение файлов проверяется через аттестации.
- В trim-core вынесены проверки DEX-запросов, диагностика исходников, проверка подписантов и состава APK, подготовка комплекта возврата. Сборка фиксирует порядок аргументов макроса локализации. [Результаты повторных сборок](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.3.0.md) относятся к конкретным запускам. Побайтовое совпадение всех установщиков не гарантируется.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

Open Build and engine checks in the analysis center or use two new read-only tools via CLI and MCP. dex_engines_status verifies installed engine files offline without executing Java. build_compare compares executable and distribution hashes from separate Desktop release runs for one target and commit. Hash equality alone does not establish provenance. Installer bytes can differ.

DEX selection and diagnostics, APK signer and split checks, and recovery kit preparation now run in trim-core. Localization code generation uses stable argument ordering.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
