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
