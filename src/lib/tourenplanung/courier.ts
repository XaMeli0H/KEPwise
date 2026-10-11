// src/lib/tourenplanung/courier.ts — состояние курьера FLEX в день.
//
// Чистая логика без I/O (спек 2026-10-11-flex-courier-day-plan, § 3.1–3.2).
// «Ведёт тур», «отсутствует» и «едет с» берутся с доски как есть; своя только
// запись дня курьера. Приоритет один и тот же в «Дне» и в месячном листе:
// outside → absent → drives → rides_with → запись → unassigned.
import { absenceOn, isGone, notStarted, type Absence, type Board, type BoardEmployee, type BoardLeave, type PersonCell, type TourCell } from "./board";
import { addDays, weekday } from "./week";
import type { CourierDayEntry, VacationWeek } from "@/types/database";

type TourRef = { tour_id: string; tour_number: string };

export type CourierState =
  /** Ещё не вышел / уже ушёл. */
  | { kind: "outside" }
  | { kind: "absent"; absence: Absence }
  | { kind: "drives"; tours: TourRef[] }
  | { kind: "rides_with"; driver_name: string; tours: TourRef[] }
  | { kind: "tour_help"; tour_id: string | null; tour_number: string; no_driver: boolean }
  | { kind: "own_depot" }
  /** `custom` — название вписано руками (у записи нет `place_org_id`), а не выбрано из локаций фирмы. */
  | { kind: "other_place"; label: string; custom: boolean }
  | { kind: "frei" }
  | { kind: "unassigned" };

export interface CourierDay {
  employee_id: string;
  name: string;
  date: string;
  is_flex: boolean;
  state: CourierState;
  /** Живая запись дня, включая «только заметка». */
  entry: CourierDayEntry | null;
  /** Запись места есть, но в отчёт идёт не она: человек ведёт тур, едет с водителем или отсутствует. */
  shadowed: boolean;
  note: string;
}

export interface CourierInput {
  /** buildBoard по тем же датам. */
  board: Board;
  /** Все сотрудники локации, не только водители. */
  employees: BoardEmployee[];
  absences: BoardLeave[];
  /** Только живые. */
  entries: CourierDayEntry[];
  /** Рабочие дни фирмы среди дат. */
  workdays: ReadonlySet<string>;
  orgId: string;
  tz: string | null;
  /**
   * Живые имена локаций фирмы: id → имя. Локация из справочника подписывается им, а
   * не снимком `label` на день записи — переименованная не раздваивается в листе
   * (спек § 5.2). Нет в справочнике (читателю её не видно, удалена) — снимок.
   */
  placeNames?: ReadonlyMap<string, string>;
}

/** Рабочие дни фирмы среди дат: не воскресенье, не суббота при пятидневке, не праздник. */
export function workdaySet(dates: string[], week: VacationWeek, holidays: ReadonlyMap<string, unknown>): Set<string> {
  const out = new Set<string>();
  for (const d of dates) {
    const dow = weekday(d);
    if (dow === 0 || (dow === 6 && week === "mon_fri") || holidays.has(d)) continue;
    out.add(d);
  }
  return out;
}

/**
 * Дни, которых нет в колонках вкладки «Туры»: воскресенье всегда, суббота — при пятидневке
 * (`weekDays`). Праздник колонкой остаётся. В такой день водителя на тур поставить негде,
 * поэтому «Помогает на туре» в форме курьера закрыт.
 */
export function offTourDays(dates: string[], week: VacationWeek): string[] {
  return dates.filter((d) => {
    const dow = weekday(d);
    return dow === 0 || (dow === 6 && week === "mon_fri");
  });
}

/**
 * Кто на клетке тура реально едет. Правило доски (не отсутствует, не ушёл, не
 * вытеснен заменой) плюс рабочий день для Stammfahrer: закрепление тура дат не
 * имеет, и в воскресенье «ведёт» даёт только явная запись плана.
 */
function driving(cell: TourCell, workdays: ReadonlySet<string>) {
  return cell.people.filter((p) => !p.absent && !p.gone && !p.displaced && (p.kind !== "stamm" || workdays.has(cell.date)));
}

/** Кто ведёт тур в день, тем же правилом, что «drives»: tour_id → дата → имена. Форма по нему закрывает «помогает». */
export function tourDriversByDate(board: Board, workdays: ReadonlySet<string>): Record<string, Record<string, string[]>> {
  const out: Record<string, Record<string, string[]>> = {};
  for (const row of board.tours) {
    const byDate: Record<string, string[]> = {};
    for (const cell of row.cells) byDate[cell.date] = driving(cell, workdays).map((p) => p.name);
    out[row.tour.id] = byDate;
  }
  return out;
}

