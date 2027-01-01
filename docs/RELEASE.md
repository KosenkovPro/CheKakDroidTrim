# CheKakDroidTrim 2.10.0

[Изменения с 2.9.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.9.0...v2.10.0) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.10.0.md)

- «Найти лишнее» показывает кандидатов для ручной проверки. Пять встроенных подсказок работают и без внешнего каталога. Наличие приложения в списке не гарантирует безопасность удаления.
- В карточке видны назначение, возможные последствия, причина оценки и источник. К встроенным 44 записям добавлены 28 описаний на русском и английском языках. Искать можно по названию, идентификатору и тексту встроенных описаний.
- В фильтре оценки пять групп. Защищённые роли, известные активные зависимости, конфликтующие оценки, неполное чтение ролей и устаревшие данные исключают приложение из рекомендаций. Связи каталогов проверяются в обоих направлениях для выбранного профиля.
- В MCP и CLI используйте recommend, assess_risk, packages, knowledge и details. Формат ответов дополнен полями decision, reasons, description и knowledge.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

The review list now explains its suggestions and includes five built-in optional features even without external catalogs. Package cards show sources, known dependencies and potential effects. The built-in catalog grows from 44 to 72 entries in Russian and English. Search descriptions or filter by review, keep, check, unknown and inactive. Recommendations require a complete role scan and exclude known active consumers in either direction of catalog declarations. These are review suggestions only. MCP and CLI expose the same evidence and filters.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
