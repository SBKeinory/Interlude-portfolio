import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api";
import { DraftStore, PENDING_KEY, ReservationFlow } from "../src/reservation-flow";
import { mockApi, reservation } from "./fixtures";

const payload = { event_id: "live-jazz", seat_id: "A06" };

describe("durable reservation attempts", () => {
  it("persists the key BEFORE sending and reuses it after failure and reload", async () => {
    const api = mockApi();
    const store = new DraftStore(localStorage);
    const sent: string[] = [];
    vi.mocked(api.create).mockImplementation(async (_payload, key) => {
      expect(store.pending()?.key).toBe(key);
      sent.push(key);
      throw new ApiError(503, "database_unavailable", "lost response");
    });
    await expect(new ReservationFlow(api, store).submit(payload)).rejects.toThrow();
    const reloadedStore = new DraftStore(localStorage);
    const draft = reloadedStore.pending()!;
    vi.mocked(api.create).mockImplementation(async (body, key) => {
      expect(body).toEqual(payload); sent.push(key); return reservation;
    });
    await new ReservationFlow(api, reloadedStore).repeat(draft);
    expect(sent[0]).toBe(sent[1]);
    expect(reloadedStore.pending()).toBeNull();
    expect(reloadedStore.recent()).toContain(reservation.id);
  });

  it("retains unresolved requests on HTTP 500, timeouts and invalid successful replies", async () => {
    for (const error of [new ApiError(500, "http_error", "failure"),
      new ApiError(0, "timeout", "timeout"), new ApiError(0, "invalid_response", "bad JSON")]) {
      localStorage.clear();
      const api = mockApi();
      vi.mocked(api.create).mockRejectedValue(error);
      const store = new DraftStore(localStorage);
      await expect(new ReservationFlow(api, store).submit(payload)).rejects.toThrow();
      expect(store.pending()?.payload).toEqual(payload);
    }
  });

  it("does not overwrite an unresolved attempt with another seat", async () => {
    const api = mockApi();
    const store = new DraftStore(localStorage);
    const original = store.begin(payload);
    await expect(new ReservationFlow(api, store).submit({ ...payload, seat_id: "A07" }))
      .rejects.toMatchObject({ code: "pending_conflict" });
    expect(store.pending()).toEqual(original);
    expect(api.create).not.toHaveBeenCalled();
  });

  it("keeps the same key when a lookup returns 404 while the first request might still be running", async () => {
    const api = mockApi();
    const store = new DraftStore(localStorage);
    const draft = store.begin(payload);
    vi.mocked(api.result).mockRejectedValue(new ApiError(404, "key_not_found", "not finished"));
    await expect(new ReservationFlow(api, store).resolve(draft)).rejects.toThrow();
    expect(store.pending()?.key).toBe(draft.key);
  });

  it("resolves a lost response without submitting another create", async () => {
    const api = mockApi();
    const store = new DraftStore(localStorage);
    const result = await new ReservationFlow(api, store).resolve(store.begin(payload));
    expect(result.id).toBe(reservation.id);
    expect(api.create).not.toHaveBeenCalled();
    expect(store.pending()).toBeNull();
  });

  it("clears terminal seat conflicts so a new operation gets a new key", async () => {
    const api = mockApi();
    const store = new DraftStore(localStorage);
    const first = store.begin(payload);
    vi.mocked(api.create).mockRejectedValue(new ApiError(409, "seat_taken", "occupied"));
    await expect(new ReservationFlow(api, store).repeat(first)).rejects.toThrow();
    expect(store.pending()).toBeNull();
    expect(store.begin({ ...payload, seat_id: "A07" }).key).not.toBe(first.key);
  });

  it("does not send a request when browser persistence fails", async () => {
    const api = mockApi();
    const storage = { getItem: () => null, setItem: () => { throw new Error("blocked"); } } as unknown as Storage;
    await expect(new ReservationFlow(api, new DraftStore(storage)).submit(payload))
      .rejects.toMatchObject({ code: "storage_unavailable" });
    expect(api.create).not.toHaveBeenCalled();
  });

  it("does not discard a corrupted draft and silently invent a new key", async () => {
    const api = mockApi();
    localStorage.setItem(PENDING_KEY, "{bad JSON");
    await expect(new ReservationFlow(api, new DraftStore(localStorage)).submit(payload))
      .rejects.toMatchObject({ code: "storage_unavailable" });
    expect(api.create).not.toHaveBeenCalled();
  });
});
