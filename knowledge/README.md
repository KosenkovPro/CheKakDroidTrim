# CheKakDroidTrim · База знаний / Knowledge base

В редакции 2027.01.02.2 содержится 1000 уникальных идентификаторов. Все 300 пакетов реестра приватности включены в справочник. Привязка ссылок доступна у 971 записи. Для 29 прежних записей отдельной ссылки на идентификатор нет.

- 589 новых ID проверены по [снимку UAD-ng](https://github.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation/blob/eeff282b7faced0b9a082ce80d76c3ff9f6b8908/resources/assets/uad_lists.json). Использованы только факты об идентификаторах. Описания и рекомендации написаны для проекта. Если функция предположена по имени, это указано в карточке. Одинаковое окончание имени у разных производителей не гарантирует одинаковое назначение.
- 277 ID и названия из [индекса F-Droid](https://f-droid.org/en/docs/All_our_APIs/), включая 252 записи реестра с QUERY_ALL_PACKAGES. Категории помогают выбрать предупреждение о последствиях. Независимая сверка сведений о разрешениях описана в [реестре](https://github.com/KosenkovPro/CheKakPrivacyRegistry).
- 47 ID из [редакции реестра 3.0.0](https://github.com/KosenkovPro/CheKakPrivacyRegistry/blob/45cca3cbbbf97a942372eeae181189e353b9a924/registry.json). Один пакет уже был в справочнике.

Ссылки закреплены в поставке [отдельно от обновляемых описаний](../ui/catalog-sources.js). Число со знаком плюс задаёт строку UAD-ng, со знаком минус — строку реестра, ноль — страницу F-Droid. Данные не назначают статус безопасного удаления и не расширяют автоматический список рекомендаций.

В редакции 2027.01.02.1 собраны 87 карточек. Добавлены 15 пакетов с идентификаторами из Google Play. Ссылки доступны в подробной карточке и ответе knowledge. Описания последствий и способа возврата являются рекомендациями проекта. Наличие пакета и его состояние проверяются отдельно на устройстве.

Редакция 2027.01.01.1 добавляет 28 авторских пояснений на русском и английском языках. Это редакционные подсказки для точных идентификаторов пакетов. Защита системных ролей остаётся отдельной проверкой. Встроенные предложения касаются мини-игры Android, заставок, очереди печати, выбора живых обоев и просмотра HTML. Использование этих функций определяет сам пользователь.

[Каталог](catalog.json) входит в сборку. Приложение читает его без загрузки внешних списков. Совместимые редакции можно получать отдельно из main по запросу пользователя. Дата updated относится к тексту карточки. Она не обозначает дату испытания Android. Версия каталога имеет вид ГГГГ.ММ.ДД.N, где N — номер редакции за день.

Проверка обновлений использует [модуль ядра](../core/src/knowledge_catalog.rs). Имена полей должны быть уникальны на всех уровнях JSON, включая поля с экранированными символами. Неоднозначный документ отклоняется до показа изменений. Если такой файл уже находится в кэше, приложение загружает встроенный каталог и сообщает состояние invalid.

Updates require unique JSON keys at every level, including escaped spellings of the same key. An ambiguous update fails before preview. An invalid cache falls back to the built-in catalog and reports the invalid state.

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

Для 18 дополнительных записей сверено написание идентификатора. Семь страниц Huawei и HONOR проверены с включённым JavaScript в Edge, включая главу AIDL в руководстве HMS Core. Для остальных источников проверен текст страниц или код по указанным адресам. Три ссылки на Telegram подтверждают использование идентификаторов в интеграции счётчика уведомлений. Это сторонние сведения, подтверждение от производителей пока не получено. Метка AOSP перечисляет компоненты выпуска. Ссылки на код показывают, где Android использует идентификатор. Эти свидетельства не подтверждают наличие приложения в конкретной прошивке.

| Пакет | Источник |
|---|---|
| `com.android.vending` | [Google Play · Intent.setPackage](https://developer.android.com/distribute/marketing-tools/linking-to-google-play?hl=en) |
| `com.huawei.appmarket` | [AppGallery · Intent](https://developer.huawei.com/consumer/en/doc/AppGallery-connect-Guides/agc-comments-develop-0000001062858332) |
| `com.huawei.health` | [Huawei Health · AndroidManifest](https://developer.huawei.com/consumer/en/doc/connectivity-guides/integrating-phone-sdk-0000001051137958/) |
| `com.huawei.android.launcher` | [Huawei · темы EMUI](https://developer.huawei.com/consumer/en/doc/themes-specification9) |
| `com.huawei.systemmanager` | [Huawei · исключения MDM](https://developer.huawei.com/consumer/cn/doc/system-Guides/faq-0000001359736761/) |
| `com.hihonor.android.launcher` | [HONOR · темы рабочего стола](https://developer.honor.com/en/doc/guides/100794) |
| `com.hihonor.appmarket` | [HONOR · Intent](https://developer.honor.com/en/doc/guides/100889) |
| `com.sec.android.app.launcher` | [Samsung Knox Configure](https://www.samsung.com/ae/b2b-faqs/samsung-knox/how-do-i-set-a-custom-launcher-with-the-navigation-bar-using-knox-configure/) |
| `com.samsung.android.honeyboard` | [Samsung Knox Manage · клавиатура](https://docs.samsungknox.com/admin/knox-manage/kbas/kba-671-how-to-add-keyboard-language-kiosk/) |
| `com.miui.home` | [Xiaomi · MIUI Theme Editor](https://zhuti.designer.intl.xiaomi.com/tutorial/guide/) |
| `com.asus.launcher` | [Telegram · ASUS](https://github.com/TelegramMessenger/Telegram-Android/blob/3d718c8d36b0d0eb521c22c09bbc23a4aa3d98d1/TMessagesProj/src/main/java/org/telegram/messenger/NotificationBadge.java#L117) |
| `com.oppo.launcher` | [Telegram · OPPO](https://github.com/TelegramMessenger/Telegram-Android/blob/3d718c8d36b0d0eb521c22c09bbc23a4aa3d98d1/TMessagesProj/src/main/java/org/telegram/messenger/NotificationBadge.java#L252) |
| `com.sonyericsson.home` | [Telegram · Sony](https://github.com/TelegramMessenger/Telegram-Android/blob/3d718c8d36b0d0eb521c22c09bbc23a4aa3d98d1/TMessagesProj/src/main/java/org/telegram/messenger/NotificationBadge.java#L360) |
| `com.miui.securitycenter` | [Xiaomi · пример проверки устройства](https://dev.mi.com/xiaomihyperos/documentation/detail?pId=2255) |
| `com.google.android.packageinstaller` | [AOSP · AppIntegrityManagerServiceImpl](https://android.googlesource.com/platform/frameworks/base/%2B/0fd43f11e8718c43346e5af5b2b08a949347e352/services/core/java/com/android/server/integrity/AppIntegrityManagerServiceImpl.java) |
| `com.google.android.apps.nexuslauncher` | [AOSP · NexusLauncherStrategy](https://android.googlesource.com/platform/platform_testing/%2B/0cc3725d598665548a2b7576558ce6b06b1abec3/libraries/launcher-helper/src/android/support/test/launcherhelper/NexusLauncherStrategy.java) |
| `com.google.android.permissioncontroller` | [AOSP · метка aml_per_341011100](https://android.googlesource.com/platform/prebuilts/devtools/%2B/refs/tags/aml_per_341011100) |
| `com.huawei.hwid` | [Huawei · HMS Core Install Referrer](https://developer.huawei.com/consumer/en/codelab/HMSAdsTransformOAID-Kotlin/#4) |

[Встроенные ссылки](../ui/knowledge.js) проверены 24 декабря 2026 года. В 15 манифестах Android 14 и одном манифесте Android 10 сверено точное значение атрибута package. Например, [MediaProvider Android 10](https://android.googlesource.com/platform/packages/providers/MediaProvider/+/android-10.0.0_r1/AndroidManifest.xml) содержит com.android.providers.media, а в [Android 14](https://android.googlesource.com/platform/packages/providers/MediaProvider/+/android-14.0.0_r1/AndroidManifest.xml) у этого модуля другой идентификатор. При обновлении ссылки сверяйте именно атрибут манифеста. В Gitiles для чтения XML можно добавить к адресу `?format=TEXT` и декодировать Base64.

С Google Play сверены [Chrome](https://play.google.com/store/apps/details?id=com.android.chrome), [YouTube](https://play.google.com/store/apps/details?id=com.google.android.youtube), [Google Play services](https://play.google.com/store/apps/details?id=com.google.android.gms), [Gboard](https://play.google.com/store/apps/details?id=com.google.android.inputmethod.latin) и [XOS Launcher](https://play.google.com/store/apps/details?id=com.transsion.XOSLauncher). Сверка идентификатора не устанавливает подлинность APK, влияние удаления или совместимость с прошивкой.

External references ship with the application separately from catalog updates. Only exact, case-sensitive package names match. To verify offline parity, set TRIM_COVERAGE_EXE to the isolated Windows desktop build, check that ADB has no devices and run `python -I docs/check-knowledge-offline.py`. The test compares detailed CLI and MCP responses without opening the links.

## Редакция 2026.12.29.1

Согласно [HuaweiApiAvailability](https://developer.huawei.com/consumer/en/doc/HMS-References/huaweiapiavailability/), SERVICES_PACKAGE равен com.huawei.hwid. Для com.huawei.hms назначение оставлено неподтверждённым. Ниже указаны сторонние упоминания, включая пользовательский отчёт по Motorola. Эти ссылки не подтверждают состав конкретной прошивки, работоспособность команд или совместимость эмулятора.

| Пакет | Стороннее упоминание |
| --- | --- |
| `com.coloros.launcher` | [GitHub](https://github.com/Cobylinweiqi/Deskly) |
| `com.motorola.launcher3` | [GitHub](https://github.com/Genymobile/scrcpy/issues/6659) |
| `com.oneplus.launcher` | [GitHub](https://github.com/reiryuki/OPlus-Launcher-34-Magisk-Module/blob/main/customize.sh) |
| `com.bbk.launcher2` | [GitHub](https://github.com/sakumuc/vivo-theme-pack-for-funtouch-os/blob/main/BlueArchiveTheme.itz/com.bbk.launcher2) |

Проверка 30.12.2026. Сверены названия и описания последствий на русском и английском у всех 44 карточек. В README Deskly и скрипте OnePlus идентификаторы найдены в тексте, у Vivo — в имени файла темы, у Motorola — в тексте пользовательского отчёта. Эти упоминания не повышают уровень доверия к карточке. Для каждого профиля проверяйте фактический домашний экран и возможность возврата.

Сверенные версии файлов — [Deskly](https://github.com/Cobylinweiqi/Deskly/blob/abac47aa686613998bbe8e87d83b83afeabf37b9/README.md), [OnePlus](https://github.com/reiryuki/OPlus-Launcher-34-Magisk-Module/blob/d628243dd8ba46b1d9857012f04d6da6b5da9271/customize.sh), [Vivo](https://github.com/sakumuc/vivo-theme-pack-for-funtouch-os/blob/148142d613f2b728f24641112c74a64c6cbb4e8d/BlueArchiveTheme.itz/com.bbk.launcher2).
