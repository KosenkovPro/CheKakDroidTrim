# CheKakDroidTrim · База знаний / Knowledge base

[Каталог](catalog.json) входит в сборку. Приложение читает его без загрузки внешних списков. Совместимые редакции можно получать отдельно из main по запросу пользователя. Дата updated относится к тексту карточки. Она не обозначает дату испытания Android. Версия каталога имеет вид ГГГГ.ММ.ДД.N, где N — номер редакции за день.

## Изменение записи

1. Укажите точный идентификатор пакета, дату и источник. Для исходных записей original указывает на прежнюю версию справочника в коде. Для новых собственных описаний project обозначает эту редакцию каталога. Это внутренние источники проекта.
2. Заполните name и impact на русском и английском языках. Опишите назначение. Не присваивайте по названию пакета оценку безопасности удаления.
3. Проверьте функцию critical в [guard.rs](../src/guard.rs). Только пакеты из явного перечня получают evidence=guard. Для остальных записей используйте editorial. Другие механизмы могут защищать их по роли или профилю OEM. Если изменился перечень, обновите ссылку sources.guard на соответствующую ревизию.
4. Увеличьте версию. Из корня проекта запустите `node --test docs/knowledge.test.cjs`. Соберите приложение для проверки новой редакции. Поиск описан в [MCP.md](../docs/MCP.md).

## Maintaining entries

The application embeds the catalog at build time. Compatible revisions can be downloaded on demand from the project main branch. Use YYYY.MM.DD.N for the catalog version and an ISO date for the last text revision of each record. Add a unique package ID and fill in name and impact in Russian and English. Cite the original project record or identify new project-authored text. Keep descriptions separate from removal recommendations.

Only explicit literals in the core critical package list qualify for guard. Update the pinned rule source when that list changes. Other entries use editorial. Runtime roles and OEM protections still apply independently. Neither category indicates a firmware test. Run `node --test docs/knowledge.test.cjs` from the repository root, then rebuild and check the search results.

## Совместимость и доставка / Compatibility and delivery

После проверки и слияния в main файл knowledge/catalog.json доступен установленным приложениям через knowledge_update. Для независимого обновления сохраняйте схему 1, точный набор источников и множество пакетов guard. Новая версия должна быть новее установленной по дате и номеру редакции. Изменения схемы, источников и правил защиты требуют совместимого выпуска приложения. Лимиты составляют 2 МиБ и 4096 записей. Загруженная редакция хранится в knowledge-v1.json в локальном каталоге данных приложения. При запуске совместимость проверяется повторно. При необходимости удалите обновление через «Версия и обновления».

Publish a reviewed catalog by merging it into main. Retain schema 1, the exact source table and the set of guard package IDs for updates independent of the application. Increment the revision, keep the file within 2 MiB and limit it to 4096 entries. The application stores knowledge-v1.json in its local data directory and validates it on startup. Invalid, incompatible or outdated files fall back to the built-in version. This update channel trusts the repository and HTTPS. It has no separate catalog signature.


## Package ID sources

[Встроенные ссылки](../ui/knowledge.js) проверены 24 декабря 2026 года. В 15 манифестах Android 14 и одном манифесте Android 10 сверено точное значение атрибута package. Например, [MediaProvider Android 10](https://android.googlesource.com/platform/packages/providers/MediaProvider/+/android-10.0.0_r1/AndroidManifest.xml) содержит com.android.providers.media, а в [Android 14](https://android.googlesource.com/platform/packages/providers/MediaProvider/+/android-14.0.0_r1/AndroidManifest.xml) у этого модуля другой идентификатор. При обновлении ссылки сверяйте именно атрибут манифеста. В Gitiles для чтения XML можно добавить к адресу `?format=TEXT` и декодировать Base64.

С Google Play сверены [Chrome](https://play.google.com/store/apps/details?id=com.android.chrome), [YouTube](https://play.google.com/store/apps/details?id=com.google.android.youtube), [Google Play services](https://play.google.com/store/apps/details?id=com.google.android.gms), [Gboard](https://play.google.com/store/apps/details?id=com.google.android.inputmethod.latin) и [XOS Launcher](https://play.google.com/store/apps/details?id=com.transsion.XOSLauncher). Сверка идентификатора не устанавливает подлинность APK, влияние удаления или совместимость с прошивкой.

External references ship with the application separately from catalog updates. Only exact, case-sensitive package names match. To verify offline parity, set TRIM_COVERAGE_EXE to the isolated Windows desktop build, check that ADB has no devices and run `python -I docs/check-knowledge-offline.py`. The test compares detailed CLI and MCP responses without opening the links.
