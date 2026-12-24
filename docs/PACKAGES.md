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

## Проверка выпуска

Для проверки из исходного кода версии 1.6.1 понадобятся Python 3 и GitHub CLI с поддержкой `gh attestation verify --source-digest`. Сверьте полный идентификатор коммита с доверенной копией исходного кода. Затем выполните из корня проекта

```sh
python -I packaging/test-verify-release.py
python -I packaging/verify-release.py 387468e6fd052e31a3069793a4e9cd9b3595e4bc
```

Сценарий скачивает файлы в target/github-v1.6.1, проверяет привязку тега к коммиту, список и размеры файлов, SHA-256 по GitHub и SHA256SUMS.txt, рецепты Arch, ведомости CycloneDX и аттестацию каждого файла из списка. Сохранённые файлы используются повторно с той же проверкой. При несовпадении суммы уберите повреждённый файл из этого каталога перед повторным запуском.

Для подготовки следующей версии сопровождающий запускает сценарий из обновлённого дерева с идентификатором нового коммита выпуска и флагом `--update-manifests`. Только после успешной проверки всех файлов сценарий обновит локальные манифесты WinGet, Scoop и Homebrew. Отправка в независимые каталоги выполняется отдельно.
