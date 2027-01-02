# CheKakDroidTrim 3.0.0

[Изменения с 2.13.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.13.0...v3.0.0) · [Руководство](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v3.0.0/docs/MCP.md) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-3.0.0.md)

- В простом режиме можно выбрать профиль очистки и указать ненужные функции. Для знакомства без телефона есть учебный профиль. Поиск по большим спискам использует ограниченный кеш.
- Мастер поддерживает разовое разрешение без смены постоянной политики. Центр восстановления напоминает о пробном отключении через 1–30 дней при синхронизации. Перед продолжением удаления приложение проверяет профиль, прошивку и сохранённые APK. Решение об удалении остаётся за пользователем. Копии APK не содержат личных данных.
- Карточка приватности сопоставляет публикации с локальным анализом APK и DEX и наблюдениями Android. В реестре 48 пакетов. Проверка обновлений по расписанию включается вручную, доступны сравнение и возврат. База знаний содержит 87 описаний.
- Можно наблюдать до пяти приложений в течение 5–1800 секунд, отменять задание, сохранять и сравнивать сеансы, экспортировать JSON, HTML и PDF. Сбор удалённых IP и портов отключён по умолчанию и зависит от доступа Android. При сохранении такие адреса остаются в отчёте. Содержание трафика не анализируется. Разрешение или соединение не доказывает отправку списка приложений.
- При потере связи с окном во время ожидания tasks/result клиент получает ошибку через 90 секунд тишины. Проверьте прежнюю задачу через tasks/get. Повторно запускать операцию автоматически не нужно.
- Доступны 13 языков, 89 инструментов MCP и CLI, из них 55 в режиме inspect. Переводы частично машинные. Android проверяется на эмуляторах.

Пакеты для Windows, Linux и macOS на x64 и ARM64 сопровождаются SHA‑256 и аттестациями GitHub. Подписи издателя Authenticode и Apple Developer ID и нотариализации macOS нет.

## English

Try cleanup and recovery in Demo. Personalize recommendations, grant one-time approval, set a trial reminder and review verified APKs before deciding whether to remove an app. APK backups exclude app data. Compare registry sources, APK evidence and runtime events. Monitor up to five apps for 30 minutes and export JSON, HTML or PDF. Optional IP and port observations may be unavailable and do not show payloads. Scheduled registry checks are opt-in. The interface supports 13 languages with some machine translation. All Android tests use emulators. GitHub attestations and SHA-256 are provided. No Windows publisher signature, Apple Developer ID signature or macOS notarization.

## 中文

可在演示模式中练习清理与恢复。支持一次性授权、试停用提醒和删除前的 APK 验证。APK 备份不包含个人数据。隐私页面可对照来源、静态分析和运行记录，最多同时观察五个应用，最长 30 分钟，可导出 JSON、HTML 和 PDF。远程地址记录和定期更新检查默认关闭。仅使用 Android 模拟器测试。提供 GitHub 构建证明和 SHA-256，无 Windows 发布者签名、Apple Developer ID 签名或 macOS 公证。
