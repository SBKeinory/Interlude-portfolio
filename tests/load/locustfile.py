from locust import HttpUser, between, task


class InterludeUser(HttpUser):
    wait_time = between(1, 2)

    @task
    def browse_events(self):
        self.client.get("/api/v1/events", timeout=5)
        self.client.get("/api/v1/events/live-jazz/seats", timeout=5)
