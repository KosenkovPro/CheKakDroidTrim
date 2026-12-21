# Проверка ядра на Android API 26–37

[Запуск GitHub Actions](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917) на ревизии 5a6f1ef. Ссылки в таблице ведут к отдельным заданиям. Для каждого API [сценарий](avd-ci.sh) создаёт одноразовый AVD в отдельном окружении. [Тест](../core/tests/avd.rs) проверяет единственный эмулятор, имя AVD, признак QEMU, фактический API и текущего пользователя. Затем читает системные пакеты, проверяет состояние пакета android, диагностику профиля 0 и отказ для отсутствующего профиля 900.

| API | Образ | ABI | Системные пакеты профиля 0 | Проверки со статусом ok |
|---:|---|---|---:|---:|
| [26](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988564) | google_apis | x86_64 | 97 | 13/13 |
| [27](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988576) | google_apis | x86 | 99 | 13/13 |
| [28](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988526) | google_apis | x86_64 | 109 | 13/13 |
| [29](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988572) | google_apis | x86_64 | 176 | 13/13 |
| [30](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988610) | google_apis | x86_64 | 200 | 13/13 |
| [31](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988520) | google_apis | x86_64 | 176 | 13/13 |
| [32](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988506) | google_apis | x86_64 | 180 | 13/13 |
| [33](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988914) | google_apis | x86_64 | 205 | 13/13 |
| [34](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988611) | google_apis | x86_64 | 223 | 13/13 |
| [35](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988631) | google_apis | x86_64 | 241 | 13/13 |
| [36](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988372) | google_apis | x86_64 | 248 | 13/13 |
| [37](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50741327917/job/156576988886) | google_apis | x86_64 | 264 | 13/13 |

Результат относится к чтению состояния и диагностике ядра. Изменения пакетов, восстановление, обновления OTA и интерфейс требуют отдельных испытаний. Здесь нет физических устройств и прошивок сторонних производителей. [Симуляции OEM](OEM-MATRIX.md) учитываются отдельно.

Для повтора используйте [Android emulator matrix](../.github/workflows/android.yml). Команда cargo test без явного выбора игнорируемого теста не обращается к эмулятору.
