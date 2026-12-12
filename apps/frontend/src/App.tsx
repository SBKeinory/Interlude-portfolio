import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type DependencyList, type FormEvent, type ReactNode,
} from "react";
import {
  ArrowLeft, ArrowRight, ArrowClockwise, CalendarBlank, CheckCircle, Copy,
  MagnifyingGlass, MapPin, Prohibit, SpinnerGap, Ticket, WarningCircle,
} from "@phosphor-icons/react";
import { ApiError, createApi, errorMessage, type Api } from "./api";
import { art, eventDate, eventMonth, eventTime } from "./content";
import { DraftStore, ReservationFlow } from "./reservation-flow";
import type { Event, PendingReservation, Reservation, Seat } from "./types";

interface AppContextValue {
  api: Api;
  store: DraftStore;
  flow: ReservationFlow;
  pending: PendingReservation | null;
  busy: boolean;
  perform<T>(action: () => Promise<T>): Promise<T>;
}
const AppContext = createContext<AppContextValue | null>(null);
function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error("Missing Interlude context");
  return context;
}

function browserStore() {
  try { return new DraftStore(window.localStorage); }
  catch {
    const unavailable = () => { throw new Error("Storage unavailable"); };
    return new DraftStore({ getItem: unavailable, setItem: unavailable, removeItem: unavailable } as unknown as Storage);
  }
}
function safePending(store: DraftStore) {
  try { return store.pending(); } catch { return null; }
}

type Route = { page: "home" | "find" | "missing" } | { page: "event" | "reservation"; id: string };
function readRoute(): Route {
  const path = window.location.hash.slice(1) || "/";
  if (path === "/" || path === "") return { page: "home" };
  if (path === "/find") return { page: "find" };
  const match = path.match(/^\/(events|reservations)\/([A-Za-z0-9-]+)$/);
  if (!match) return { page: "missing" };
  return { page: match[1] === "events" ? "event" : "reservation", id: match[2] };
}
export function navigate(path: string) { window.location.hash = path; }

function useResource<T>(load: (signal: AbortSignal) => Promise<T>, dependencies: DependencyList) {
  const [state, setState] = useState<{ value?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setState({ loading: true });
    load(controller.signal).then((value) => {
      if (current) setState({ value, loading: false });
    }).catch((error: unknown) => { if (current) setState({ error, loading: false }); });
    return () => { current = false; controller.abort(); };
    // Callers supply every value captured by load. A separate revision supports explicit refresh.
  }, [...dependencies, revision]);
  return { ...state, reload: () => setRevision((value) => value + 1),
    replace: (value: T) => setState({ value, loading: false }) };
}

