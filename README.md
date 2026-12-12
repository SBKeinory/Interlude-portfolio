# Interlude

Interlude — учебный сайт для бронирования мест на концерты. Можно открыть
афишу, выбрать место, создать бронь, найти её по номеру и отменить.

В рамках НИР-2 я развернул Interlude через Docker Compose и Helm, настроил
CI/CD в GitHub Actions и мониторинг в Prometheus и Grafana. На стенде K3s
проверил, как приложение ведёт себя при отказах под нагрузкой.
Бэкенд и фронтенд написал ИИ.

Это публичная копия для портфолио. В ней можно запустить проект через
Docker Compose и повторить лабораторное развёртывание в K3s.

## Что настроено

- **Docker Compose и Ansible.** Compose запускает приложение и PostgreSQL.
  Ansible подготавливает Ubuntu VM и разворачивает готовые образы.
- **GitHub Actions.** Проверяет backend и frontend и собирает образы для AMD64
  и ARM64. В исходном стенде после публикации в GHCR self-hosted runner запускал
  Ansible и разворачивал версию по SHA. В публичной копии образы можно
  опубликовать вручную с GitHub-hosted runner.
- **K3s и Helm.** Отдельный стенд для экспериментов с Traefik, проверками
  готовности и постоянным томом для PostgreSQL. Проверены обновление и откат
  Helm-релиза.
- **Prometheus и Grafana.** Prometheus собирает метрики обоих API. В Grafana
  видны частота запросов, доля ответов `5xx` и задержка p95.

## Как устроен проект

- **Catalog** отдаёт афишу и схему зала.
- **Booking** показывает занятые места и хранит брони в PostgreSQL. За схемой
  зала он обращается к Catalog по HTTP.
- **Frontend** на React и TypeScript работает через Nginx. Оба API написаны
  на FastAPI.

PostgreSQL не даёт забронировать одно место дважды. Если ответ потерялся,
результат создания брони можно проверить по ключу запроса.

## Что показали эксперименты

На одноузловом K3s я запускал нагрузку через Locust с пятью виртуальными
пользователями и воспроизводил отказы через Chaos Mesh.

| Условие | Что произошло с запросами списка мест |
| --- | --- |
| Два базовых прогона | Ошибок не было, p95 составил 15 мс |
| Потеря Pod Booking | При одной реплике было 7 ошибок из 1160 запросов. При двух репликах — 0 из 1170 |
| Задержка ответов Catalog на 2,5 с | Booking вернул `503` на 127 из 1015 запросов |
| Потеря связи Booking с PostgreSQL | 77 ошибок из 932 запросов. После восстановления ранее созданная бронь осталась доступна |

Для каждого условия с отказом был один замер. Профиль нагрузки, порядок
проверки и детали каждого прогона описаны в
[сводке экспериментов](docs/experiments/README.md).

## Как запустить

Клонируй публичный репозиторий и перейди в его корень.

На Ubuntu VM с Docker Engine, Buildx и Docker Compose из корня проекта
подготовь файлы окружения. Копирование нужно только при первом запуске.

```bash
cp .env.postgres.example .env.postgres
cp .env.booking.example .env.booking
chmod 600 .env.postgres .env.booking
```

В `.env.postgres` задай разные пароли администратора и роли приложения.
Тот же пароль роли приложения укажи в `BOOKING_DATABASE_URL` в файле
`.env.booking`. Специальные символы в пароле для URL нужно закодировать.

```bash
sudo docker compose config --quiet
sudo docker compose up -d --build
sudo docker compose ps -a
```

Compose применит миграции перед запуском Booking. Открой
`http://<IP-VM>:18081` или проверь API из самой VM:

```bash
curl -fsS http://127.0.0.1:18081/api/v1/events
```

[Инструкция Docker Compose](docs/deployment-compose.md) с командами для
просмотра логов и остановки.

## Документация

- [Развёртывание через Ansible](docs/deployment-ansible.md) и [пайплайн CI/CD](docs/deployment-cd.md)
- [Развёртывание в K3s](docs/deployment-kubernetes.md) и [Helm Chart](docs/deployment-helm.md)
- [Мониторинг через Prometheus и Grafana](docs/monitoring.md)
- [Устройство backend](docs/backend-guide.md), [HTTP API](docs/api.md) и [запуск frontend](apps/frontend/README.md)
- [Текущее состояние и ограничения проекта](docs/status.md)
