# Развёртывание через Docker Compose

Compose собирает Interlude из исходников, запускает PostgreSQL и применяет
миграции перед запуском Booking. Сайт открывается на порту `18081`.

## Что понадобится

Ubuntu Server, Docker Engine, Buildx, Docker Compose и свободный порт `18081`.
Выполняй команды из корня проекта. Если нужны готовые образы из GHCR,
используй [Ansible](deployment-ansible.md).

## Конфигурация

При первом запуске скопируй шаблоны. Если env-файлы уже есть, используй их.

```bash
cp .env.postgres.example .env.postgres
cp .env.booking.example .env.booking
chmod 600 .env.postgres .env.booking
```

В `.env.postgres` задай разные пароли администратора и роли приложения.
Тот же пароль роли приложения укажи в `BOOKING_DATABASE_URL` в `.env.booking`.
Специальные символы в пароле для URL нужно закодировать.

## Запуск

```bash
sudo docker compose config --quiet
sudo docker compose up -d --build
sudo docker compose ps -a
```

При первом запуске PostgreSQL создаст базу и роль приложения, а `migrate`
подготовит схему. Команда `docker compose ps -a` покажет статусы.

- `postgres`, `catalog` и `booking` — `healthy`.
- `frontend` — `Up`.
- `migrate` — `Exited (0)`.

## Проверка и управление

Открой `http://<IP-сервера>:18081` или запроси афишу с самой VM.

```bash
curl -fsS http://127.0.0.1:18081/api/v1/events
```

- Посмотреть логи Booking — `sudo docker compose logs -f booking`.
- Остановить приложение — `sudo docker compose down`.
- Обновить приложение — получить свежие исходники и повторить
  `sudo docker compose up -d --build`.
