# CheKakDroidTrim 2.13.0

[Изменения с 2.12.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.12.0...v2.13.0) · [Инструкции](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v2.13.0/docs/MCP.md) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.13.0.md)

В разделе «Приватность» раскройте установленное приложение, выберите время от 5 до 60 секунд и нажмите «Начать наблюдение». Откройте приложение на Android и выполните интересующее действие. Для сравнения повторите сеанс в покое.

- В отчёте отдельно показаны новые обращения и отказы AppOps, операции, активные при замере, и изменения входящего и исходящего трафика по UID. Пропуски в данных отмечены в таблице.
- В MCP и CLI доступен privacy_watch в режиме inspect. Время по умолчанию составляет 15 секунд. Есть отмена и пояснения на русском, английском и китайском языках.
- Нужен отдельный UID приложения. Наблюдение не требует root или установки агента. Оно не перехватывает содержимое соединений и не определяет адресатов. AppOps может пропускать события. Объём трафика не доказывает проверку VPN или передачу списка приложений.

Android проверялся только на эмуляторах. Сверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

Open Privacy and select Start observation for an installed app. Exercise the app manually for 5–60 seconds. Review Android AppOps accesses, rejections, active operations and per-UID byte deltas. Use privacy_watch via MCP or CLI in inspect mode. A unique app UID is required. Events can be missed. Traffic totals reveal neither content nor destinations. Android tests used emulators only. Verify GitHub attestations and SHA256SUMS.txt. No Windows publisher signature, Apple Developer ID or notarization. MSIX is for testing.

## 中文

在隐私页面展开已安装的应用，选择开始观察，在 5 至 60 秒内手动操作应用。报告分别显示 AppOps 访问、拒绝、正在运行的操作和 UID 流量变化。MCP 和 CLI 均支持 privacy_watch。需要独立的应用 UID。事件可能漏报，流量统计无法确定内容或目的地址。仅使用 Android 模拟器测试。
