export interface Event {
  id: string;
  title: string;
  description: string;
  starts_at: string;
  venue: string;
}

export interface Seat {
  id: string;
  row: string;
  number: number;
  status: "AVAILABLE" | "BOOKED";
}

export interface ReservationPayload {
  event_id: string;
  seat_id: string;
}

export interface Reservation extends ReservationPayload {
  id: string;
  user_id: string;
  status: "CONFIRMED" | "CANCELLED";
  created_at: string;
  cancelled_at: string | null;
}

export interface PendingReservation {
  key: string;
  payload: ReservationPayload;
  createdAt: string;
}

export type SavedResult =
  | { original_status: 201; result: Reservation }
  | { original_status: 409; result: { error: { code: string; message: string } } };
