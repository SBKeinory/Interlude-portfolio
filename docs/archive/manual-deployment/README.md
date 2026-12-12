# Первое развёртывание на Ubuntu

До перехода на Docker Compose Interlude запускался напрямую на Ubuntu VM.
Systemd управлял двумя процессами Uvicorn, а Nginx раздавал frontend и
проксировал API. Здесь сохранены конфигурации того стенда.

| Файл | Назначение |
| --- | --- |
| [interlude-catalog.service](interlude-catalog.service) | Запускает Catalog на `127.0.0.1:8001` |
| [interlude-booking.service](interlude-booking.service) | Запускает Booking на `127.0.0.1:8002` после Catalog |
| [interlude.conf](interlude.conf) | Раздаёт сборку из `/var/www/interlude` и направляет запросы в Catalog и Booking |

В unit-файлах указаны пример пользователя `devops` и путь `/srv/interlude`.
При повторении замени их на свои значения.
На той же VM отдельно работала PostgreSQL. Актуальные варианты описаны в
[инструкции Compose](../../deployment-compose.md) и [инструкции Helm](../../deployment-helm.md).
