import { vi } from "vitest";
import type { Api } from "../src/api";
import type { Event, Reservation, Seat } from "../src/types";

export const events: Event[] = [
  { id: "live-jazz", title: "Вечер джаза", starts_at: "2027-03-12T16:00:00Z", venue: "Малый зал", description: "Демонстрационный концерт" },
  { id: "chamber-music", title: "Камерная музыка", starts_at: "2027-03-19T16:00:00Z", venue: "Камерный зал", description: "Демонстрационная программа" },
  { id: "indie-night", title: "Инди-вечер", starts_at: "2027-03-26T16:00:00Z", venue: "Клубный зал", description: "Демонстрационный фестиваль" },
];
export const seats: Seat[] = [..."ABC"].flatMap((row) => Array.from({ length: 10 }, (_, index) => ({
  id: `${row}${String(index + 1).padStart(2, "0")}`, row, number: index + 1,
  status: row === "B" && index === 1 ? "BOOKED" as const : "AVAILABLE" as const,
})));
export const reservation: Reservation = {
  id: "eaa35509-1c69-4c64-8314-04eafc3e57ac", user_id: "demo-user", event_id: "live-jazz", seat_id: "A06",
  status: "CONFIRMED", created_at: "2026-10-29T09:00:00Z", cancelled_at: null,
};
export const cancelled: Reservation = { ...reservation, status: "CANCELLED", cancelled_at: "2026-10-29T10:00:00Z" };
export function mockApi(): Api {
  return {
    events: vi.fn(async () => events), event: vi.fn(async () => events[0]), seats: vi.fn(async () => seats),
    create: vi.fn(async () => reservation), reservation: vi.fn(async () => reservation),
    result: vi.fn(async () => ({ original_status: 201 as const, result: reservation })),
    cancel: vi.fn(async () => cancelled),
  };
}
