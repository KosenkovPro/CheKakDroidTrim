# CheKakDroidTrim 2.1.0

[Изменения с 2.0.1](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.0.1...v2.1.0) · [Примеры UI, MCP и CLI](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v2.1.0/docs/MCP.md) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.1.0.md)

- В Центре можно узнать, какие поставщики службы останутся после исключения пакетов. Отчёт показывает альтернативы, циклы и потерю необязательной службы. В CLI и MCP используйте profile_dependencies с serviceQueries и exclude.
- В сравнении методов DEX появились адреса Smali, переходы, цели switch, диапазоны перехвата исключений, вызовы и операции записи. Сопоставляйте их со структурой Java через dex_compare с engines=true.
- Если JADX вернул заглушку, приложение показывает доступное восстановленное тело и сохраняет исходные результаты движков. В AndroidParagraphIntrinsics выделение объекта без вызова конструктора показано вставкой DEX.
- На эмуляторе сверены прогнозы с привязкой к службам трёх тестовых APK. Для проблемной ветки конструктора сравнены эффекты и исключения на 18 входах.

Прогноз отражает видимость ADB. Права конкретного клиента могут отличаться. Восстановленный листинг с DEX предназначен для чтения. Эквивалентность произвольного Java-кода не гарантируется.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

Preview service providers, alternative implementations, cycles and optional losses in the analysis center or via profile_dependencies with serviceQueries and exclude. ADB visibility does not guarantee client access.

DEX comparisons now expose original offsets, control flow, handlers and effects. Enable engines in dex_compare to inspect Java syntax landmarks and recovered listings alongside raw engine output. Inline DEX preserves allocation without inventing a constructor call. This is a reading aid. Tests compared the isolated placeholder branch on 18 inputs.

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
