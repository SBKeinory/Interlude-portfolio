import type { Event } from "./types";

export const art: Record<string, { image: string; alt: string; title: string }> = {
  "live-jazz": { image: "/images/live-jazz.png", alt: "Саксофонист в тёплом свете сцены", title: "Вечер джаза" },
  "chamber-music": { image: "/images/chamber-music.png", alt: "Скрипачка камерного ансамбля", title: "Камерная музыка" },
  "indie-night": { image: "/images/indie-night.png", alt: "Гитарист в фиолетовом свете софитов", title: "Инди-вечер" },
};
const dateOptions = { timeZone: "Europe/Moscow" };
export const eventDate = (date: string) => new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "long", year: "numeric", ...dateOptions,
}).format(new Date(date)).replace(/ г\.$/, "");
export const eventTime = (date: string) => new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit", minute: "2-digit", ...dateOptions,
}).format(new Date(date));
export const eventMonth = (events: Event[]) => {
  const months = [...new Set(events.map((event) => new Intl.DateTimeFormat("ru-RU", {
    month: "long", year: "numeric", ...dateOptions,
  }).format(new Date(event.starts_at)).replace(/ г\.$/, "")))];
  return months.length === 1 ? months[0][0].toUpperCase() + months[0].slice(1) : "Ближайшие события";
};
