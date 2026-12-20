# Установка через менеджеры пакетов

Манифесты публикуются в репозитории проекта. Официальный список WinGet, основной каталог Scoop и Homebrew Cask ведут независимые команды. Установка по короткому имени без подключения источника проекта не предполагается.

Все пакеты требуют Android Platform Tools. Windows требует WebView2. Издатель не подписывал файлы с помощью Authenticode или Apple Developer ID. Нотарификация Apple не выполнялась. Проверяйте аттестации GitHub для скачанных дистрибутивов.

## WinGet

Скачайте [манифесты](winget/) из репозитория в один каталог. Если ваша политика разрешает локальные манифесты, из корня загруженного проекта выполните

```powershell
winget validate --manifest .\docs\winget
winget install --manifest .\docs\winget
```

## Scoop

```powershell
scoop bucket add chekak https://github.com/KosenkovPro/CheKakDroidTrim.git
scoop install chekak/chekakdroidtrim
```

## Homebrew

```sh
brew tap kosenkovpro/droidtrim https://github.com/KosenkovPro/CheKakDroidTrim.git
brew install --cask kosenkovpro/droidtrim/chekakdroidtrim
```

Для установки через менеджер пакетов отключите встроенное обновление в настройках. Обновляйте программу тем же менеджером.
