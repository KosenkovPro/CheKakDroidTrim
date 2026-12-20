CheKakDroidTrim управляет системными приложениями Android через ADB без root. Поддерживаются несколько устройств и профилей, каталоги UAD и UAD NG, сравнение снимков, журнал, русский и английский интерфейс и локальный MCP с 16 инструментами.

| Система | Файл |
|---|---|
| Windows x64 | x64-setup.exe |
| Linux x64 | amd64.deb для Debian и Ubuntu или amd64.AppImage |
| macOS, Apple Silicon | aarch64.dmg |
| macOS, Intel | x64.dmg |

Установите [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools) отдельно. Выберите adb в настройках, если приложение не нашло его автоматически. Для Windows нужен WebView2. Контрольные суммы приведены в SHA256SUMS.txt.

**Перед изменениями сделайте резервную копию данных.** Снимок сохраняет состояния пакетов. Он не возвращает данные приложений. Перед подтверждением проверьте устройство, профили и команды.

Сценарии с Android проверялись на Windows. Для Linux и macOS это первые сборки с автоматическими тестами. Приложение не подписано сертификатом издателя, нотаризация Apple не выполнялась. Для AppImage используйте ручное обновление через GitHub Releases.

[Руководство](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v0.1.1/README.md) · [MCP](https://github.com/KosenkovPro/CheKakDroidTrim/blob/v0.1.1/docs/MCP.md)
