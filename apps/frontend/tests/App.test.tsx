import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { ApiError } from "../src/api";
import { DraftStore } from "../src/reservation-flow";
import { cancelled, mockApi, reservation } from "./fixtures";

function setup(path = "/") {
  window.location.hash = path;
  const api = mockApi();
  const store = new DraftStore(localStorage);
  return { api, store };
}

describe("reservation screens", () => {
  it("loads the real catalog response and displays Moscow event times", async () => {
    const { api, store } = setup();
    render(<App api={api} store={store} />);
    expect(await screen.findByRole("link", { name: "Выбрать место — Вечер джаза" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Выбрать место — Камерная музыка" })).toBeVisible();
    expect(screen.getByText("12 марта 2027, 19:00")).toBeVisible();
  });

  it("selects one seat, submits and reads current state instead of trusting a stale creation replay", async () => {
    const { api, store } = setup("/events/live-jazz");
    vi.mocked(api.reservation).mockResolvedValue(cancelled);
    const user = userEvent.setup();
    render(<App api={api} store={store} />);
    expect(await screen.findByRole("radio", { name: "Ряд B, место 2, занято" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Забронировать/ })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "Ряд A, место 6, свободно" }));
    await user.click(screen.getByRole("button", { name: /Забронировать/ }));
    expect(await screen.findByRole("heading", { name: "Бронь отменена" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Бронь подтверждена" })).not.toBeInTheDocument();
    expect(api.create).toHaveBeenCalledWith({ event_id: "live-jazz", seat_id: "A06" }, expect.stringMatching(/^web-/));
    expect(api.reservation).toHaveBeenCalledWith(reservation.id, expect.any(AbortSignal));
  });

  it("does not show success on network failure, and keeps the same key through a user retry", async () => {
    const { api, store } = setup("/events/live-jazz");
    vi.mocked(api.create).mockRejectedValue(new ApiError(0, "network_error", "lost response"));
    const user = userEvent.setup();
    render(<App api={api} store={store} />);
    await user.click(await screen.findByRole("radio", { name: "Ряд A, место 6, свободно" }));
    await user.click(screen.getByRole("button", { name: /Забронировать/ }));
    await screen.findByRole("heading", { name: "Результат запроса уточняется" });
    const key = store.pending()!.key;
    expect(screen.queryByText("Бронь подтверждена")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Повторить запрос" }));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.create).mock.calls.map((call) => call[1])).toEqual([key, key]);
  });

  it("recovers an unresolved operation after a page reload", async () => {
    const { api, store } = setup("/events/live-jazz");
    const draft = store.begin({ event_id: "live-jazz", seat_id: "A06" });
    const user = userEvent.setup();
    render(<App api={api} store={new DraftStore(localStorage)} />);
    await user.click(await screen.findByRole("button", { name: "Проверить результат" }));
    expect(await screen.findByRole("heading", { name: "Бронь подтверждена" })).toBeVisible();
    expect(api.result).toHaveBeenCalledWith(draft.key);
    expect(api.create).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation before cancelling", async () => {
    const { api, store } = setup(`/reservations/${reservation.id}`);
    const user = userEvent.setup();
    render(<App api={api} store={store} />);
    await screen.findByRole("heading", { name: "Бронь подтверждена" });
    await user.click(screen.getByRole("button", { name: "Отменить бронь" }));
    expect(api.cancel).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Да, отменить" }));
    expect(await screen.findByRole("heading", { name: "Бронь отменена" })).toBeVisible();
    expect(api.cancel).toHaveBeenCalledWith(reservation.id);
  });

  it("shows unknown state when the saved reservation cannot be read", async () => {
    const { api, store } = setup(`/reservations/${reservation.id}`);
    vi.mocked(api.reservation).mockRejectedValue(new ApiError(503, "database_unavailable", "unavailable"));
    render(<App api={api} store={store} />);
    expect(await screen.findByRole("heading", { name: "Состояние пока неизвестно" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Отменить бронь" })).not.toBeInTheDocument();
  });

  it("does not fill a failed catalog with synthetic fallback events", async () => {
    const { api, store } = setup();
    vi.mocked(api.events).mockRejectedValue(new ApiError(503, "catalog_unavailable", "unavailable"));
    render(<App api={api} store={store} />);
    await screen.findByRole("alert");
    expect(screen.queryByRole("link", { name: /Выбрать место —/ })).not.toBeInTheDocument();
  });

  it("validates a reservation number before navigation", async () => {
    const { api, store } = setup("/find");
    const user = userEvent.setup();
    render(<App api={api} store={store} />);
    await user.type(screen.getByLabelText("Номер брони"), "bad-id");
    await user.click(screen.getByRole("button", { name: "Найти" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(api.reservation).not.toHaveBeenCalled();
  });
});