function Logo() {
  return <a href="#/" className="logo" aria-label="Interlude — главная" onClick={() => {
    if (!window.location.hash || window.location.hash === "#/") window.scrollTo({ top: 0, behavior: "smooth" });
  }}>Inter<span>lude</span>
    <Ticket size={25} weight="fill" aria-hidden="true" /></a>;
}
function Arrow() { return <ArrowRight size={22} aria-hidden="true" />; }
function Loading({ children = "Загружаем…" }: { children?: ReactNode }) {
  return <div className="loading" role="status"><SpinnerGap size={24} className="spin" aria-hidden="true" />{children}</div>;
}
function ErrorPanel({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div className="notice notice-error" role="alert"><WarningCircle size={24} aria-hidden="true" />
    <div><p>{errorMessage(error)}</p>{retry && <button className="text-button" onClick={retry}>
      Попробовать снова <ArrowClockwise size={16} aria-hidden="true" /></button>}</div></div>;
}
function EventMeta({ event }: { event: Event }) {
  return <div className="event-meta"><span><CalendarBlank size={18} aria-hidden="true" />
    {eventDate(event.starts_at)}, {eventTime(event.starts_at)}</span>
    <span><MapPin size={18} aria-hidden="true" />{event.venue}</span></div>;
}

function PendingNotice() {
  const { pending, busy } = useApp();
  if (!pending || busy) return null;
  return <aside className="pending-notice" aria-label="Незавершённое бронирование">
    <WarningCircle size={22} aria-hidden="true" /><p>Результат предыдущего бронирования ещё не уточнён.</p>
    <a href={`#/events/${pending.payload.event_id}`}>Уточнить бронь <Arrow /></a></aside>;
}

function Home() {
  const { api } = useApp();
  const events = useResource((signal) => api.events(signal), [api]);
  const featured = events.value?.find((event) => event.id === "indie-night");
  return <>
    <section className="hero" aria-labelledby="hero-title">
      <img className="hero-image" src="/images/concert-hero.png" alt="" fetchPriority="high" />
      <div className="container hero-content"><h1 id="hero-title"><span>Музыка ближе,</span><span>чем кажется.</span></h1>
        <p>Выберите вечер. Забронируйте своё место.</p>
        <button className="button button-primary" onClick={() => document.getElementById("events")?.scrollIntoView({ behavior: "smooth" })}>
          Смотреть афишу <Arrow /></button>
        {featured && <span className="hero-caption">{featured.title} · {eventDate(featured.starts_at)} · {eventTime(featured.starts_at)}</span>}
      </div>
    </section>
    <section id="events" className="container events-section" aria-labelledby="events-title">
      <div className="section-heading"><h2 id="events-title">Афиша</h2>
        {events.value && events.value.length > 0 && <span>{eventMonth(events.value)}</span>}</div>
      {events.loading && <Loading>Загружаем афишу…</Loading>}
      {events.error != null && <ErrorPanel error={events.error} retry={events.reload} />}
      {events.value?.length === 0 && <div className="empty-state"><Ticket size={36} aria-hidden="true" />
        <h3>Пока без концертов</h3><p>Загляните сюда чуть позже.</p></div>}
      <div className="event-grid">{events.value?.map((event) => {
        const image = art[event.id];
        return <article className="event-card" key={event.id}>
          <a href={`#/events/${event.id}`} className="event-image-link" tabIndex={-1} aria-hidden="true">
            <img src={image?.image || "/images/concert-hero.png"} alt="" loading="lazy" /></a>
          <h3><a href={`#/events/${event.id}`}>{event.title}</a></h3>
          <p className="event-date">{eventDate(event.starts_at)}, {eventTime(event.starts_at)}</p>
          <p className="event-venue">{event.venue}</p>
          <a className="button button-outline card-button" href={`#/events/${event.id}`} aria-label={`Выбрать место — ${event.title}`}>
            Выбрать место <Arrow /></a>
        </article>;
      })}</div>
    </section>
    <section id="how" className="container how-section" aria-labelledby="how-title"><h2 id="how-title">Как забронировать</h2>
      <ol className="steps"><li><span className="step-number">1</span><div><h3>Выберите событие</h3><p>Откройте афишу и выберите интересующий вечер.</p></div></li>
        <li><span className="step-number">2</span><div><h3>Выберите одно место</h3><p>Укажите свободное место в зале.</p></div></li>
        <li><span className="step-number">3</span><div><h3>Получите номер брони</h3><p>Подтверждение появится прямо на сайте.</p></div></li></ol>
    </section>
  </>;
}

function Recovery({ draft, onError }: { draft: PendingReservation; onError(error: unknown): void }) {
  const { flow, perform, busy } = useApp();
  async function recover(repeat: boolean) {
    onError(null);
    try {
      const reservation = await perform(() => repeat ? flow.repeat(draft) : flow.resolve(draft));
      navigate(`/reservations/${reservation.id}`);
    } catch (error) { onError(error); }
  }
  return <div className="recovery" role="status"><WarningCircle size={28} aria-hidden="true" />
    <h3>Результат запроса уточняется</h3>
    <p>Ответ мог потеряться, хотя место уже забронировано. Сначала проверьте результат. Повтор использует тот же запрос.</p>
    <button className="button button-primary" disabled={busy} onClick={() => recover(false)}>
      {busy ? "Проверяем…" : "Проверить результат"}</button>
    <button className="button button-outline" disabled={busy} onClick={() => recover(true)}>Повторить запрос</button>
  </div>;
}

function EventPage({ id }: { id: string }) {
  const { api, flow, pending, perform, busy } = useApp();
  const event = useResource((signal) => api.event(id, signal), [api, id]);
  const seats = useResource((signal) => api.seats(id, signal), [api, id]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState<unknown>(null);
  const currentDraft = pending?.payload.event_id === id ? pending : null;
  const selectedSeat = currentDraft?.payload.seat_id || selected;
  const seat = seats.value?.find((item) => item.id === selectedSeat);
  const rows = [...new Set(seats.value?.map((item) => item.row) || [])];
  const canBook = !!seat && seat.status === "AVAILABLE" && !pending && !busy;
  useEffect(() => { setSelected(""); setError(null); }, [id]);
  useEffect(() => {
    if (selected && seats.value && !seats.value.some((item) => item.id === selected && item.status === "AVAILABLE"))
      setSelected("");
  }, [selected, seats.value]);

  async function reserve() {
    if (!canBook) return;
    setError(null);
    try {
      const result = await perform(() => flow.submit({ event_id: id, seat_id: selected }));
      // Always fetch current state on the destination page. A replay can predate a cancellation.
      navigate(`/reservations/${result.id}`);
    } catch (failure) {
      setError(failure);
      if (failure instanceof ApiError && failure.code === "seat_taken") { setSelected(""); seats.reload(); }
    }
  }
  const title = event.value?.title || art[id]?.title || "Мероприятие";
  return <section className="container inner-page">
    <a href="#/" className="back-link"><ArrowLeft size={18} aria-hidden="true" />К афише</a>
    <div className="event-page-heading"><div><p className="eyebrow">Ваш следующий вечер</p><h1>{title}</h1>
      {event.value && <EventMeta event={event.value} />}
      {event.loading && <Loading>Загружаем событие…</Loading>}
      {event.error != null && <ErrorPanel error={event.error} retry={event.reload} />}
    </div><img src={art[id]?.image || "/images/concert-hero.png"} alt={art[id]?.alt || "Концертная сцена"} /></div>
    <div className="booking-layout"><div className="seat-section"><div className="section-heading"><div>
      <h2>Выберите место</h2><p className="muted">Можно забронировать одно место.</p></div>
      <button className="icon-button" onClick={seats.reload} disabled={seats.loading || busy} aria-label="Обновить занятость мест">
        <ArrowClockwise size={22} aria-hidden="true" /></button></div>
      {seats.loading && <Loading>Проверяем свободные места…</Loading>}
      {seats.error != null && <ErrorPanel error={seats.error} retry={seats.reload} />}
      {seats.value && seats.value.length === 0 && <p className="empty-state">В этом зале пока нет доступной схемы мест.</p>}
      {!!seats.value?.length && <><div className="seat-scroll"><fieldset className="seat-map" disabled={!!pending || busy}>
        <legend className="sr-only">Места в зале</legend><div className="stage">Сцена</div>
        {rows.map((row) => <div className="seat-row" key={row}><span className="row-name" aria-hidden="true">{row}</span>
          <div className="seat-row-options">{seats.value?.filter((item) => item.row === row).map((item) => <SeatOption
            key={item.id} seat={item} checked={item.id === selectedSeat} onChange={() => { setSelected(item.id); setError(null); }} />)}</div></div>)}
      </fieldset></div><p className="scroll-hint">Схему можно прокрутить по горизонтали.</p>
      <div className="seat-legend"><span><span className="legend-seat" />Свободно</span>
        <span><Prohibit size={19} aria-hidden="true" />Занято</span><span><span className="legend-seat selected" />Выбрано</span></div>
      <p className="seat-note">Занятость проверяется при бронировании. Пока вы выбираете, место может занять другой зритель.</p></>}
    </div><aside className="booking-summary" aria-label="Выбранное место"><h2>Ваше место</h2>
      <h3>{title}</h3>{event.value && <p className="muted">{eventDate(event.value.starts_at)} · {eventTime(event.value.starts_at)}</p>}
      {currentDraft ? (busy ? <Loading>Проверяем результат…</Loading> : <Recovery draft={currentDraft} onError={setError} />) : <>
        {pending ? <div className="notice"><p>Сначала уточните предыдущую бронь.</p>
          <a className="text-button" href={`#/events/${pending.payload.event_id}`}>Перейти к ней <Arrow /></a></div>
          : seat ? <dl className="seat-detail"><div><dt>Ряд</dt><dd>{seat.row}</dd></div><div><dt>Место</dt><dd>{seat.number}</dd></div>
            <div><dt>Код места</dt><dd>{seat.id}</dd></div></dl>
            : <p className="selection-placeholder">Выберите свободное место на схеме зала.</p>}
        <button className="button button-primary full-width" disabled={!canBook} onClick={reserve}>
          {busy ? <><SpinnerGap size={20} className="spin" aria-hidden="true" />Бронируем…</> : <>Забронировать <Arrow /></>}</button>
      </>}
      {error != null && <ErrorPanel error={error} />}
      <p className="demo-note">Тестовое бронирование · без оплаты</p><p className="timezone-note">Время указано по Москве</p>
    </aside></div>
  </section>;
}

function SeatOption({ seat, checked, onChange }: { seat: Seat; checked: boolean; onChange(): void }) {
  return <label className={`seat-option ${checked ? "is-selected" : ""} ${seat.status === "BOOKED" ? "is-booked" : ""}`}>
    <input type="radio" name="seat" value={seat.id} checked={checked} onChange={onChange} disabled={seat.status === "BOOKED"}
      aria-label={`Ряд ${seat.row}, место ${seat.number}, ${seat.status === "BOOKED" ? "занято" : "свободно"}`} />
    <span className="seat-face">{String(seat.number).padStart(2, "0")}
      {seat.status === "BOOKED" && <Prohibit size={12} aria-hidden="true" />}</span></label>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function FindPage() {
  const { store } = useApp();
  const [id, setId] = useState("");
  const [invalid, setInvalid] = useState(false);
  const recent = store.recent();
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!UUID_PATTERN.test(id.trim())) { setInvalid(true); return; }
    navigate(`/reservations/${id.trim()}`);
  }
  return <section className="container inner-page find-page"><a href="#/" className="back-link"><ArrowLeft size={18} />К афише</a>
    <div className="page-intro"><p className="eyebrow">Ваши планы на вечер</p><h1>Найти бронь</h1>
      <p>Введите номер, который вы получили после бронирования. Здесь можно проверить состояние и отменить бронь.</p></div>
    <form className="find-form" onSubmit={submit}><label htmlFor="reservation-id">Номер брони</label>
      <div className="find-input-row"><input id="reservation-id" value={id} onChange={(event) => { setId(event.target.value); setInvalid(false); }}
        placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" autoComplete="off" autoCapitalize="off" spellCheck={false}
        aria-invalid={invalid} aria-describedby={invalid ? "find-error" : undefined} />
        <button className="button button-primary" type="submit"><MagnifyingGlass size={20} aria-hidden="true" />Найти</button></div>
      {invalid && <p id="find-error" className="field-error" role="alert">Проверьте номер: нужны 32 символа и четыре дефиса, как в подтверждении.</p>}
    </form>
    {recent.length > 0 && <section className="recent-section"><h2>На этом устройстве</h2><p className="muted">Состояние каждой брони проверим при открытии.</p>
      <ul>{recent.map((reservationId) => <li key={reservationId}><a href={`#/reservations/${reservationId}`}>
        <Ticket size={22} aria-hidden="true" /><span>{reservationId}</span><Arrow /></a></li>)}</ul></section>}
  </section>;
}

function ReservationPage({ id }: { id: string }) {
  const { api, perform, busy } = useApp();
  const reservation = useResource((signal) => api.reservation(id, signal), [api, id]);
  const [actionError, setActionError] = useState<unknown>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setConfirmCancel(false); setActionError(null); setCopied(false); }, [id]);
  async function cancel() {
    setActionError(null);
    try { reservation.replace(await perform(() => api.cancel(id))); setConfirmCancel(false); }
    catch (error) {
      setActionError(error);
      // Cancellation may have committed despite a lost answer: re-read rather than assume.
      reservation.reload();
    }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(id); setCopied(true); }
    catch { setCopied(false); document.getElementById("booking-number")?.focus(); }
  }
  return <section className="container inner-page reservation-page"><a href="#/" className="back-link"><ArrowLeft size={18} />К афише</a>
    {reservation.loading && <Loading>Проверяем состояние брони…</Loading>}
    {reservation.error != null && <><h1>Состояние пока неизвестно</h1><ErrorPanel error={reservation.error} retry={reservation.reload} />
      <p className="muted">Номер брони: <span className="wrap-anywhere">{id}</span></p></>}
    {reservation.value && <ReservationDetails reservation={reservation.value} copied={copied} copy={copy}
      refresh={reservation.reload} confirmCancel={confirmCancel} setConfirmCancel={setConfirmCancel} cancel={cancel} busy={busy} />}
    {actionError != null && <ErrorPanel error={actionError} />}
  </section>;
}

