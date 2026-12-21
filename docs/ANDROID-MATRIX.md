# Проверка ядра на Android API 26–37

[Запуск GitHub Actions](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361) на ревизии eb43d0a. Ссылки в таблице ведут к отдельным заданиям. Для каждого API [сценарий](avd-ci.sh) создаёт одноразовый AVD в отдельном окружении. [Тест](../core/tests/avd.rs) проверяет единственный эмулятор, имя AVD, признак QEMU, фактический API и текущего пользователя. Затем читает системные пакеты, проверяет состояние пакета android, диагностику профиля 0 и отказ для отсутствующего профиля 900.

| API | Образ | ABI | Системные пакеты профиля 0 | Проверки со статусом ok |
|---:|---|---|---:|---:|
| [26](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608839) | google_apis | x86_64 | 97 | 13/13 |
| [27](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608828) | google_apis | x86 | 99 | 13/13 |
| [28](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608825) | google_apis | x86_64 | 109 | 13/13 |
| [29](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608850) | google_apis | x86_64 | 176 | 13/13 |
| [30](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644609088) | google_apis | x86_64 | 200 | 13/13 |
| [31](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608815) | google_apis | x86_64 | 176 | 13/13 |
| [32](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644609207) | google_apis | x86_64 | 180 | 13/13 |
| [33](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608987) | google_apis | x86_64 | 205 | 13/13 |
| [34](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608749) | google_apis | x86_64 | 223 | 13/13 |
| [35](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608943) | google_apis | x86_64 | 241 | 13/13 |
| [36](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608478) | google_apis | x86_64 | 248 | 13/13 |
| [37](https://github.com/KosenkovPro/CheKakDroidTrim/actions/runs/50762353361/job/156644608814) | google_apis | x86_64 | 264 | 13/13 |

Результат относится к чтению состояния и диагностике ядра. Изменения пакетов, восстановление, обновления OTA и интерфейс требуют отдельных испытаний. Здесь нет физических устройств и прошивок сторонних производителей. [Симуляции OEM](OEM-MATRIX.md) учитываются отдельно.

Для повтора используйте [Android emulator matrix](../.github/workflows/android.yml). Команда cargo test без явного выбора игнорируемого теста не обращается к эмулятору.
