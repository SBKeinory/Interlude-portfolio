import { describe, expect, it, vi } from "vitest";
import { createApi } from "../src/api";
import { events, reservation } from "./fixtures";

describe("HTTP contract", () => {
  it("sends the actual JSON, demo user and idempotency key", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(reservation), { status: 201 }));
    const api = createApi({ fetcher, base: "/gateway/", user: "demo-user" });
    await api.create({ event_id: "live-jazz", seat_id: "A06" }, "stable-key");
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/gateway/api/v1/reservations");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "Idempotency-Key": "stable-key", "X-User-ID": "demo-user" });
    expect(JSON.parse(String(init.body))).toEqual({ event_id: "live-jazz", seat_id: "A06" });
  });
  it("rejects a malformed 2xx result instead of fabricating a successful reservation", async () => {
    const api = createApi({ fetcher: async () => new Response('{"success":true}', { status: 201 }) });
    await expect(api.create({ event_id: "live-jazz", seat_id: "A06" }, "key"))
      .rejects.toMatchObject({ code: "invalid_response", status: 0 });
  });
  it("does not automatically retry a failed mutation", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: { code: "database_unavailable" } }), { status: 503 }));
    await expect(createApi({ fetcher }).create({ event_id: "live-jazz", seat_id: "A06" }, "key"))
      .rejects.toMatchObject({ status: 503, code: "database_unavailable" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("validates catalog replies and returns the actual events", async () => {
    const api = createApi({ fetcher: async () => new Response(JSON.stringify(events)) });
    expect(await api.events()).toEqual(events);
  });
  it("bounds a stalled request", async () => {
    vi.useFakeTimers();
    try {
      const api = createApi({ timeout: 100, fetcher: (_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }) });
      const assertion = expect(api.events()).rejects.toMatchObject({ code: "timeout" });
      await vi.advanceTimersByTimeAsync(101);
      await assertion;
    } finally { vi.useRealTimers(); }
  });
});