function ReservationDetails({ reservation, copied, copy, refresh, confirmCancel, setConfirmCancel, cancel, busy }: {
  reservation: Reservation; copied: boolean; copy(): void; refresh(): void;
  confirmCancel: boolean; setConfirmCancel(value: boolean): void; cancel(): void; busy: boolean;
}) {
  const { api } = useApp();
  const event = useResource((signal) => api.event(reservation.event_id, signal), [api, reservation.event_id]);
  const confirmed = reservation.status === "CONFIRMED";
  return <div className="reservation-content">
    <div className={`reservation-state ${confirmed ? "confirmed" : "cancelled"}`}><CheckCircle size={42} weight="duotone" aria-hidden="true" />
      <p className="eyebrow">{confirmed ? "До встречи в зале" : "Планы изменились"}</p>
      <h1>{confirmed ? "Бронь подтверждена" : "Бронь отменена"}</h1>
      <p>{confirmed ? "Место за вами. Сохраните номер, чтобы вернуться к брони." : "Место снова доступно. Вы можете выбрать другой вечер."}</p></div>
    <div className="reservation-ticket"><div><h2>{event.value?.title || art[reservation.event_id]?.title || "Мероприятие"}</h2>
      {event.value && <EventMeta event={event.value} />}
      {event.error != null && <p className="muted">Детали события временно недоступны. Состояние брони получено из сервиса бронирования.</p>}
      <span className={`status-label ${confirmed ? "status-confirmed" : "status-cancelled"}`}>{confirmed ? "Подтверждена" : "Отменена"}</span></div>
      <div className="ticket-seat"><span>Ваше место</span><strong>{reservation.seat_id}</strong></div></div>
    <div className="booking-number"><label htmlFor="booking-number">Номер брони</label><div>
      <input id="booking-number" readOnly value={reservation.id} onFocus={(event) => event.currentTarget.select()} />
      <button className="icon-button" onClick={copy} aria-label="Скопировать номер брони"><Copy size={22} aria-hidden="true" /></button></div>
      <span className="copy-note" role="status">{copied ? "Номер скопирован" : "Нажмите на номер, чтобы выделить его."}</span></div>
    <div className="reservation-actions"><button className="button button-outline" onClick={refresh} disabled={busy}>
      <ArrowClockwise size={18} aria-hidden="true" />Обновить состояние</button>
      {confirmed && !confirmCancel && <button className="text-button muted" onClick={() => setConfirmCancel(true)} disabled={busy}>Отменить бронь</button>}
      {!confirmed && <a className="button button-primary" href="#/">Выбрать событие <Arrow /></a>}</div>
    {confirmCancel && confirmed && <div className="cancel-confirmation"><h3>Отменить бронирование?</h3><p>Место освободится для других зрителей.</p>
      <div><button className="button button-danger" disabled={busy} onClick={cancel}>{busy ? "Отменяем…" : "Да, отменить"}</button>
        <button className="button button-outline" disabled={busy} onClick={() => setConfirmCancel(false)}>Оставить бронь</button></div></div>}
    <p className="demo-note">Тестовое бронирование · без оплаты</p>
  </div>;
}

