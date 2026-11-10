// src/lib/demo/year/time.ts — время демо-фирмы: моменты по поясу и рабочий день чата.
import { todayIn } from "@/lib/i18n/datetime";
import { addDaysIso } from "@/lib/marktzugang/dates";

/** Момент «дата + часы:минуты по поясу» в ISO. Пояс считаем через Intl: летнее время не хардкодим. */
export function zonedInstant(dateIso: string, hhmm: string, timeZone: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const guess = Date.parse(`${dateIso}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(
    new Date(guess),
  );
  const shownH = Number(parts.find((p) => p.type === "hour")?.value);
  const shownM = Number(parts.find((p) => p.type === "minute")?.value);
  // Насколько пояс убежал от UTC в этот момент (минуты); сутки — на случай перехода через полночь.
  let offset = shownH * 60 + shownM - (h * 60 + m);
  if (offset > 12 * 60) offset -= 24 * 60;
  if (offset < -12 * 60) offset += 24 * 60;
  return new Date(guess - offset * 60_000).toISOString();
}

/** Рабочий день чата: сегодня, если смена уже началась; иначе — последний будний день. */
export function chatWorkday(now: Date, timeZone: string): string {
  let day = todayIn(timeZone, now);
  const started = now.getTime() >= Date.parse(zonedInstant(day, "06:30", timeZone));
  const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());
  if (!started) day = addDaysIso(day, -1);
  while (isWeekend(day)) day = addDaysIso(day, -1);
  return day;
}