export function courierDays(input: CourierInput): CourierDay[] {
  const { board, employees, absences, workdays, orgId, tz } = input;
  const live = input.entries.filter((e) => !e.removed_at);

  // Туры, которые человек ведёт: employee|date → туры в порядке доски (по номеру); номера туров и дни туров без водителя — для «помогает».
  const drives = new Map<string, TourRef[]>();
  const tourNumber = new Map<string, string>();
  const driverlessDay = new Set<string>(); // tour|date, где никто не ведёт
  for (const row of board.tours) {
    tourNumber.set(row.tour.id, row.tour.tour_number);
    for (const cell of row.cells) {
      const who = driving(cell, workdays);
      if (!who.length) driverlessDay.add(`${row.tour.id}|${cell.date}`);
      for (const p of who) {
        const key = `${p.employee_id}|${cell.date}`;
        const list = drives.get(key) ?? [];
        // Один человек дважды в клетке (Stammfahrer и своя же запись) — тур один раз.
        if (!list.some((t) => t.tour_id === row.tour.id)) list.push({ tour_id: row.tour.id, tour_number: row.tour.tour_number });
        drives.set(key, list);
      }
    }
  }

  // Пара стажёра: клетка человека на доске. В `board.people` только водители — стажёр с флагом водителя.
  const personCell = new Map<string, PersonCell>();
  for (const row of board.people) for (const c of row.cells) personCell.set(`${row.employee.id}|${c.date}`, c);

  const entryOf = new Map<string, CourierDayEntry>();
  for (const e of live) entryOf.set(`${e.employee_id}|${e.plan_date}`, e);
  const withEntry = new Set(live.filter((e) => board.days.includes(e.plan_date)).map((e) => e.employee_id));

  const out: CourierDay[] = [];
  for (const emp of employees) {
    // Курьер: FLEX или есть живая запись дня на любую из дат.
    if (!emp.is_flex && !withEntry.has(emp.id)) continue;
    for (const date of board.days) {
      const entry = entryOf.get(`${emp.id}|${date}`) ?? null;
      const day = (state: CourierState, shadowed = false): CourierDay => ({
        employee_id: emp.id,
        name: emp.full_name,
        date,
        is_flex: emp.is_flex,
        state,
        entry,
        shadowed,
        note: entry?.note ?? "",
      });
      // Запись места (не «только заметка»), которая может оказаться затенённой.
      const placed = entry && entry.kind !== "note" ? entry : null;

      if (isGone(emp, date, tz) || notStarted(emp, date)) {
        out.push(day({ kind: "outside" }));
        continue;
      }
      const absence = absenceOn(absences, emp.id, date);
      if (absence) {
        out.push(day({ kind: "absent", absence }, Boolean(placed)));
        continue;
      }
      const ledTours = drives.get(`${emp.id}|${date}`);
      if (ledTours?.length) {
        out.push(day({ kind: "drives", tours: ledTours }, Boolean(placed)));
        continue;
      }
      const pair = personCell.get(`${emp.id}|${date}`);
      if (pair?.kind === "intern_ok" && pair.with) {
        // Нет туров по правилу «ведёт» (Stammfahrer в нерабочий день) — берём те, что доска
        // показывает у водителя: пару в нерабочий день ставят сознательно, номер тура нужен.
        let tours = drives.get(`${pair.with.employee_id}|${date}`) ?? [];
        if (!tours.length) {
          const boardTours = personCell.get(`${pair.with.employee_id}|${date}`)?.tours ?? [];
          tours = boardTours.map((t) => ({ tour_id: t.tour_id, tour_number: t.tour_number }));
        }
        out.push(day({ kind: "rides_with", driver_name: pair.with.name, tours }, Boolean(placed)));
        continue;
      }
      if (placed) {
        out.push(day(placedState(placed, orgId, tourNumber, driverlessDay, input.placeNames)));
        continue;
      }
      out.push(day({ kind: "unassigned" }));
    }
  }
  return out;
}

