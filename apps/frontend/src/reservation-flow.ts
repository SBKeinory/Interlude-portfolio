import { ApiError, type Api } from "./api";
import type { PendingReservation, Reservation, ReservationPayload } from "./types";

export const PENDING_KEY = "interlude.pending.v1";
const RECENT_KEY = "interlude.recent.v1";

function newKey(): string {
  // getRandomValues works on HTTP lab addresses too, unlike crypto.randomUUID.
  return `web-${Array.from(crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export class DraftStore {
  constructor(private storage: Storage) {}
  pending(): PendingReservation | null {
    try {
      const raw = this.storage.getItem(PENDING_KEY);
      if (!raw) return null;
      const value = JSON.parse(raw) as PendingReservation;
      if (!value || typeof value.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value.key)
        || typeof value.payload?.event_id !== "string" || typeof value.payload?.seat_id !== "string"
        || typeof value.createdAt !== "string") throw new Error("Invalid saved draft");
      return value;
    } catch { throw new ApiError(0, "storage_unavailable", "Cannot read saved operation"); }
  }
  recent(): string[] {
    try {
      const value: unknown = JSON.parse(this.storage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(0, 10) : [];
    } catch { return []; }
  }
  begin(payload: ReservationPayload): PendingReservation {
    const existing = this.pending();
    if (existing) {
      if (existing.payload.event_id !== payload.event_id || existing.payload.seat_id !== payload.seat_id)
        throw new ApiError(0, "pending_conflict", "Resolve the previous operation first");
      return existing;
    }
    const draft = { key: newKey(), payload, createdAt: new Date().toISOString() };
    try { this.storage.setItem(PENDING_KEY, JSON.stringify(draft)); }
    catch { throw new ApiError(0, "storage_unavailable", "Cannot persist operation before sending"); }
    return draft;
  }
  clear(key: string) {
    if (this.pending()?.key === key) this.storage.removeItem(PENDING_KEY);
  }
  remember(id: string) {
    this.storage.setItem(RECENT_KEY, JSON.stringify([id, ...this.recent().filter((item) => item !== id)].slice(0, 10)));
  }
  complete(key: string, id: string) {
    // Save a way to find the reservation before removing its unresolved operation.
    this.remember(id);
    this.clear(key);
  }
}

export class ReservationFlow {
  constructor(private api: Api, private store: DraftStore) {}
  async submit(payload: ReservationPayload): Promise<Reservation> {
    return this.repeat(this.store.begin(payload));
  }
  async repeat(draft: PendingReservation): Promise<Reservation> {
    const current = this.store.pending();
    if (!current || current.key !== draft.key) throw new ApiError(0, "pending_conflict", "Draft changed");
    try {
      const reservation = await this.api.create(draft.payload, draft.key);
      this.store.complete(draft.key, reservation.id);
      return reservation;
    } catch (error) {
      // A timeout/5xx may hide a successful commit: retain the key and exact payload.
      if (error instanceof ApiError && ([400, 404].includes(error.status) || error.code === "seat_taken"))
        this.store.clear(draft.key);
      throw error;
    }
  }
  async resolve(draft: PendingReservation): Promise<Reservation> {
    const result = await this.api.result(draft.key);
    if (result.original_status === 409) {
      this.store.clear(draft.key);
      throw new ApiError(409, result.result.error.code, result.result.error.message);
    }
    this.store.complete(draft.key, result.result.id);
    return result.result;
  }
}
