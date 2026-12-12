# Развёртывание Interlude через Helm

Helm устанавливает Interlude одним релизом в [кластер K3s](deployment-kubernetes.md).
Лабораторный релиз использует namespace `interlude-helm`, свою PostgreSQL и адрес
`http://interlude-helm.test`. Перед установкой опубликуй образы с тегом
`portfolio` по [инструкции CI/CD](deployment-cd.md). Для замеров можно задать
`global.imageTag` с точным тегом `sha-<SHA>`.

[Chart Interlude](../infra/kubernetes/charts/interlude/) содержит основные
настройки в `values.yaml`. Файл `values-lab.yaml` задаёт домен и аннотации
для [сбора метрик](monitoring.md).

## 1. Подготовка

Установи совместимый Helm 4 (для Kubernetes 1.37 — Helm 4.3.x) по
[официальной инструкции](https://helm.sh/docs/intro/install/).
Для проверок на Mac также можно установить Helm через `brew install helm`.

На Mac выполни команды из корня проекта.

```bash
helm lint infra/kubernetes/charts/interlude \
  -f infra/kubernetes/charts/interlude/values-lab.yaml
helm template interlude infra/kubernetes/charts/interlude \
  -n interlude-helm -f infra/kubernetes/charts/interlude/values-lab.yaml
scp -r -i ~/.ssh/id_ed25519 infra/kubernetes/charts/interlude devops@192.0.2.10:~/
```

Замени адрес, пользователя и SSH-ключ в примере на свои значения.
После копирования Chart будет в `~/interlude` на VM. Дальнейшие команды выполняй
на VM, если для них не указана другая среда.

```bash
sudo kubectl create namespace interlude-helm
```

## 2. Secrets

Создай Secrets один раз для нового namespace. Действующий read-only токен GHCR
можно взять из Secret исходного стенда.

```bash
sudo -v
sudo kubectl get secret ghcr-pull -n interlude \
  -o jsonpath='{.data.\.dockerconfigjson}' | base64 -d | \
  sudo kubectl create secret generic ghcr-pull -n interlude-helm \
  --type=kubernetes.io/dockerconfigjson --from-file=.dockerconfigjson=/dev/stdin
```

Если Secret для исходного стенда ещё не создан, используй [инструкцию K3s](deployment-kubernetes.md#ghcr),
указав namespace `interlude-helm`.

Для новой базы нужны два разных пароля. Сгенерируй их через `openssl rand -hex 32`.
Создай вне репозитория файлы с правами `0600` (перед созданием — `umask 077`).

`~/postgres-helm-auth.env`:

```dotenv
POSTGRES_PASSWORD=CHANGE_ME_ADMIN_PASSWORD
POSTGRES_APP_PASSWORD=CHANGE_ME_APP_PASSWORD
```

`~/booking-helm-db.env` (тот же пароль приложения):

```dotenv
BOOKING_DATABASE_URL=postgresql+psycopg://interlude:CHANGE_ME_APP_PASSWORD@postgres:5432/interlude
```

```bash
sudo kubectl create secret generic postgres-auth -n interlude-helm \
  --from-env-file="$HOME/postgres-helm-auth.env"
sudo kubectl create secret generic booking-db -n interlude-helm \
  --from-env-file="$HOME/booking-helm-db.env"
sudo kubectl get secrets -n interlude-helm
```

Не добавляй реальные пароли и токены в Git или `values.yaml`.
При повторной установке с существующим PVC сохрани действующие пароли базы.

## 3. Установка и проверка

```bash
sudo helm install interlude ~/interlude \
  -n interlude-helm --kubeconfig /etc/rancher/k3s/k3s.yaml \
  -f "$HOME/interlude/values-lab.yaml" \
  --wait --wait-for-jobs --timeout 10m
```

`--wait` ожидает готовности ресурсов, а `--wait-for-jobs` — завершения Job миграций.
Путь к kubeconfig нужен, поскольку Helm не использует настройки K3s автоматически.

```bash
sudo helm list -n interlude-helm --kubeconfig /etc/rancher/k3s/k3s.yaml
sudo kubectl get pods,svc,pvc,jobs,ingress -n interlude-helm
```

Проверь статус `deployed`, четыре готовых основных Pod, Job `Complete` и PVC `Bound`.

На Mac добавь в `/etc/hosts` строку (IP соответствует текущей VM):

```text
192.0.2.10 interlude-helm.test
```

Открой `http://interlude-helm.test` и проверь афишу и бронирование.

## 4. Обновление и откат

Для обновления измени нужные параметры в Git, например `global.imageTag`.
Скопируй Chart на VM и запусти обновление.

```bash
sudo helm upgrade interlude ~/interlude \
  -n interlude-helm --kubeconfig /etc/rancher/k3s/k3s.yaml \
  --reset-values -f "$HOME/interlude/values-lab.yaml" \
  --wait --wait-for-jobs --timeout 10m
```

Так можно проверить масштабирование Catalog без правки Chart.

```bash
sudo helm upgrade interlude ~/interlude \
  -n interlude-helm --kubeconfig /etc/rancher/k3s/k3s.yaml \
  --reuse-values --set catalog.replicaCount=2 \
  --wait --wait-for-jobs --timeout 10m
sudo helm history interlude -n interlude-helm --kubeconfig /etc/rancher/k3s/k3s.yaml
```

Чтобы вернуться к первой конфигурации учебного релиза:

```bash
sudo helm rollback interlude 1 \
  -n interlude-helm --kubeconfig /etc/rancher/k3s/k3s.yaml \
  --wait --wait-for-jobs --timeout 10m
```

Откат создаёт новую ревизию релиза из сохранённого манифеста. В нём есть Job миграций
с именем той ревизии, поэтому `alembic upgrade head` может выполниться повторно.
Откат возвращает ресурсы Helm, а данные и схема PostgreSQL остаются прежними.
Перед откатом проверь совместимость приложения со схемой. Перед удалением PVC
или namespace сделай резервную копию.
