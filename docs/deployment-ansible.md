# Развёртывание через Ansible

Ansible готовит Ubuntu VM и запускает образы Interlude из GHCR по SHA коммита.
Здесь описан ручной запуск playbook из публичной копии. Подготовка образов
описана в [инструкции CI/CD](deployment-cd.md).

## Подготовка

Нужны управляющая машина с Python-окружением и Ubuntu Server 24.04 с Python 3,
SSH-доступом и правом `sudo`. Playbook установит Docker на сервере.

На управляющей машине выполни команды из корня проекта.

```bash
python -m pip install -r infra/ansible/requirements.txt
ansible-galaxy collection install -r infra/ansible/requirements.yaml
cp infra/ansible/inventory.example.ini infra/ansible/inventory.ini
```

В `inventory.ini` укажи адрес VM, пользователя и путь к ключу для входа на VM.
Playbook скачивает публичный репозиторий по HTTPS. Если у тебя свой форк, укажи
его HTTPS-адрес переменной `interlude_repo_url` и обнови адреса образов в
`compose.deploy.yaml`.

## Секреты

```bash
mkdir -p infra/ansible/group_vars/interlude
EDITOR=nano ansible-vault create infra/ansible/group_vars/interlude/vault.yaml
```

Переменные Vault:

```yaml
vault_postgres_admin_password: "CHANGE_ME_ADMIN_PASSWORD"
vault_postgres_app_password: "CHANGE_ME_APP_PASSWORD"
```

Задай разные случайные пароли, например из `openssl rand -hex 32`. Такие пароли
можно вставить в URL подключения без кодирования. Inventory и Vault исключены из Git.

## Доступ к GHCR

Для скачивания приватных образов создай GitHub Personal Access Token (classic)
с правом `read:packages` и ограниченным сроком действия. На VM после установки Docker:

```bash
sudo docker login ghcr.io -u YOUR_GITHUB_USERNAME
```

Введи токен только в приглашении `Password`. Ansible запускает Compose от root,
поэтому вход выполняется через `sudo`. Если Docker появился только после первого
запуска playbook и скачивание образов завершилось ошибкой, выполни вход и повтори playbook.

## Развёртывание

На управляющей машине получи полный SHA нужного коммита из `main`:

```bash
git fetch origin
git rev-parse origin/main
```

Запусти публикацию образов вручную в Actions и дождись успеха всех трёх задач.
Подставь SHA опубликованного коммита вместо `COMMIT_SHA`:

```bash
ansible-playbook -i infra/ansible/inventory.ini infra/ansible/site.yaml \
  -K --ask-vault-pass -e "interlude_revision=COMMIT_SHA"
```

Playbook проверит SHA, получит эту версию проекта в `/opt/interlude` и создаст
env-файлы, включая `.env.deploy`. Затем скачает недостающие образы с тегом
`sha-<SHA>`, запустит Compose с `compose.deploy.yaml` и проверит доступность API.

После запуска открой `http://<IP-VM>:18081`.

## Обновление и откат

Для обновления повтори запуск с SHA нового успешно опубликованного коммита.
С той же ревизией образы повторно скачивать не требуется. Данные PostgreSQL
сохраняются в именованном томе.

Для отката можно выбрать предыдущую опубликованную ревизию, предварительно
проверив совместимость приложения со схемой базы данных.
