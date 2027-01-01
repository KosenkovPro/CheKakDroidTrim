# CheKakDroidTrim 2.12.0

[Изменения с 2.11.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.11.0...v2.12.0) · [Инструкции](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v2.12.0/docs/MCP.md) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.12.0.md)

В разделе «Приватность» раскройте установленное приложение и нажмите «Анализировать APK и DEX». Для локальных файлов выберите «Открыть APK или DEX». Можно проверить базовый APK с частями или отдельный DEX. Проверяемый код не запускается.

- В отчёте видны запрошенные разрешения, правила видимости пакетов, ссылки на API перечня приложений, истории использования и сетевых интерфейсов, признаки VPN и библиотеки аналитики. У каждой части и каждого DEX есть SHA-256.
- Сравнение со снимком CheKakPrivacyRegistry 2.11.0 показывает общие темы, локальные признаки и сведения только из истории. Доступны русские, английские и китайские пояснения.
- В MCP и CLI добавлены privacy_scan для выбранного профиля и privacy_file с системным выбором файлов. Всего 87 инструментов, из них 53 доступны в режиме inspect.
- В Windows при потере WebView2 в начале запуска приложение может пересоздать окно до двух раз, пока интерфейс не готов. Уже принятые команды не повторяются. На тестовой системе наблюдались аварии стороннего модуля RTSSHooks64.dll.

Статические признаки не подтверждают фактический сбор или отправку данных. Нативный и динамически загружаемый код не исследуется. Совпадение пакета с реестром не подтверждает подлинность сборки.

Android проверялся только на эмуляторах. Сверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

Open Privacy to analyze an installed app, local APK set or standalone DEX. Inspect manifest declarations, qualified API references, SDK indicators and SHA-256 per file. Compare local topics with historical registry observations. Use privacy_scan and privacy_file from MCP or CLI. Static evidence cannot establish runtime behavior, data transfer or authenticity. Windows can recover a lost browser during initial desktop startup. Android tests used emulators only. Verify GitHub attestations and SHA256SUMS.txt. No Windows publisher signature, Apple Developer ID or notarization. MSIX is for testing.

## 中文

在隐私页面可分析已安装的应用、本地 APK 和拆分包或独立 DEX。查看权限、软件包可见性、API 引用、SDK 迹象及 SHA-256，并与历史研究对照。MCP 和 CLI 提供 privacy_scan 和 privacy_file。静态迹象无法证实实际收集或传输数据，也无法验证应用真实性。
