# CheKakDroidTrim 2.0.1

[Изменения с 2.0.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.0.0...v2.0.1)

- Ограничение фоновой работы и возврат для группы из 2–10 приложений. Выделите приложения и откройте отчёт о приватности. Перед подтверждением проверьте список, включая скрытые фильтром строки.
- В MCP и CLI инструмент privacy_profile принимает additionalPackages. Для записи требуется digest предварительного плана и локальное подтверждение.
- При сбое приложение пытается вернуть проверенные ограничения в обратном порядке. Отмена останавливает запись. При потере связи или неполном возврате проверьте состояние каждого пакета. Восстановление APK не восстанавливает удалённые данные.
- Клавиатурный переход к содержимому, объявления состояния и перенос длинных команд в диалогах. Расширены проверки архивов и аварийного возврата.

[266 шаблонов UI, CLI и MCP](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v2.0.1/docs/ACTIONS-2.0.1.md) · [Протокол приёмки](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.0.1.md)

Проверены Android API 26–37 и сценарий с экранным диктором Orca в Linux при масштабах 125–250%. Испытания Android проводились только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

Select 2–10 apps and preview background restrictions or rollback from the privacy report. MCP and CLI accept additionalPackages in privacy_profile. Group writes require the exact preview digest and local consent. If a restriction fails, verified changes are reversed where possible. Cancellation stops writes. Recheck uncertain outcomes before retrying. APK restoration cannot recover deleted data.

Keyboard navigation, status announcements and dialog wrapping have been improved. Android testing used emulators only. Verify GitHub attestations and SHA256SUMS.txt. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
