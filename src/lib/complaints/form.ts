// Чистые помощники формы жалобы: значения полей из записи и порядок людей в ручном выборе.
import type { ComplaintDriverSource, ComplaintStatus } from "@/types/database";
import type { DriverResolution } from "./driver-resolve";
import type { ComplaintPerson, ComplaintTour } from "./people-server";

/**
 * Момент (ISO с поясом) → местная минута `YYYY-MM-DDTHH:mm` в поясе фирмы — значение
 * поля «дата и время». Обратный разбор (в поясе фирмы) делает server action.
 */
export function isoToLocalMinute(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(t));
  const g = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}

const WORK_RANK = (w: boolean | null) => (w === true ? 0 : w === null ? 1 : 2);

/**
 * Люди для ручного выбора водителя (U3): сначала работавшие в этот день, затем без
 * периодов занятости (импорт), затем не работавшие; внутри — действующие раньше
 * уволенных, по имени. Уволенных не прячем: жалоба приходит задним числом.
 */
export function sortComplaintPeople(people: readonly ComplaintPerson[], locale = "de"): ComplaintPerson[] {
  return [...people].sort(
    (a, b) =>
      WORK_RANK(a.worked_on_date) - WORK_RANK(b.worked_on_date) ||
      Number(b.is_active) - Number(a.is_active) ||
      a.full_name.localeCompare(b.full_name, locale),
  );
}

/** Номера туров для подсказок: действующие раньше архивных, без повторов. */
export function tourSuggestions(tours: readonly ComplaintTour[]): string[] {
  const sorted = [...tours].sort(
    (a, b) => Number(a.is_archived) - Number(b.is_archived) || a.tour_number.localeCompare(b.tour_number, "de", { numeric: true }),
  );
  return [...new Set(sorted.map((t) => t.tour_number.trim()).filter(Boolean))];
}

/** Закрыта ли жалоба — для «Вернуть в работу» у дубля задачи. «Ждут Auftraggeber» ещё не закрыта. */
export function isClosedStatus(status: ComplaintStatus): boolean {
  return status !== "open" && status !== "waiting_client";
}

/** Подсказки, совпадающие с набранным текстом (без учёта регистра); пустой ввод — все. */
export function matchSuggestions(all: readonly string[], query: string, max = 8): string[] {
  const q = query.trim().toLowerCase();
  const list = q ? all.filter((s) => s.toLowerCase().includes(q) && s.toLowerCase() !== q) : [...all];
  return list.slice(0, max);
}

export type DriverPick = { driverId: string; source: ComplaintDriverSource | null; byReceivedDate: boolean };
export type DriverDecision = { action: "keep" } | ({ action: "apply" } & DriverPick) | ({ action: "suggest" } & DriverPick);

/**
 * Что делать с ответом определения водителя.
 * - Новая жалоба: подставляем (и снимаем, если не определён), пока человек не выбрал сам.
 * - Правка: сохранённого водителя молча не меняем и не стираем. Другой определённый
 *   водитель — только предложение «Подставить»; «не определён» и кандидаты — подсказка.
 */
export function decideDriver(input: {
  editing: boolean;
  manual: boolean;
  currentDriverId: string;
  resolution: Pick<DriverResolution, "driverId" | "source"> | null;
  hasDeliveredAt: boolean;
}): DriverDecision {
  const r = input.resolution;
  if (!r) return { action: "keep" };
  const pick: DriverPick = {
    driverId: r.driverId ?? "",
    source: r.driverId ? r.source : null,
    byReceivedDate: Boolean(r.driverId) && !input.hasDeliveredAt,
  };
  if (input.editing) {
    return r.driverId && r.driverId !== input.currentDriverId ? { action: "suggest", ...pick } : { action: "keep" };
  }
  return input.manual ? { action: "keep" } : { action: "apply", ...pick };
}
