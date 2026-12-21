# CheKakDroidTrim · База знаний / Knowledge base

[Каталог](catalog.json) входит в сборку. Приложение читает его без загрузки внешних списков. На этой стадии обновления поступают вместе с приложением. Дата updated относится к тексту карточки. Она не обозначает дату испытания Android. Версия каталога имеет вид ГГГГ.ММ.ДД.N, где N — номер редакции за день.

## Изменение записи

1. Укажите точный идентификатор пакета, дату и источник. Для исходных записей original указывает на прежнюю версию справочника в коде. Для новых собственных описаний project обозначает эту редакцию каталога. Это внутренние источники проекта.
2. Заполните name и impact на русском и английском языках. Опишите назначение. Не присваивайте по названию пакета оценку безопасности удаления.
3. Проверьте функцию critical в [guard.rs](../src/guard.rs). Только пакеты из явного перечня получают evidence=guard. Для остальных записей используйте editorial. Другие механизмы могут защищать их по роли или профилю OEM. Если изменился перечень, обновите ссылку sources.guard на соответствующую ревизию.
4. Увеличьте версию. Из корня проекта запустите `node --test docs/knowledge.test.cjs`. Соберите приложение для проверки новой редакции. Поиск описан в [MCP.md](../docs/MCP.md).

## Maintaining entries

The application embeds the catalog at build time. Revisions currently ship with the application. Use YYYY.MM.DD.N for the catalog version and an ISO date for the last text revision of each record. Add a unique package ID and fill in name and impact in Russian and English. Cite the original project record or identify new project-authored text. Keep descriptions separate from removal recommendations.

Only explicit literals in the core critical package list qualify for guard. Update the pinned rule source when that list changes. Other entries use editorial. Runtime roles and OEM protections still apply independently. Neither category indicates a firmware test. Run `node --test docs/knowledge.test.cjs` from the repository root, then rebuild and check the search results.
