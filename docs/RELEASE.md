# CheKakDroidTrim 2.9.0

[Изменения с 2.8.0](https://github.com/KosenkovPro/CheKakDroidTrim/compare/v2.8.0...v2.9.0) · [Приёмка](https://github.com/KosenkovPro/CheKakDroidTrim/blob/main/docs/ACCEPTANCE-2.9.0.md)

- Интерфейс на 12 языках. Добавлены китайский с упрощённой и традиционной письменностью, испанский, немецкий, французский, португальский, итальянский, японский, корейский, турецкий и польский. Русский и английский сохранены.
- Выберите язык в верхнем меню. Автоматический режим учитывает язык WebView, регион и письменность китайской локали. При неизвестной локали используется английский. Выбор сохраняется между запусками.
- В MCP и CLI используйте settings с ключом language.zh-Hans или language.zh-Hant и значением true. В status видны доступные варианты, выбранный режим и текущий язык.
- Переводы поставляются с приложением. Для новых языков использован машинный перевод с ручной правкой основных действий и предупреждений. Проверка носителями всех языков не проводилась. Описания из внешних каталогов, технические сообщения и справка могут оставаться на исходном языке.

Испытания Android только на эмуляторах. Проверяйте SHA256SUMS.txt и аттестации GitHub. Подписи издателя Windows, Apple Developer ID и нотарификация macOS отсутствуют. MSIX предназначен для испытаний.

## English

The interface now supports 12 languages, including Simplified and Traditional Chinese. Choose a language from the top menu or follow the WebView locale with English fallback. The selection persists across sessions. MCP and CLI expose the same choices via settings and status. New offline translations are machine-assisted with manual edits to key actions and warnings. Some technical messages, help and package descriptions remain in their source language.

## 中文

界面现已支持简体中文和繁体中文。可在顶部菜单中选择语言，或根据系统环境自动选择。无法识别语言时默认使用英语。翻译已内置，部分技术信息和应用说明保留原文。

介面現已支援繁體中文和簡體中文。可在頂端選單選擇語言，也可依系統環境自動選擇。無法辨識語言時預設使用英文。部分技術資訊和應用程式說明保留原文。

Android tests used emulators only. Verify SHA256SUMS.txt and GitHub attestations. No Windows publisher signature, Apple Developer ID signature or notarization. MSIX is for testing.
