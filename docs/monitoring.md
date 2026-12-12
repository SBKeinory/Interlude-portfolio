# Мониторинг Interlude в K3s

Prometheus собирает `/metrics` у Catalog и Booking. В Grafana на дашборде
`Interlude API` видно частоту запросов, долю ответов `5xx` и задержку p95.
Interlude работает в `interlude-helm`, Prometheus и Grafana — в `monitoring`.

## 1. Подготовить Helm-стенд

Разверни Interlude с `values-lab.yaml`. Он добавляет к обоим Service аннотации
`prometheus.io/scrape: "true"` и `prometheus.io/path: "/metrics"`. По ним Prometheus
добавляет конечные точки в `kubernetes-service-endpoints`. [Инструкция Helm](deployment-helm.md)

С Mac из корня проекта скопируй конфигурацию на свою VM. Замени адрес,
SSH-пользователя и путь к ключу в примере.

```bash
scp -i ~/.ssh/id_ed25519 \
  infra/observability/prometheus-values.yaml infra/observability/grafana-values.yaml \
  devops@192.0.2.10:~/
```

## 2. Установить Prometheus и Grafana

На K3s VM добавь репозитории и выведи доступные версии чартов.

```bash
sudo helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
sudo helm repo add grafana-community https://grafana-community.github.io/helm-charts
sudo helm repo update prometheus-community grafana-community
sudo helm search repo prometheus-community/prometheus --versions
sudo helm search repo grafana-community/grafana --versions
```

При первой установке подставь в команды выбранные значения из колонки `CHART VERSION`.
Для Prometheus на этапе настройки был доступен чарт `31.1.0`.
Версии установленных релизов можно посмотреть через `helm list` ниже.

```bash
sudo helm install prometheus prometheus-community/prometheus \
  --namespace monitoring --create-namespace \
  --kubeconfig /etc/rancher/k3s/k3s.yaml \
  --version '<версия-чарта-prometheus>' -f "$HOME/prometheus-values.yaml" \
  --wait --timeout 5m

sudo helm install grafana grafana-community/grafana \
  --namespace monitoring \
  --kubeconfig /etc/rancher/k3s/k3s.yaml \
  --version '<версия-чарта-grafana>' -f "$HOME/grafana-values.yaml" \
  --wait --timeout 5m

sudo helm list -n monitoring --kubeconfig /etc/rancher/k3s/k3s.yaml
sudo kubectl -n monitoring get pods,svc,pvc
```

Оба релиза должны быть `deployed`, а их PVC — `Bound`.

| Компонент | Готовность Pod | Том |
| --- | --- | --- |
| Prometheus | `2/2` | 2 GiB, метрики хранятся 3 дня |
| Grafana | `1/1` | 1 GiB |

Helm добавляет в Grafana источник `Prometheus` с UID `prometheus` и адресом
`http://prometheus-server.monitoring.svc:80`.

## 3. Проверить сбор метрик

На ВМ запусти проброс порта Prometheus и оставь терминал открытым.

```bash
sudo kubectl -n monitoring port-forward svc/prometheus-server 19090:80
```

Во втором терминале на ВМ выполни запрос к Prometheus.

```bash
curl -fsSG http://127.0.0.1:19090/api/v1/query \
  --data-urlencode 'query=up{namespace="interlude-helm",service=~"catalog|booking"}' \
  | python3 -m json.tool
```

Для каждого сервиса ожидается `up = 1`. При `up = 0` Prometheus нашёл цель, но опрос
завершился ошибкой. Если серии вообще нет, проверь аннотации Service, EndpointSlice
и список активных целей.

```bash
sudo kubectl -n interlude-helm get svc catalog booking -o yaml
sudo kubectl -n interlude-helm get endpointslices
curl -fsS 'http://127.0.0.1:19090/api/v1/targets?state=active'
```

## 4. Открыть дашборд Grafana

На ВМ получи пароль пользователя `admin` из Secret релиза.

```bash
sudo kubectl -n monitoring get secret grafana \
  -o jsonpath='{.data.admin-password}' | base64 --decode
echo
```

В отдельном терминале на Mac запусти проброс через SSH. Оставь его открытым,
пока пользуешься Grafana.

```bash
ssh -t -i ~/.ssh/id_ed25519 -L 127.0.0.1:13000:127.0.0.1:13000 \
  devops@192.0.2.10 'sudo kubectl -n monitoring port-forward svc/grafana 13000:80'
```

Открой [Grafana](http://127.0.0.1:13000) на Mac. При первом запуске импортируй
[interlude-api.json](../infra/observability/dashboards/interlude-api.json)
через **Dashboards → New → Import dashboard**. Если интерфейс попросит выбрать
источник, укажи `Prometheus`.

Открой афишу и страницу мест или отправь пробные запросы с Mac.
Домен задаётся при [установке Interlude через Helm](deployment-helm.md#3-установка-и-проверка).

```bash
curl -fsS http://interlude-helm.test/api/v1/events
curl -fsS http://interlude-helm.test/api/v1/events/live-jazz/seats
```

После следующего сбора метрик проверь три панели дашборда.

| Панель | Что показывает |
| --- | --- |
| Запросы в секунду | Средняя частота запросов к `/api/v1/*` за последние 5 минут |
| Доля ошибок 5xx | Доля ответов `5xx` в процентах. Когда запросов нет, на графике пропуск |
| Задержка p95 | Оценка времени, за которое завершились 95% запросов, в миллисекундах |

![Дашборд Grafana с частотой запросов, долей ошибок 5xx и задержкой p95 для Catalog и Booking](images/grafana-interlude-api.webp)

*Дашборд Interlude API под нагрузкой.*

## Справка

- [Чарт Prometheus и его настройки](https://github.com/prometheus-community/helm-charts/tree/main/charts/prometheus)
- [Установка Grafana через Helm](https://grafana.com/docs/grafana/latest/setup-grafana/installation/helm/)
- [Импорт дашборда Grafana](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/import-dashboards/)
