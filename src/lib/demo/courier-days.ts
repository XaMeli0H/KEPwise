// src/lib/demo/courier-days.ts — строки дней курьеров FLEX для `scripts/seed-demo.ts`.
//
// «Demo Transport GmbH» — фирма, с которой снимают кадры лендинга (`scripts/screenshots.ts`);
// кадру «День» нужен день, где записаны три курьера. Скрипт засева в тестах не исполняется,
// поэтому строки собирает чистая функция: её вывод тест сверяет с правилами миграции 245.
// Устроено как блок курьеров в засеве публичного демо (`seed.ts`): у каждого курьера свой
// круг видов; день отсутствия пропускается; в день, когда курьер ведёт тур, — только заметка;
// у второго курьера три последних прошедших дня пусты («не заполнено»).
import { shiftMonth } from "@/lib/fleet-usage/calendar";
import { addDays, weekday } from "@/lib/tourenplanung/week";

type Row = Record<string, unknown>;

/** Пачки вставки: у каждой свой набор ключей — PostgREST в разнородной пачке подставил бы NULL. */
export type CourierDemoShape = "tour_help" | "own_depot" | "place" | "free_text" | "frei" | "note";

export interface CourierDemoInput {
  orgId: string;
  createdBy: string | null;
  /** FLEX-курьеры локации (id), в постоянном порядке. */
  couriers: string[];
  /** Рабочие дни по возрастанию, не позже `today` (`demoWorkDays`). */
  days: string[];
  today: string;
  /** Отпуск или больничный в этот день — у курьера и у водителя тура. */
  isAbsent: (employeeId: string, day: string) => boolean;
  /** Курьер в этот день ведёт тур (замена, flex) — назначение дня ему не нужно. */
  drivesTour: (employeeId: string, day: string) => boolean;
  /** Активные туры локации; без Stammfahrer (`driverId: null`) на тур не «помогают». */
  tours: { id: string; number: string; driverId: string | null }[];
  /** Подпись своего депо — как её поставил бы сервер (`location_name` головной). */
  ownLabel: string;
  /** Вторая локация фирмы для «другого депо» из списка; null — её нет. */
  place: { id: string; label: string } | null;
}

/** Будни с первого числа прошлого месяца по сегодня: то, что показывает месячный лист двух месяцев. */
export function demoWorkDays(today: string): string[] {
  const out: string[] = [];
  for (let d = `${shiftMonth(today.slice(0, 7), -1)}-01`; d <= today; d = addDays(d, 1)) {
    if (weekday(d) >= 1 && weekday(d) <= 5) out.push(d);
  }
  return out;
}

type Slot = "own" | "help" | "place" | "koeln" | "duesseldorf" | "frei";
const CYCLES: Slot[][] = [
  ["own", "help", "own", "place", "own", "help", "frei"],
  ["koeln", "koeln", "own", "duesseldorf", "help", "own", "koeln"],
  ["help", "help", "own", "place", "own", "help", "koeln"],
];
const NOTES = ["Abholung 6:30 Uhr", "Paletten für Köln mitnehmen", "Übergabe an Dispo um 15 Uhr"];

export function courierDemoRows(input: CourierDemoInput): Record<CourierDemoShape, Row[]> {
  const { orgId, createdBy, couriers, days, today, isAbsent, drivesTour, tours, ownLabel, place } = input;
  const rows: Record<CourierDemoShape, Row[]> = { tour_help: [], own_depot: [], place: [], free_text: [], frei: [], note: [] };
  const base = (employeeId: string, day: string, note = "") => ({
    organization_id: orgId,
    plan_date: day,
    employee_id: employeeId,
    note,
    created_by: createdBy,
  });
  const free = (id: string, day: string) => !isAbsent(id, day) && !drivesTour(id, day);

  const helpPool = tours.filter((t) => t.driverId);
  /** Тур, на котором в этот день есть водитель (иначе «помогает» некому). */
  const helpTour = (day: string, from: number) => {
    for (let i = 0; i < helpPool.length; i++) {
      const t = helpPool[(from + i) % helpPool.length];
      if (!isAbsent(t.driverId as string, day)) return t;
    }
    return null;
  };

  // «Не заполнено»: у второго курьера три последних прошедших свободных дня остаются пустыми.
  const second = couriers[1];
  const gapDays = new Set(second ? days.filter((d) => d < today && free(second, d)).slice(-3) : []);

  couriers.forEach((id, ci) => {
    const cycle = CYCLES[ci % CYCLES.length];
    let k = 0;
    for (const day of days) {
      if (isAbsent(id, day)) continue;
      if (drivesTour(id, day)) {
        // Ведёт тур — назначение не нужно, но о дне можно оставить заметку.
        if (k % 2 === 0) rows.note.push({ ...base(id, day, "Hat die Tour vertreten, Schlüssel bei der Dispo"), kind: "note", label: "" });
        k++;
        continue;
      }
      if (ci === 1 && gapDays.has(day)) continue;
      const slot = cycle[k % cycle.length];
      const note = k % 5 === 1 ? NOTES[k % NOTES.length] : "";
      k++;
      const tour = slot === "help" ? helpTour(day, k + ci * 3) : null;
      if (tour) {
        rows.tour_help.push({ ...base(id, day, note), kind: "tour_help", tour_id: tour.id, label: tour.number });
      } else if (slot === "frei") {
        rows.frei.push({ ...base(id, day, note), kind: "frei", label: "" });
      } else if (slot === "place" && place) {
        rows.place.push({ ...base(id, day, note), kind: "other_place", place_org_id: place.id, label: place.label });
      } else if (slot === "koeln" || slot === "duesseldorf") {
        rows.free_text.push({ ...base(id, day, note), kind: "other_place", label: slot === "koeln" ? "Depot Köln" : "Depot Düsseldorf" });
      } else {
        // Своё депо — и запасной выход, когда помочь некому или второй локации нет.
        rows.own_depot.push({ ...base(id, day, note), kind: "own_depot", place_org_id: orgId, label: ownLabel });
      }
    }
  });
  return rows;
}
