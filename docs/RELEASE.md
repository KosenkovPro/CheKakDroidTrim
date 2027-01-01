# CheKakDroidTrim 2.11.0

[Изменения с 2.10.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.10.0...v2.11.0) · [Реестр](https://github.com/KosenkovPro/CheKakPrivacyRegistry/releases/tag/v2.11.0) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.11.0.md)

В разделе «Приватность» можно проверить системные и пользовательские приложения выбранного профиля или изучить каталог без подключения телефона. Сопоставление выполняется локально.

- 30 карточек по исследованию RKS Global и ещё 12 продуктов общих издателей. Для RuStore отдельно приведена политика конфиденциальности.
- Поиск по приложению, пакету и издателю. Фильтры по теме и виду доказательств, история наблюдений, переходы к источникам и связанным продуктам.
- Русские, английские и китайские пояснения. В MCP и CLI доступен новый инструмент privacy_registry с правами чтения.

Совпадение пакета не подтверждает поведение установленной версии. Общий издатель не доказывает сбор данных. Реестр не меняет рекомендации по удалению. Автоматической загрузки обновлений реестра нет.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

На локальном стенде Windows наблюдались отдельные сбои запуска WebView2 в стороннем модуле RTSSHooks64.dll. Повторные проверки прошли. Подробности в протоколе приёмки.

## English

Privacy now checks both system and user-installed apps locally. Explore 30 historical research records and 12 publisher links in the UI or with privacy_registry in MCP and CLI. Search, filter evidence and inspect source history in Russian, English or Simplified Chinese. Matching a package or publisher cannot establish behavior on this build. The snapshot is bundled and does not change removal advice.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.

The Windows lab saw intermittent WebView2 startup failures in the third-party RTSSHooks64.dll module. Repeat tests passed.

## 中文

新增隐私页面，可在本地查询系统应用和用户安装的应用。收录 30 款研究样本及 12 款同一发布者的相关产品。支持来源追溯、历史记录、主题和证据筛选。MCP 和 CLI 提供 privacy_registry 工具。包名匹配不代表验证了当前版本，同一发布者也不代表行为相同。
