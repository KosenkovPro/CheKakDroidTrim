# CheKakDroidTrim · Аварийное восстановление

Сверьте SDK и отпечаток сборки со снимком. Не переключайте активный профиль во время восстановления. Если состояние пакета изменилось после просмотра, скрипт остановится. Ранее выполненные команды сохраняют силу. Только сообщение `Batch verified` означает, что повторная проверка всего списка прошла.

Перед первой записью оба сценария повторно проверяют состояние всей партии. Неоднозначные номера профилей или повторяющиеся строки целевого пакета блокируют восстановление. В Центре можно сверить пять файлов комплекта с исходным снимком и текущими шаблонами по ID папки.

Поле profileGeneration в manifest.json содержит серийный номер профиля Android. Скрипты сверяют его с данными Android. При ошибке проверки остановитесь. Android может повторно использовать ID удалённого пользователя. Не меняйте номер вручную.

Сохраните папку целиком. В manifest.json указаны устройство, сборка, профиль и выбранные пакеты. Сверьте SHA-256 с исходным отчётом приложения. Идентификаторы и названия пакетов хранятся открыто.

Нужны работающий Android Package Manager и авторизованный ADB в PATH. Проверьте устройство, особенно если адрес или номер эмулятора могли использоваться повторно. Закройте другие программы управления устройством. Из этой папки сначала выполните просмотр.

- PowerShell — `./restore.ps1`. Для применения — `./restore.ps1 -Apply`.
- POSIX shell — `sh restore.sh`. Для применения — `sh restore.sh --apply`.

Введите запрошенную строку только после сверки плана. Скрипт возвращает системные пакеты через install-existing и enable и проверяет результат. При ошибке он останавливается. Устраните причину и повторите просмотр. Данные приложений и отсутствующие в системе APK восстановить этим способом нельзя.

# Emergency recovery

Check the SDK and build fingerprint against the snapshot. Keep the same foreground profile throughout the operation. If a package state has changed since preview, the script stops. Earlier writes remain in effect. Wait for `Batch verified` to confirm that the entire list passed a second check.

Both scripts recheck the full batch before the first write. Ambiguous profile numbers or duplicate target package rows stop recovery. In Center, use the directory name to compare all five files with the original snapshot and current templates.

The profileGeneration field in manifest.json holds the Android profile serial number. Stop if the check fails. Android can reuse a deleted user's ID. Do not edit the number manually.

Keep this directory together. Review manifest.json and compare the file digests with the original application report. The kit contains plaintext device identifiers and package names. Use a trusted adb on PATH and an authorized device with a working Android Package Manager. Verify device identity if an address or emulator port has been reused. Close other device management tools.

- Preview with `./restore.ps1` or `sh restore.sh`.
- To apply, run `./restore.ps1 -Apply` or `sh restore.sh --apply` and type the requested confirmation after reviewing the plan.

Only previously enabled system packages are targeted. The script uses install-existing and enable, verifies each result and stops on errors. Correct the problem and preview again. App data and missing system APK files cannot be recovered by this kit.
