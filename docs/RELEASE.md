# CheKakDroidTrim 2.2.0

[Изменения с 2.1.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.1.0...v2.2.0) · [Примеры UI, MCP и CLI](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v2.2.0/docs/MCP.md) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.2.0.md)

- В Центре откройте «Прошивка и OTA». Отчёт отдельно показывает смену сборки Android, перезагрузку и смену слота A/B. Для старых снимков недостающие данные останутся неизвестными.
- Выберите два снимка и укажите третий или current после синхронизации. Отчёт покажет, какие состояния пакетов вернулись к исходным и где остались расхождения. Для сравнения нужен тот же профиль. Проверка не восстанавливает данные приложений.
- В MCP и CLI используйте ota_report с параметрами transition и recovery. Способ обновления указывает оператор. Снимки не доказывают установку OTA. Приложение не прошивает устройство.
- В каталог добавлено распознавание Polestar. На устройствах без батареи мониторинг пропускает фиктивные показания заряда и температуры, когда Android явно сообщает об отсутствии аккумулятора. Образы производителей не входят в поставку.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

Compare Android builds, boots and A/B slots in the analysis center or use ota_report via MCP and CLI. Set transition to record the operator's update method. With two snapshots, set recovery to a third snapshot ID or current after syncing to recheck changed package states in the same profile. This checks package states only. Missing evidence stays unknown. The app cannot install firmware or infer OTA installation from snapshots. The catalog now recognizes Polestar. Performance samples omit placeholder charge and temperature when Android reports no battery. OEM images are excluded.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
