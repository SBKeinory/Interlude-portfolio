import type { Event, Reservation, ReservationPayload, SavedResult, Seat } from "./types";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === "string";
const date = (value: unknown): value is string => string(value) && Number.isFinite(Date.parse(value));

export const isReservation = (value: unknown): value is Reservation => object(value)
  && [value.id, value.user_id, value.event_id, value.seat_id].every(string)
  && (value.status === "CONFIRMED" || value.status === "CANCELLED")
  && date(value.created_at) && (value.cancelled_at === null || date(value.cancelled_at));

const isEvent = (value: unknown): value is Event => object(value)
  && [value.id, value.title, value.description, value.venue].every(string) && date(value.starts_at);
const isSeat = (value: unknown): value is Seat => object(value)
  && [value.id, value.row].every(string) && Number.isInteger(value.number)
  && (value.status === "AVAILABLE" || value.status === "BOOKED");
const isSavedResult = (value: unknown): value is SavedResult => object(value)
  && ((value.original_status === 201 && isReservation(value.result))
    || (value.original_status === 409 && object(value.result) && object(value.result.error)
      && string(value.result.error.code) && string(value.result.error.message)));

export interface Api {
  events(signal?: AbortSignal): Promise<Event[]>;
  event(id: string, signal?: AbortSignal): Promise<Event>;
  seats(id: string, signal?: AbortSignal): Promise<Seat[]>;
  create(payload: ReservationPayload, key: string): Promise<Reservation>;
  reservation(id: string, signal?: AbortSignal): Promise<Reservation>;
  result(key: string): Promise<SavedResult>;
  cancel(id: string): Promise<Reservation>;
}

export function createApi({
  base = import.meta.env.VITE_API_BASE_URL || "",
  user = import.meta.env.VITE_DEMO_USER_ID || "demo-user",
  fetcher = globalThis.fetch.bind(globalThis),
  timeout = 12000,
} = {}): Api {
  const prefix = base.replace(/\/$/, "");
  async function request<T>(path: string, validate: (body: unknown) => body is T,
    init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const onAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await fetcher(`${prefix}/api/v1${path}`, {
        ...init, signal: controller.signal,
        headers: { "Accept": "application/json", "X-User-ID": user, ...init.headers },
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const code = object(body) && object(body.error) && string(body.error.code)
          ? body.error.code : "http_error";
        throw new ApiError(response.status, code, "API request failed");
      }
      if (!validate(body)) throw new ApiError(0, "invalid_response", "Invalid API response");
      return body;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(0, controller.signal.aborted ? "timeout" : "network_error",
        "The request result could not be received");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
  return {
    events: (signal) => request("/events", (body): body is Event[] =>
      Array.isArray(body) && body.every(isEvent), {}, signal),
    event: (id, signal) => request(`/events/${encodeURIComponent(id)}`, isEvent, {}, signal),
    seats: (id, signal) => request(`/events/${encodeURIComponent(id)}/seats`,
      (body): body is Seat[] => Array.isArray(body) && body.every(isSeat), {}, signal),
    create: (payload, key) => request("/reservations", isReservation, {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify(payload),
    }),
    reservation: (id, signal) => request(`/reservations/${encodeURIComponent(id)}`, isReservation, {}, signal),
    result: (key) => request(`/reservations/by-key/${encodeURIComponent(key)}`, isSavedResult),
    cancel: (id) => request(`/reservations/${encodeURIComponent(id)}/cancel`, isReservation, { method: "POST" }),
  };
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Не удалось выполнить действие. Попробуйте ещё раз.";
  const messages: Record<string, string> = {
    seat_taken: "Это место уже заняли. Выберите другое свободное место.",
    idempotency_conflict: "Данные запроса отличаются от сохранённых. Уточните результат прежней брони.",
    event_not_found: "Мероприятие не найдено.", seat_not_found: "Такого места нет в этом зале.",
    reservation_not_found: "Бронь не найдена. Проверьте номер.",
    key_not_found: "Завершённая бронь пока не найдена. Можно безопасно повторить прежний запрос.",
    catalog_unavailable: "Афиша временно недоступна. Попробуйте немного позже.",
    database_unavailable: "Сервис бронирования временно недоступен. Попробуйте немного позже.",
    invalid_request: "Проверьте введённые данные.",
    storage_unavailable: "Браузер не позволяет сохранить запрос. Разрешите хранение данных сайта и повторите попытку.",
    pending_conflict: "Сначала уточните результат предыдущего бронирования.",
    timeout: "Сервис не успел ответить. Попробуйте ещё раз.",
    network_error: "Нет связи с сервисом. Проверьте соединение и повторите попытку.",
    invalid_response: "Сервис вернул неожиданный ответ. Попробуйте ещё раз.",
  };
  return messages[error.code] || (error.status === 404 ? "Не найдено. Проверьте данные."
    : "Сервис временно недоступен. Попробуйте немного позже.");
}
