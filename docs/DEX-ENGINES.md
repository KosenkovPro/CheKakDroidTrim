# Движки анализа APK и DEX

CheKakDroidTrim не включает JAR этих движков в установщик. По явному запросу пользователя приложение получает их из выпусков проектов. Закреплённые версии, URL и контрольные суммы указаны в [загрузчике JADX](../src/decompile.rs) и [загрузчике дополнительных движков](../src/decompile/engines.rs). SHA-256 проверяется при установке и перед запуском. В classpath дополнительных движков входят только перечисленные JAR. Для объёмного анализа рекомендуется полный JDK 17 или новее. Тестовая среда использует Temurin 21.

| Компонент | Назначение | Лицензия и уведомления проекта |
|---|---|---|
| JADX 1.5.7 | Основной просмотр Java и ресурсов | [Apache-2.0](https://github.com/skylot/jadx/blob/v1.5.7/LICENSE), [NOTICE и сторонние компоненты](https://github.com/skylot/jadx/blob/v1.5.7/NOTICE) |
| Baksmali и dexlib2 в составе JADX | Дизассемблирование, определения и ссылки DEX | [Уведомления Google smali](https://github.com/google/smali/blob/main/third_party/NOTICE). Основной код содержит условия BSD, для отдельных компонентов действуют собственные уведомления |
| dex2jar 2.4 | Преобразование выбранного метода в JVM-байткод | [Apache-2.0](https://github.com/pxb1988/dex2jar/blob/v2.4/LICENSE.txt), [NOTICE](https://github.com/pxb1988/dex2jar/blob/v2.4/NOTICE.txt) |
| ASM 9.5 из dex-tools | Проверка дескриптора и переименование для показа | [BSD-3-Clause](https://asm.ow2.io/license.html) |
| CFR 0.152 | Альтернативный вывод Java | [MIT](https://github.com/leibnitz27/cfr/blob/0.152/LICENSE) |
| Vineflower 1.12.0 | Альтернативный вывод Java | [Apache-2.0](https://github.com/Vineflower/vineflower/blob/1.12.0/LICENSE.md) |

Таблица фиксирует проверенные лицензии указанных проектов. Полная ведомость транзитивных зависимостей и уведомления для каждого дистрибутива остаются частью подготовки релиза. При включении бинарных зависимостей в дистрибутив нужно отдельно проверить комплект текстов лицензий, авторских прав и уведомлений. Лицензии движков не определяют права на исследуемый APK или содержимое экспорта.

## Как читать сравнение

Первичный результат JADX использует выбранный DEX. Для CFR и Vineflower [обработчик](../src/EngineView.java) оставляет в определении класса один метод с точным дескриптором и сохраняет поля класса. После преобразования в памяти он проверяет имя класса, дескриптор, число методов и наличие инструкций у методов с телом. Только затем создаёт копию для показа с заменами недопустимых имён Java. Словарь aliases содержит исходные идентификаторы. Основой сопоставления остаётся исходный дескриптор DEX. Конвертированный класс не загружается в JVM для выполнения.

Потеря контекста других методов, отсутствующие библиотеки Android, оптимизация и обфускация могут менять результат. Код может содержать ошибки типов, заглушки или отличаться по поведению даже при успешном синтаксическом разборе. Сравнивайте спорные фрагменты с Baksmali. Текст APK остаётся недоверенным. Процесс Java использует ограничения памяти и времени, но не имеет отдельной песочницы ОС.

## English summary

The optional JARs are downloaded on explicit setup and pinned by SHA-256. The table links upstream licenses and notices. Release-wide dependency and notice review remains pending. JADX processes the selected DEX. CFR and Vineflower receive an in-memory class with its fields and a single method converted by dex2jar. The original owner and method descriptor are verified before applying display aliases. Missing dependencies and shortened context can affect output. The syntax check uses javac parsing only, with annotation processing disabled. It cannot verify behavior or types. The Java process has time and memory limits and no separate OS sandbox.

## Повторный разбор Vineflower

При запросе dex_compare с engines=true приложение сохраняет оригинальные результаты и может добавить alternatives.vineflowerRetry. Повторный запуск предназначен для методов со статусом stub или syntaxError. В памяти создаётся копия байткода выбранного метода для отображения. Обработчики без указанного типа показываются через catch (Throwable). Поле explicitCatchAll содержит их количество. При отсутствии подходящих инструкций повтор пропускается.

Последовательность NEW, ASTORE, ACONST_NULL, ATHROW выделяет объект без вызова конструктора. Java не позволяет записать такое выделение напрямую. Для этой последовательности используется условная операция DroidTrimPseudo.allocateWithoutConstructor. В uninitializedAllocations передаются имена классов и локальные индексы JVM после преобразования dex2jar. Это не номера регистров Dalvik. При успешном синтаксическом разборе текста с такими операциями возвращается статус pseudocode. Исходный APK и Smali остаются без изменений. До 64 мест на метод, при превышении возвращается limit. Вывод предназначен для чтения. Проверяйте спорные участки по Smali.

### Vineflower retry

With engines=true, dex_compare can return alternatives.vineflowerRetry alongside the original results. For a stub or syntax error, a display copy can model catch-all handlers explicitly and represent NEW followed by ASTORE, ACONST_NULL and ATHROW as a pseudo allocation. The latter is reported as pseudocode even if javac accepts the syntax. The local indices refer to converted JVM bytecode. The original DEX and Smali are unchanged. Compare the output with Smali before drawing conclusions.

## Сохранение обработчиков исключений

При сравнении с дополнительными движками приложение сверяет число обработчиков каждого типа в DEX и в результате dex2jar. Если обработчиков стало меньше, приложение повторяет преобразование исходного метода с сокращённым набором оптимизаций. При повторной потере обработчиков результат преобразования отклоняется. Одному диапазону DEX могут соответствовать несколько диапазонов JVM. Даже при совпадении чисел границы и поведение могут различаться.

CFR может поставить общий catch (Throwable) перед специальным обработчиком. Приложение восстанавливает порядок для одного блока try с двумя catch, если таблица JVM подтверждает обратный порядок для одного защищённого диапазона с разными адресами обработчиков. Панель сравнения позволяет раскрыть исходный вывод CFR. Smali и APK остаются без изменений.

### Проверка состава движков / Engine inventory

[Ведомость](DEX-DEPENDENCIES.json) описывает дополнительные загрузки. Проверка на этапе сборки не запускает код из архивов. Для повторения укажите каталог, содержащий JADX и подкаталог engines.

```sh
python -I packaging/test-audit-dex.py
python -I packaging/audit-dex.py --root "<engine-home>"
```

Тест generated_method_behavior передаёт фактический classpath из Rust. Проверяются порядок, SHA-256 всех 12 файлов до разбора и совпадение результата с ведомостью. При плановом обновлении движков пересоздайте файл с --write и проверьте diff. Для запуска приложения Python не нужен.

* Из 35 записей Maven 34 найдены в JADX и одна в CFR. Для каждого встроенного pom.xml записан SHA-256. В 15 описаниях раздел licenses найден непосредственно в проекте, ещё в 8 случаях первое такое объявление находится у родителя и в 12 у родителя второго уровня. Это поиск объявлений в XML. Он не вычисляет итоговую модель Maven и не устанавливает условия распространения отдельных классов.
* [Родительские POM](DEX-PARENTS.json) включают 17 разных прямых родителей и 7 дополнительных проектов. Для каждого сохранены URL Maven Central, SHA-256 исходного документа, собственные объявления и ссылка на следующего родителя, если она есть. Команда `python -I packaging/audit-parents.py` заново загружает документы, проверяет координаты и сверяет данные с ведомостью. Она не запускает Maven или плагины. Команда `python -I packaging/test-audit-dex.py` проверяет обработку вложенных метаданных, циклов и несовпадающих координат без сети.
* В JADX обнаружены 11 нативных файлов. В Vineflower есть три вложенных плагина. Манифест Kotlin указывает vineflower-1.12.0-slim.jar и annotations-24.0.0.jar. Ведомость фиксирует эти ссылки без скачивания и без утверждения о загрузке во время работы.
* В общем classpath сравнения методов ASM 9.5 стоит раньше JADX. Из 37 совпавших путей классов 7 содержат одинаковый байткод, 30 различаются. Сравнение исключает module-info.class, META-INF и отдельные пространства вложенных плагинов. Оно не доказывает несовместимость версий.

The offline build check verifies the actual comparison classpath and all twelve pinned digests before archive inspection. The inventory includes embedded Maven metadata, native binaries, notice candidates and nested plugins. Direct license declarations, class prefixes and manifest references are partial evidence. Shaded components, inherited licenses and runtime resolution outside the tested classpath still require review.

### Allocation flow

В UI, MCP и CLI сравнение метода отдельно показывает соседние инструкции выделения и выброса исключения. Проверка читает исходный DEX до преобразования в JVM. Для каждого места она отслеживает значение регистра на переходах, в циклах, ветках switch и обработчиках исключений. Состояние до записи передаётся обработчику при исключении. Неизвестные записи, включая перезапись старшей половины пары регистров, снимают отметку нуля. Копии значений через move не прослеживаются. Адреса отсчитываются от начала инструкций метода.

В конструкторе AndroidParagraphIntrinsics из com.android.egg на Api36 выделение PlaceholderSpan в v0 по адресу 0x69a сразу сопровождается throw v43 по адресу 0x69c. При 45 регистрах и семи входных словах v43 соответствует p5. На всех достигнутых путях в этом месте регистр содержит ноль. Это подтверждает локальный фрагмент псевдокода Vineflower. Восстановление всего конструктора остаётся непроверенным.

The allocationThrows list covers adjacent new-instance and throw instructions. It tracks direct zero constants, including branches, switches and exception handlers, without inferring values through moves. The string "null" describes the thrown reference on the analyzed paths. Other values, incomplete flow information and exhausted edge budgets yield "unknown". This is a local check, not a reconstruction of the entire method. The analysis reports at most 16 sites, skips methods above 65,536 instructions and limits repeated handler and switch processing to 500,000 steps per site. The allocationScanLimited flag indicates a method or site cap. [Synthetic flow tests](AllocationCases.java) include bypasses and a handler that returns to the same throw.

### Exception handlers

If dex2jar loses handlers of any type, conversion retries from the original method with fewer optimizations. Persistent loss prevents conversion. JVM ranges can split, so counts alone cannot prove equivalence. For one try with two catches, DroidTrim can restore the more specific catch before Throwable when both handlers cover the same range and JVM order confirms the change. Expand the original CFR output to inspect the difference. See [the test procedure](TESTING.md#dex-behavior).


### Сверка внешних ссылок Kotlin и пяти JAR ASM

Запуск из корня проекта с уже установленными движками

```sh
python -I packaging/test-audit-dex.py
python -I packaging/audit-dex.py --root "<engine-home>"
python -I packaging/audit-jar-references.py --root "<engine-home>"
```

[Сценарий](../packaging/audit-jar-references.py) обращается только к заранее заданным путям Maven Central. Для сравнения используются SHA-256 закреплённых JAR и POM. Содержимое манифеста плагина не задаёт адреса запросов. Загрузка идёт в память, файлы не устанавливаются и не исполняются. Локально пройдены восемь автономных тестов и сверка 12 архивов из ведомости. Отдельная сетевая проверка дала следующие результаты.

| Проверка | Совпадения | Объявление в POM |
|---|---|---|
| [Vineflower 1.12.0 slim](https://repo.maven.apache.org/maven2/org/vineflower/vineflower/1.12.0/) с основным JAR | 432 из 432 классов | [Apache 2.0](https://repo.maven.apache.org/maven2/org/vineflower/vineflower/1.12.0/vineflower-1.12.0.pom) |
| [JetBrains Annotations 24.0.0](https://repo.maven.apache.org/maven2/org/jetbrains/annotations/24.0.0/) со вложенным плагином Kotlin | 59 из 59 классов | [Apache 2.0](https://repo.maven.apache.org/maven2/org/jetbrains/annotations/24.0.0/annotations-24.0.0.pom) |
| [ASM](https://repo.maven.apache.org/maven2/org/ow2/asm/asm/9.5/asm-9.5.pom), [analysis](https://repo.maven.apache.org/maven2/org/ow2/asm/asm-analysis/9.5/asm-analysis-9.5.pom), [commons](https://repo.maven.apache.org/maven2/org/ow2/asm/asm-commons/9.5/asm-commons-9.5.pom), [tree](https://repo.maven.apache.org/maven2/org/ow2/asm/asm-tree/9.5/asm-tree-9.5.pom), [util](https://repo.maven.apache.org/maven2/org/ow2/asm/asm-util/9.5/asm-util-9.5.pom) версии 9.5 | Пять JAR целиком | BSD-3-Clause |

Сравнение классов учитывает путь и байты, исключает META-INF и module-info.class. В Kotlin-плагине 349 базовых классов, 290 из них не входят в Annotations. Сопоставление не устанавливает фактический порядок загрузки JVM, полноту комплекта уведомлений и происхождение всех классов в общем JAR JADX.

The build-time check compares exact base class paths and bytes for both Kotlin manifest references, plus complete files for the five ASM libraries. No new runtime dependencies are installed. The POM column reports the projects' own declarations.

## Загрузка классов ASM

Внутри закреплённого JADX обнаружены 40 базовых классов в пространстве имён org.objectweb.asm. Набор путей и байты всех 40 совпали с [ASM 9.11.1 из Maven Central](https://repo.maven.apache.org/maven2/org/ow2/asm/asm/9.11.1/). В [POM](https://repo.maven.apache.org/maven2/org/ow2/asm/asm/9.11.1/asm-9.11.1.pom) указана BSD-3-Clause. Сверка в audit-jar-references.py проверяет SHA-256 JAR и POM. Дополнительная установка ASM 9.11.1 не требуется.

На Windows x64 с Temurin 21.0.8 [проверка JVM](EngineOrigins.java) использовала команду Java из приложения. Для каждого класса проверены путь к архиву по CodeSource и байты ресурса. Инициализация запрошенных классов отключена.

| Группа | Штатный порядок | Обратный порядок в отдельной JVM |
|---|---|---|
| 37 общих классов | ASM 9.5 | JADX |
| ComputeLimits, LimitExceededException, SymbolTable$LabelEntry | JADX | JADX |
| 11 контрольных классов остальных архивов | Все из ожидаемых JAR | Все из ожидаемых JAR |

Отдельная [трассировка корпуса](dex-behavior.py) через журнал загрузки классов JVM показала 29 разных классов непосредственно в пакете org.objectweb.asm. Все 29 загружены из asm-9.5.jar. Тест завершается ошибкой при отсутствии ClassReader или ClassWriter либо при загрузке класса ядра ASM из другого источника. Проверены 26 собственных примеров на трёх движках. Это не гарантирует совместимость для других методов, вложенных плагинов или других версий JDK.

The source launcher resolved 37 overlapping classes from ASM 9.5 in the application order and from JADX in the reversed control. An independent JVM trace recorded 29 core ASM classes during the generated corpus run, all from the pinned 9.5 archive.

## Состав JADX 1.5.7

[Проверка](../packaging/audit-jadx.py) сверяет установленный архив с SHA-256 из [кода загрузчика](../src/decompile.rs). Для независимого сравнения используются версии из [каталога JADX](https://github.com/skylot/jadx/blob/v1.5.7/gradle/libs.versions.toml), встроенных метаданных Maven и зависимостей POM. Закреплены SHA-256 каждого JAR и POM из Google Maven и Maven Central. Эти архивы не исполняются и не добавляются в classpath.

[Ведомость](DEX-JADX.json) охватывает 79 артефактов. В 77 JAR совпали пути и SHA-256 всех базовых классов, всего 32 858 записей. У вариантов J2V8 для Linux и Windows общие 77 классов. После удаления повторов подтверждены все 32 781 класса вне `jadx/`. Остальные 1 824 из 34 605 находятся под `jadx/`. Они проверены в составе закреплённого архива, без независимой пересборки. Сценарий завершается ошибкой, если остаётся несопоставленный класс за пределами этого каталога. В подсчёт не входят META-INF и module-info.class. Принадлежность класса архиву не показывает, запускался ли он.

У FlatLaf совпали семь нативных библиотек, у Windows JNI Utils две и у двух вариантов J2V8 по одной. Проверены пути и SHA-256 всех 11 файлов DLL, SO и dylib. Загрузка библиотек и поддержка ОС этим не проверяются. Для двух JAR без классов проверены девять файлов viz.js-graphviz-java и два файла метаданных listenablefuture, без общего MANIFEST.MF.

### Первые 12 библиотек

| Архивы | Классы | Побайтные совпадения файлов уведомлений |
|---|---:|---:|
| R8 9.5.33 | 7 852 | 0 из 1 |
| bundletool 1.18.3 | 7 426 | 0 из 2 |
| RxJava и RxJava Swing | 1 871 | 2 из 2 |
| Mapping IO | 126 | Файлов по маске нет |
| FlatLaf, Extras, IntelliJ Themes | 502 | 26 из 26 |
| Kotlin Metadata, Stdlib, Reflect и Kotlin Logging | 3 952 | 0 из 1 |

### Уведомления для всех 79 артефактов

Проверка ищет имена с LICENSE, LICENCE, NOTICE, COPYING или COPYRIGHT, включая файлы тем. Найдено 54 записи с 41 уникальным SHA-256. Для 32 записей нашёлся хотя бы один файл с такими же байтами в JADX. Путь может отличаться. Для 22 записей в 17 артефактах совпадений нет даже после нормализации пробелов и удаления BOM. Среди них R8, bundletool, Smali и Apache Commons. Пустое поле matches в ведомости указывает на необходимость проверки. Общие тексты лицензий могут повторяться. Эта сверка не подтверждает полноту уведомлений или соблюдение условий распространения.

```sh
python -I packaging/test-audit-dex.py
python -I packaging/audit-jadx.py --root "<engine-home>"
python -I packaging/audit-jadx.py --root "<engine-home>" --export target/jadx-notices
```

Для выгрузки укажите новый каталог. В подкаталогах каждой зависимости индекс перечисляет исходные пути и SHA-256 в порядке файлов 01.txt, 02.txt и далее. Проверены хеши всех 54 выгруженных файлов. Используйте результат только после успешного выхода и появления общей DEX-JADX.json. В дистрибутив эта выгрузка автоматически не включается.

### Checking the embedded dependencies

The development audit compares the pinned JADX archive with 79 independently downloaded JARs and their POMs from Maven Central and Google Maven. Run the commands above against the engine directory containing jadx-1.5.7-all.jar. The check reads class and resource bytes without executing the downloaded code. It covers 32,781 distinct base classes outside `jadx/` and 11 native libraries. The 1,824 classes in `jadx/` have only the archive-level verification. Classes under META-INF and module descriptors are excluded.

For a new export directory, use `--export` and check for successful completion and the final DEX-JADX.json. Each artifact directory contains numbered originals in index.json order. Of 54 notice files, 22 lack a byte-for-byte match in the detected notices inside JADX. Review these texts and the dependencies with no detected notice files separately. The audit does not establish license compliance or include the export in installers.