export function App({ api: providedApi, store: providedStore }: { api?: Api; store?: DraftStore } = {}) {
  const api = useMemo(() => providedApi || createApi(), [providedApi]);
  const store = useMemo(() => providedStore || browserStore(), [providedStore]);
  const flow = useMemo(() => new ReservationFlow(api, store), [api, store]);
  const [route, setRoute] = useState<Route>(readRoute);
  const [pending, setPending] = useState(() => safePending(store));
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  const refreshPending = useCallback(() => setPending(safePending(store)), [store]);
  useEffect(() => {
    const update = () => { setRoute(readRoute()); window.scrollTo({ top: 0, behavior: "auto" }); };
    window.addEventListener("hashchange", update);
    window.addEventListener("storage", refreshPending);
    return () => { window.removeEventListener("hashchange", update); window.removeEventListener("storage", refreshPending); };
  }, [refreshPending]);
  useEffect(() => {
    document.title = `${route.page === "find" ? "Найти бронь" : route.page === "reservation" ? "Ваша бронь" : "Музыка ближе"} — Interlude`;
    document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
  }, [route]);
  useEffect(() => {
    if (route.page === "home" && scrollTarget) {
      const frame = requestAnimationFrame(() => {
        document.getElementById(scrollTarget)?.scrollIntoView({ behavior: "smooth" });
        setScrollTarget(null);
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [route, scrollTarget]);
  async function perform<T,>(action: () => Promise<T>): Promise<T> {
    if (running.current) throw new ApiError(0, "pending_conflict", "Another action is already running");
    running.current = true;
    setBusy(true);
    try {
      const result = action();
      refreshPending();
      return await result;
    } finally { running.current = false; setBusy(false); refreshPending(); }
  }
  function scrollToSection(id: string) {
    if (route.page === "home") document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    else { setScrollTarget(id); navigate("/"); }
  }
  return <AppContext.Provider value={{ api, store, flow, pending, busy, perform }}>
    <a className="skip-link" href="#main-content" onClick={(event) => { event.preventDefault(); document.getElementById("main-content")?.focus(); }}>К содержимому</a>
    <header className="site-header"><div className="container header-content"><Logo /><nav aria-label="Главная навигация">
      <a href="#/" className={route.page === "home" || route.page === "event" ? "active" : ""} onClick={(event) => { event.preventDefault(); scrollToSection("events"); }}>Афиша</a>
      <a href="#/" className="how-link" onClick={(event) => { event.preventDefault(); scrollToSection("how"); }}>Как забронировать</a>
      <a href="#/find" className={`nav-find ${route.page === "find" ? "active" : ""}`}>Найти бронь</a>
    </nav></div></header>
    <PendingNotice />
    <main id="main-content" tabIndex={-1}>
      {route.page === "home" && <Home />}
      {route.page === "event" && <EventPage key={route.id} id={route.id} />}
      {route.page === "find" && <FindPage />}
      {route.page === "reservation" && <ReservationPage key={route.id} id={route.id} />}
      {route.page === "missing" && <section className="container inner-page"><h1>Страница не найдена</h1><a className="button button-primary" href="#/">Вернуться к афише <Arrow /></a></section>}
    </main>
    <footer className="site-footer"><div className="container footer-content"><Logo /><p>Тестовое бронирование · без оплаты. <span>Время по Москве.</span></p></div></footer>
  </AppContext.Provider>;
}
