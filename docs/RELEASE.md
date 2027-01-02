# CheKakDroidTrim 3.1.0

[Изменения с 3.0.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v3.0.0...v3.1.0) · [Руководство](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v3.1.0/docs/MCP.md) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-3.1.0.md)

- В базе знаний теперь **1000 пакетов** вместо 87. Добавлены 589 идентификаторов из UAD-ng, 277 из F-Droid и 47 из предыдущей редакции реестра. Доступны поиск по источнику и советы перед отключением. Назначение, предположенное по ID пакета, отмечено в тексте.
- В [реестре приватности](https://github.com/KosenkovPro/CheKakPrivacyRegistry) **300 пакетов** вместо 48. Для 252 новых записей указаны версия, дата добавления и отпечатки APK и сертификата из индекса F-Droid. Искать можно по разрешению QUERY_ALL_PACKAGES, версии или SHA-256. Наличие разрешения не доказывает чтение списка приложений, передачу сведений или поиск VPN. Совпадение ID не удостоверяет установленную сборку.
- Записи доступны локально в интерфейсе, MCP и CLI через knowledge и privacy_registry. Сохранены 89 инструментов и 13 языков. Часть переводов машинная. Правила защиты системных компонентов сохранены.

Android проверялся только на эмуляторах. Приёмка проверяет работу справочников. Индивидуальные испытания удаления всех 1000 приложений не проводились.

Для Windows, Linux и macOS доступны x64 и ARM64. Проверяйте SHA256SUMS.txt и аттестации GitHub. Нет подписи издателя Authenticode, подписи Apple Developer ID и нотариализации macOS. Неподписанный MSIX предназначен для испытаний.

## English

The knowledge base now covers 1,000 package IDs. The privacy registry covers 300, including 252 new F-Droid manifest records with build and signer information. Search by source, QUERY_ALL_PACKAGES, reviewed version or SHA-256. A declared permission does not establish collection or transmission. Package matches do not verify installed binaries. All features are available in the UI, MCP and CLI. Emulator testing only. No Windows publisher signature, Apple Developer ID signature or notarization.

## 中文

知识库现有 1000 个软件包，隐私登记表包含 300 个软件包。新增 252 条 F-Droid 清单记录，支持按权限、版本或 SHA-256 搜索。声明权限不代表实际读取或上传了应用列表，包名匹配也不能验证已安装的版本。界面、MCP 和 CLI 均可使用。仅在模拟器上测试。没有 Windows 发布者签名、Apple Developer ID 签名或 macOS 公证。