function placedState(
  e: CourierDayEntry,
  orgId: string,
  tourNumber: ReadonlyMap<string, string>,
  driverlessDay: ReadonlySet<string>,
  placeNames: ReadonlyMap<string, string> | undefined,
): CourierState {
  // Живое имя локации, если она читается; иначе снимок записи.
  const placeLabel = (e.place_org_id ? placeNames?.get(e.place_org_id) : undefined) ?? e.label;
  switch (e.kind) {
    case "tour_help": {
      // Живой номер с доски, если тур там есть (перенумерованный не раздваивается), иначе снимок.
      const onBoard = e.tour_id ? tourNumber.get(e.tour_id) : undefined;
      return {
        kind: "tour_help",
        tour_id: e.tour_id,
        tour_number: onBoard ?? e.label,
        // Тура нет на доске — судить о водителе нечем, предупреждение не показываем.
        no_driver: Boolean(e.tour_id && onBoard !== undefined && driverlessDay.has(`${e.tour_id}|${e.plan_date}`)),
      };
    }
    // Человека перевели в другую локацию: его «своё депо» там — уже чужое место.
    // Подпись «своего депо» всегда ставит сервер — вписанной руками она не бывает.
    case "own_depot":
      return e.place_org_id === orgId ? { kind: "own_depot" } : { kind: "other_place", label: placeLabel, custom: false };
    // Без ссылки на локацию подпись — свободный текст диспетчера: тот же канал, что заметка.
    case "other_place":
      return { kind: "other_place", label: placeLabel, custom: e.place_org_id === null };
    case "frei":
      return { kind: "frei" };
    default:
      return { kind: "unassigned" };
  }
}

// Локаль задана явно: список сортируется и на сервере, и в браузере, и по локали
// машины «Özdemir» и «Ozturk» встали бы в разном порядке (расхождение при гидрации).
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "de");

/** Список «Дня», в котором стоит день курьера. */
export type CourierBucket = "unassigned" | "assigned" | "absent" | "exFlex";
/** Что с днём курьера можно сделать: открыть форму, только снять запись или ничего. */
export type CourierRowAction = "form" | "remove" | "none";
/** Достаточно состояния, отметки FLEX и того, есть ли запись: годится и полный день, и урезанный для экрана. */
type BucketInput = Pick<CourierDay, "is_flex" | "state"> & { entry: object | null };

/**
 * В каком списке «Дня» стоит день курьера; null — ни в каком (не-FLEX без записи,
 * ушедший или ещё не вышедший без записи). Одно правило на «День» (`dayList`) и на
 * клетку месячного листа (`courierRowAction`):
 *   • `exFlex` — в плане дня человек уже не участвует, а живая запись осталась: не FLEX
 *     (кроме отсутствующих — те стоят в `absent`, запись видна в раскрытой строке и
 *     снимается там) и `outside` — ушёл или ещё не вышел. С записью он стоит здесь,
 *     иначе её нечем снять: форма у такого дня не открывается, а строка осталась бы в базе.
 */
export function courierBucket(d: BucketInput): CourierBucket | null {
  if (d.state.kind === "outside") return d.entry ? "exFlex" : null;
  if (!d.is_flex && !d.entry) return null;
  if (d.state.kind === "absent") return "absent";
  if (!d.is_flex) return "exFlex";
  return d.state.kind === "unassigned" ? "unassigned" : "assigned";
}

/**
 * «Не распределены» и «Распределены» открывают форму (у дня тура в ней только
 * заметка — это решает сама форма). «Отсутствуют» и «Больше не FLEX» формы не
 * имеют: есть запись — её можно снять, нет — делать с днём нечего.
 */
export function courierRowAction(d: BucketInput): CourierRowAction {
  const bucket = courierBucket(d);
  if (bucket === "unassigned" || bucket === "assigned") return "form";
  return bucket !== null && d.entry ? "remove" : "none";
}

/** «День»: курьеры на дату в четырёх списках (`courierBucket`), каждый — по имени. */
export function dayList<T extends BucketInput & { date: string; name: string }>(days: T[], date: string): Record<CourierBucket, T[]> {
  const out: Record<CourierBucket, T[]> = { unassigned: [], assigned: [], absent: [], exFlex: [] };
  for (const d of days) {
    if (d.date !== date) continue;
    const bucket = courierBucket(d);
    if (bucket) out[bucket].push(d);
  }
  for (const list of Object.values(out)) list.sort(byName);
  return out;
}

/** Подряд идущие календарные дни: «12, 13, 15» → [[12, 13], [15]]. */
export function consecutiveRuns(dates: string[]): string[][] {
  const runs: string[][] = [];
  for (const d of [...new Set(dates)].sort()) {
    const last = runs[runs.length - 1];
    if (last && addDays(last[last.length - 1], 1) === d) last.push(d);
    else runs.push([d]);
  }
  return runs;
}
