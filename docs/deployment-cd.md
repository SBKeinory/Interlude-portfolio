# CI/CD Interlude

На исходном стенде GitHub Actions собирал и публиковал образы, а затем отдельный
self-hosted runner запускал Ansible и обновлял Docker Compose на Ubuntu по SHA
коммита. После деплоя playbook проверял доступность API.

## Что запускается в публичной копии

Все задачи выполняются на GitHub-hosted runner. Публичный workflow тестирует
приложение и собирает образы. При необходимости их можно опубликовать вручную.
[Workflow GitHub Actions](../.github/workflows/ci.yaml)

| Событие | Действия |
| --- | --- |
| Pull request или push в main | Тесты backend с PostgreSQL, проверки frontend и сборка для AMD64 и ARM64 |
| Ручной запуск из main | Проверки и публикация образов для AMD64 и ARM64 в GHCR |

## Подготовка образов для отдельного стенда

В Actions открой CI и запусти **Run workflow** для ветки main. После успешной
публикации используй тег `sha-<SHA>` для точного выбора версии. Для лабораторных
примеров также публикуется тег `portfolio`.

Образы называются `interlude-portfolio-catalog`, `interlude-portfolio-booking`
и `interlude-portfolio-frontend`. Если пакет приватный, на машине, которая
загружает образы, понадобится учётная запись с доступом к нему. Для собственного
форка замени префикс GHCR в workflow и файлах развёртывания.

- [Развёртывание готовых образов через Ansible](deployment-ansible.md)
- [Установка в K3s через Helm](deployment-helm.md)
- [Локальная сборка через Docker Compose](deployment-compose.md)
