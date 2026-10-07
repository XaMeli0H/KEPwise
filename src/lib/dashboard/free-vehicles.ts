// «Свободные машины по дням» на дашборде «Автопарк» (владелец 05.10 — вместо
// пробега за 12 месяцев): сколько машин на ходу стоит без водителя в каждый из
// 14 дней вперёд — пара к «Отсутствуют по дням» у сотрудников.
// Чистая функция: «сегодня» приходит снаружи (пояс фирмы), часов и базы здесь нет.
import type { AwayPeriod } from "@/lib/fleet/driver-away";
import type { VehicleStageFilter } from "@/lib/fleet/stage";
import type { HolidayKey } from "@/lib/scheduling/holidays";
import type { VacationWeek } from "@/lib/scheduling/vacation";
import { addDays } from "@/lib/tourenplanung/week";
import { offDayOf } from "./absences";

export type FreeVehicleInput = {
  id: string;
  /** Ответственный водитель сейчас; null — машина без водителя. */
  driverId: string | null;
  /** Стадия сегодня (как у плиток парка). */
  stage: VehicleStageFilter;
  /** Депо машины — нужно только «Все локации» (`holidaysByOrg`): праздник по земле депо. */
  orgId?: string;
};

export type FreeVehicleDay = {
  date: string;
  /** Водитель в отпуске (оплачиваемом или за свой счёт). */
  vacation: number;
  /** Водитель отсутствует — больничный или «другое»; причину не называем (ст. 9 DSGVO). */
  absent: number;
  /** Водителя нет. */
  none: number;
  offDay: boolean;
  holiday?: HolidayKey;
  /**
   * «Все локации»: праздник не во всех депо машин графика — в каких он. Тогда день
   * не выходной (в остальных депо работают), а подпись называет депо. Нет поля —
   * праздник общий (или его нет).
   */
  holidayOrgs?: string[];
};

const NO_HOLIDAYS: ReadonlyMap<string, HolidayKey> = new Map();

/** Не на ходу независимо от водителя — на графике не считаются. */
const NOT_USABLE: ReadonlySet<VehicleStageFilter> = new Set(["in_repair", "broken"]);

/**
 * Сколько машин на ходу стоит без водителя в каждый из `days` дней с `today`
 * включительно, стопкой: водитель в отпуске / водитель отсутствует / без водителя.
 *
 * - Машины «На ремонте» и «Не на ходу» (по стадии сегодня) не считаются вовсе:
 *   они стоят, есть водитель или нет. Машина «Сервис» на ходу — считается.
 * - Закрепление берётся сегодняшнее и тянется на всё окно: будущих передач программа
 *   не знает.
 * - Одна машина в день — один раз. Отсутствие сильнее отпуска (как у подписи машины,
 *   `driversAwayOn`): периоды пересеклись — машина в слое «отсутствует». «Без водителя»
 *   с ними не пересекается: у такой машины некому отсутствовать.
 * - Открытое отсутствие (ends_on null — больничный без даты выхода) тянется до конца окна.
 * - Две машины за одним водителем — две свободные машины.
 * - Выходные и праздники остаются столбиками с пометкой offDay (как у отсутствий).
 * - «Все локации» (`holidaysByOrg`): праздник — по земле депо машины. Депо — те, где
 *   есть машины графика (нет машин — все депо карты). Праздник во всех них — обычный
 *   нерабочий день; в части — день рабочий, но с праздником и перечнем депо
 *   (`holidayOrgs`). Числа праздник не меняет — как и в одной локации.
 */
export function dailyFreeVehicles(
  vehicles: FreeVehicleInput[],
  absences: AwayPeriod[],
  today: string,
  opts: {
    days?: number;
    week: VacationWeek;
    holidays: ReadonlyMap<string, HolidayKey>;
    /** «Все локации»: праздники каждого депо; задано — `holidays` не читается. */
    holidaysByOrg?: ReadonlyMap<string, ReadonlyMap<string, HolidayKey>>;
  },
): FreeVehicleDay[] {
  const n = opts.days ?? 14;
  const dates = Array.from({ length: n }, (_, i) => addDays(today, i));
  const last = dates[n - 1];

  // Для каждого водителя — вид отсутствия по дням окна (absent сильнее vacation).
  const byDriver = new Map<string, ("vacation" | "absent" | undefined)[]>();
  for (const a of absences) {
    const end = a.ends_on ?? last;
    if (a.starts_on > last || end < today) continue;
    let slots = byDriver.get(a.employeeId);
    if (!slots) byDriver.set(a.employeeId, (slots = new Array(n).fill(undefined)));
    dates.forEach((d, i) => {
      if (d < a.starts_on || d > end) return;
      if (slots[i] !== "absent") slots[i] = a.kind;
    });
  }

  const byOrg = opts.holidaysByOrg;
  const vehicleOrgs = byOrg ? [...new Set(vehicles.flatMap((v) => (v.orgId ? [v.orgId] : [])))] : [];
  const orgs = byOrg ? (vehicleOrgs.length ? vehicleOrgs : [...byOrg.keys()]) : [];
  const dayOff = (date: string): Pick<FreeVehicleDay, "offDay" | "holiday" | "holidayOrgs"> => {
    if (!byOrg) return offDayOf(date, opts.week, opts.holidays);
    const hit = orgs.filter((o) => byOrg.get(o)?.has(date));
    const key = hit.length ? byOrg.get(hit[0])!.get(date)! : undefined;
    // Во всех депо (или ни в одном) — как в одной локации.
    if (hit.length === orgs.length || !key) return offDayOf(date, opts.week, key ? new Map([[date, key]]) : NO_HOLIDAYS);
    return { ...offDayOf(date, opts.week, NO_HOLIDAYS), holiday: key, holidayOrgs: hit };
  };

  const usable = vehicles.filter((v) => !NOT_USABLE.has(v.stage));
  return dates.map((date, i): FreeVehicleDay => {
    const count = { vacation: 0, absent: 0, none: 0 };
    for (const v of usable) {
      if (!v.driverId) {
        count.none += 1;
        continue;
      }
      const kind = byDriver.get(v.driverId)?.[i];
      if (kind) count[kind] += 1;
    }
    return { date, ...count, ...dayOff(date) };
  });
}
