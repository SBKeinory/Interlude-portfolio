# Развёртывание Interlude в K3s

Эта инструкция поднимает Interlude через `kubectl` в namespace `interlude`.
Учебный стенд работает на одном узле с Ubuntu Server 24.04 ARM64,
4 vCPU, 6 ГБ RAM и диском на 40 ГБ. На стенде проверен K3s `v1.37.2+k3s1`
со встроенным containerd.

В публичной копии стенды запускаются вручную. У каждого своя база PostgreSQL.
Установка одним релизом в отдельный namespace описана в [инструкции Helm](deployment-helm.md).

## 1. Подготовка кластера

На VM установи K3s по [официальной инструкции](https://docs.k3s.io/quick-start).
Проверь время и состояние кластера:

```bash
timedatectl
sudo kubectl get nodes
sudo kubectl get pods -A
sudo kubectl get storageclass
sudo kubectl get ingressclass
```

Проверь, что узел в состоянии `Ready`, системные компоненты готовы и доступны
StorageClass `local-path` и IngressClass `traefik`. Для установочных Job K3s
ожидается `Completed`.

Скопируй каталог `infra/kubernetes/` на VM через SCP или Git. Все дальнейшие
команды `kubectl` выполняются на VM из этого каталога.

```bash
sudo kubectl apply -f namespace.yaml
```

## 2. Секреты

Не добавляй токены, пароли и манифесты с реальными значениями Secret в Git.
Base64 не является шифрованием.

### GHCR

Для загрузки образов нужен отдельный Personal Access Token (classic) с правом
`read:packages` и ограниченным сроком действия. Python запросит токен скрытым
вводом и передаст его в `kubectl` через стандартный ввод.

```bash
sudo -v
python3 - <<'PY' | sudo kubectl create secret generic ghcr-pull -n interlude --type=kubernetes.io/dockerconfigjson --from-file=.dockerconfigjson=/dev/stdin
import base64
import getpass
import json

username = "YOUR_GITHUB_USERNAME"
token = getpass.getpass("GHCR token: ")
if not token:
    raise SystemExit("Token is required")
auth = base64.b64encode(f"{username}:{token}".encode()).decode()
print(json.dumps({"auths": {"ghcr.io": {"auth": auth}}}))
PY
```

Подставь имя владельца токена вместо `YOUR_GITHUB_USERNAME`. Перед установкой
опубликуй образы с тегом `portfolio` по [инструкции CI/CD](deployment-cd.md).
Если публикуешь образы в свой GHCR, укажи его адрес в манифестах. Для повторяемых
замеров закрепи один и тот же тег `sha-<SHA>` во всех манифестах приложения.

### PostgreSQL и Booking

Создай в домашней директории VM два файла с правами `0600`, вне репозитория.
Используй `umask 077` перед созданием файлов. Для нового стенда задай два разных
пароля (например, через `openssl rand -hex 32`); для существующей базы сохрани
действующие значения.

`~/postgres-auth.env`:

```dotenv
POSTGRES_PASSWORD=CHANGE_ME_ADMIN_PASSWORD
POSTGRES_APP_PASSWORD=CHANGE_ME_APP_PASSWORD
```

`~/booking-db.env` (тот же пароль приложения, не администратора):

```dotenv
BOOKING_DATABASE_URL=postgresql+psycopg://interlude:CHANGE_ME_APP_PASSWORD@postgres:5432/interlude
```

```bash
sudo kubectl create secret generic postgres-auth -n interlude \
  --from-env-file="$HOME/postgres-auth.env"
sudo kubectl create secret generic booking-db -n interlude \
  --from-env-file="$HOME/booking-db.env"
sudo kubectl get secrets -n interlude
```

Эти команды создания выполняются один раз для нового namespace. Не выводи
содержимое Secret в логи. Изменение Secret само по себе не меняет пароль уже
инициализированной базы.

## 3. Развёртывание

Сначала подними PostgreSQL. Манифесты создают Headless Service, обычный ClusterIP,
ConfigMap со скриптом инициализации и StatefulSet с PVC на `2Gi`.

```bash
sudo kubectl apply -f postgres-headless-service.yaml \
  -f postgres-service.yaml -f postgres-init-configmap.yaml \
  -f postgres-statefulset.yaml
sudo kubectl rollout status statefulset/postgres -n interlude --timeout=300s
sudo kubectl get pvc -n interlude
```

Затем запусти Catalog и примени конфигурацию Booking.

```bash
sudo kubectl apply -f catalog-deployment.yaml -f catalog-service.yaml \
  -f booking-configmap.yaml
sudo kubectl rollout status deployment/catalog -n interlude --timeout=300s
```

До запуска Booking дождись успешной миграции.

```bash
sudo kubectl apply -f booking-migrate-job.yaml
sudo kubectl wait --for=condition=complete job/booking-migrate \
  -n interlude --timeout=300s
sudo kubectl logs job/booking-migrate -n interlude
```

После успешной миграции разверни Booking, затем frontend и Ingress:

```bash
sudo kubectl apply -f booking-deployment.yaml -f booking-service.yaml
sudo kubectl rollout status deployment/booking -n interlude --timeout=300s
sudo kubectl apply -f frontend-deployment.yaml -f frontend-service.yaml -f ingress.yaml
sudo kubectl rollout status deployment/frontend -n interlude --timeout=300s
```

## 4. Проверка

На VM:

```bash
sudo kubectl get pods,svc,ingress,pvc,jobs -n interlude
sudo kubectl get endpointslices -n interlude
curl -I -H 'Host: interlude.test' http://127.0.0.1
```

Проверка прошла, если три Deployment и PostgreSQL готовы, Job в состоянии
`Complete`, PVC в состоянии `Bound`, а Ingress отвечает `200`.

На Mac добавь в `/etc/hosts` строку с актуальным IP VM (пример):

```text
192.0.2.10 interlude.test
```

Открой `http://interlude.test`. Проверь афишу, создание, поиск и отмену тестовой брони.
Этот адрес локальный; приложение не предназначено для публикации в Интернет.

## 5. Эксплуатация

- Диагностика: `sudo kubectl describe pod <POD> -n interlude`,
  `sudo kubectl logs <POD> -n interlude`.
- Масштабирование Catalog: `sudo kubectl scale deployment/catalog --replicas=2 -n interlude`.
  Для штатной конфигурации верни одну реплику. Постоянные изменения фиксируй в Git.
- История и откат: `sudo kubectl rollout history deployment/catalog -n interlude` и
  `sudo kubectl rollout undo deployment/catalog -n interlude`. При декларативном управлении
  предпочтительно применять предыдущую проверенную конфигурацию из Git.
- Проваленную Job миграции после исправления причины можно удалить и создать заново.
  Успешная Job с тем же именем не запускается повторно от простого `apply`;
  повторное выполнение миграций при обновлении реализовано в [Helm Chart](deployment-helm.md).
- После перезагрузки VM K3s запускается через systemd. PVC сохраняется при пересоздании
  Pod. `local-path` хранит данные на диске единственного узла и не обеспечивает HA.
  Не удаляй PVC или namespace без резервной копии: политика `Delete` может удалить данные.

## 6. Восстановление после сбоя времени

На стенде 05.12.2026 при загрузке VM часы кратковременно перешли в 2122 год.
Клиентские и серверные сертификаты стали `NOT YET VALID`, хотя корневые CA оставались `OK`.
После восстановления корректного времени выполнена ротация обычных сертификатов
по [инструкции K3s](https://docs.k3s.io/cli/certificate):

```bash
timedatectl
sudo k3s certificate check --output table
```

Если время синхронизировано, а обычные сертификаты недействительны при здоровых CA,
в согласованное окно обслуживания можно выполнить:

```bash
sudo systemctl stop k3s
sudo k3s certificate rotate
sudo systemctl start k3s
```

После восстановления API потребовалось пересоздать Pod CoreDNS командой
`sudo kubectl rollout restart deployment/coredns -n kube-system`. При повторении
сбоя сначала проверь состояние CoreDNS, события и логи. На стенде после перезапуска
имя `postgres` снова разрешалось и миграция завершилась успешно.

Для предотвращения преждевременного запуска K3s при активном `systemd-timesyncd`
можно включить `systemd-time-wait-sync.service` и добавить в drop-in `k3s.service`
(`sudo systemctl edit k3s`) зависимости:

```ini
[Unit]
Wants=time-sync.target
After=time-sync.target
```

Это позволяет ожидать синхронизации, но не устраняет причину скачка времени.
Не отключай проверку TLS и не удаляй CA или данные кластера для исправления ошибки времени.
