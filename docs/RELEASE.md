# CheKakDroidTrim 2.0.0

[Изменения с 1.7.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v1.7.0...v2.0.0)

- В анализе зависимостей видны противоречия и цепочки затронутых пакетов. Симуляция OEM работает без ADB.
- Сравнение DEX помогает выбрать представление метода и проверить обработчики исключений. Эквивалентность Java исходному байткоду не гарантируется.
- Отчёт о приватности сопоставляет манифест, выданные разрешения и признаки активности. Мониторинг поддерживает 120 точек и показывает пропуски.
- Аварийный комплект отклоняет неоднозначные снимки. Перед распаковкой и восстановлением APK приложение проверяет свободное место. При нехватке места на Android интерфейс показывает подсказку, MCP и CLI возвращают `INSTALL_FAILED_INSUFFICIENT_STORAGE`. Сохраняйте данные приложений отдельно.
- При первом открытии диалога архива в Windows приложение ждёт готовности WebView2 и может восстановить окно до передачи запроса. Журнал MCP показывает состояния операций. При потере готового ответа проверьте состояние устройства до повтора.
- Обновлены русские и английские карточки базы знаний. Поддержка конкретной прошивки требует отдельной проверки.

### Ограничения

Android проверялся только на эмуляторах API 26–37. Симуляции OEM и переход между образами Google Play не подтверждают установку OTA или совместимость с конкретной прошивкой. Для сложных методов DEX возможны заглушки и псевдокод. Восстановление APK не возвращает удалённые данные. Проверены критические сценарии трёх интерфейсов. Полная матрица параметров и испытания с дикторами продолжаются. Независимые сборки могут отличаться побайтно.

Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. Для Windows используйте setup.exe или MSI. MSIX предназначен для испытаний.

## English

Review dependency chains, try offline OEM property samples, inspect DEX control flow and compare permission evidence. Record up to 120 samples. Recovery checks snapshot ambiguity and APK staging capacity. The UI explains insufficient storage on Android, and MCP and CLI preserve `INSTALL_FAILED_INSUFFICIENT_STORAGE`. Back up app data separately. On Windows the first archive picker request waits for WebView2 to settle before dispatch. Check device state before repeating an operation whose response was lost.

Android tests used emulators only (API 26–37). OEM simulations and SDK image upgrades do not validate vendor firmware or OTA installation. Complex DEX methods may yield stubs or pseudocode. Restoring APKs does not recover deleted data. Full parameter coverage, screen reader testing and bit-for-bit reproducibility remain open.

Verify GitHub attestations and SHA256SUMS.txt. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
