// src/lib/fuel/query.ts
// Server-side reads + aggregation for the fuel module. Imported by server
// components. RLS scopes rows to the caller's organization.
//
// ПРОБЕГ ЗДЕСЬ — ТОЛЬКО ИЗ ЖУРНАЛА `vehicle_odometer_entries` (решение 32 спека аудита).
// Раньше месяц считал километры по числу, вписанному в саму месячную строку
// (`fuel_entries.odometer`), а аудит — по интервалам журнала. Это давало одной машине за
// один месяц два разных расхода, и спорить было не с чем: оба числа «настоящие». Теперь
// месяц берёт последнюю ЖИВУЮ точку журнала за месяц и такую же точку предыдущего месяца
// как базу; `fuel_entries.liters` остаётся тем, что ввёл человек. Точки нет — экран
// честно говорит, что пробега за месяц нет, и НЕ подставляет ни `vehicles.current_odometer`,
// ни введённое в строку число: подставленное число из другого хранилища — это ровно та
// ошибка, из-за которой два экрана расходились.
import { createClient } from "@/lib/supabase/server";
import type { ReportDb } from "@/lib/reports/export-db-server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import { parseAuditSettings } from "@/lib/fuel-audit/audit-settings";
import { shiftMonth } from "@/lib/fuel-audit/odometer-journal";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { DEFAULT_TIMEZONE, dateIn } from "@/lib/i18n/datetime";
import { isElectric } from "./units";
import type { FuelProduct, VehicleFuelType } from "@/types/database";
import {
  isUsableReading,
  kmDriven,
  litersPer100,
  consumptionTrend,
  theoreticalLiters,
  isOverConsumption,
  type MileageGap,
  type TrendDirection,
} from "./calc";

export type { MileageGap } from "./calc";

/** Последняя живая точка журнала за месяц — то, что месяц называет «пробег на конец». */
export type MonthEndPoint = { odometer: number; recordedAt: string };

export type FuelMonthRow = {
  id: string;
  periodMonth: string; // YYYY-MM-01
  /**
   * Пробег на конец месяца ПО ЖУРНАЛУ; null — за месяц нет живой точки (см. mileageGap).
   * Это не то число, что вписано в месячную строку, — см. `enteredOdometer`.
   */
  odometer: number | null;
  /**
   * Пробег, вписанный в САМУ месячную строку. Расчёт его не судит и не показывает:
   * он нужен форме правки, чтобы она не переписывала введённое человеком число
   * значением из журнала (перенос числа между хранилищами — та же болезнь).
   */
  enteredOdometer: number | null;
  liters: number;
  comment: string;
  km: number | null;
  lPer100: number | null;
  trend: { deltaPct: number; direction: TrendDirection } | null;
  anomaly: boolean;
  isBaseline: boolean; // сравнивать не с чем — нет точки за предыдущий месяц
  /** Почему километров нет; null — посчитаны по журналу. */
  mileageGap: MileageGap | null;
  // Author of THIS entry. Each row maps 1:1 to a single fuel_entries row (entries are
  // not aggregated by month here), so the author is unambiguous. Resolved to a name
  // by the consumer (getVehicleFuelHistory) — empty string when unknown.
  recordedBy: string | null;
  authorName: string;
};

export type VehicleFuel = {
  vehicleId: string;
  fleetNumber: string;
  plateNumber: string;
  make: string;
  model: string;
  fuelType: VehicleFuelType;
  consumption: number | null;
  latest: FuelMonthRow | null;
};

type VehicleRow = {
  id: string;
  fleet_number: string;
  plate_number: string;
  make: string;
  model: string;
  fuel_type: VehicleFuelType;
  current_odometer: number;
  avg_fuel_consumption: number | null;
  avg_kwh_consumption: number | null;
};

type EntryRow = {
  id: string;
  vehicle_id: string;
  period_month: string;
  odometer: number | null;
  liters: number;
  comment: string;
  recorded_by: string | null;
};

/** Строка журнала пробега в том виде, в каком её читают экраны этого модуля. */
export type OdometerPointRow = {
  vehicle_id: string;
  odometer: number | string;
  recorded_at: string;
};

/** Машина в той части, которая нужна для выбора нормы. */
export type NormVehicle = {
  avg_fuel_consumption: number | null;
  avg_kwh_consumption?: number | null;
  fuel_type?: VehicleFuelType | null;
};

/**
 * Норма расхода машины — по её продукту (157, решение 28). У электро норма живёт в
 * `avg_kwh_consumption`, и сравнивать кВт·ч с литровой нормой нельзя: до 20.09 месячный
 * экран брал `avg_fuel_consumption` у всех подряд, и у шести электромашин пилота
 * перерасход не считался вовсе — при том, что аудит по тем же данным его находил
 * (`normOf` в fuel-audit/rules.ts). Один вопрос, два ответа — ровно то, что запрещает
 * решение 32.
 *
 * AdBlue сюда не попадает намеренно: `fuel_type` машины бывает только
 * diesel/petrol/electric, а месячная строка — одна на машину, и складывать в неё два
 * продукта нельзя (решение 1). Расход AdBlue считает аудит.
 */
export function monthNorm(v: NormVehicle): number | null {
  return isElectric(v.fuel_type) ? (v.avg_kwh_consumption ?? null) : v.avg_fuel_consumption;
}

/**
 * Последняя живая точка журнала за каждый месяц: vehicleId → «ГГГГ-ММ» → точка.
 * Чистая функция — вход уже без аннулированных (их отсекает запрос).
 *
 * Месяц считаем в поясе фирмы, а не по UTC: точка, снятая 1 сентября в 00:30 по
 * Берлину, в UTC ещё 31 августа, и «последняя точка августа» уехала бы на неё —
 * километры августа выросли бы на ночной пробег, а сентябрьские на столько же упали.
 */
export function monthEndPoints(
  points: OdometerPointRow[],
  tz: string,
): Map<string, Map<string, MonthEndPoint>> {
  const byVehicle = new Map<string, Map<string, MonthEndPoint>>();
  for (const p of points) {
    // Ноль — пустое поле, доехавшее до журнала (передача авто с незаполненным
    // одометром, до 169), а не показание. Считать его «последней точкой месяца»
    // значит объявить 0 км пробегом на конец месяца: ровно так на проде 21.09
    // месяц показывал «0 км · передача» у машин с 143 644 км на карточке. Такая
    // точка для расчёта ОТСУТСТВУЕТ — месяц скажет «показания нет», а не соврёт.
    if (!isUsableReading(Number(p.odometer))) continue;
    const month = dateIn(p.recorded_at, tz).slice(0, 7);
    const perMonth = byVehicle.get(p.vehicle_id) ?? new Map<string, MonthEndPoint>();
    const kept = perMonth.get(month);
    // Порядок выборки не закрепляем за собой: сравниваем моменты явно. База отдаёт
    // «…+00:00», а наши ISO — «…Z»; строковое сравнение этих записей одного мгновения
    // врёт, поэтому только Date.parse.
    if (!kept || Date.parse(p.recorded_at) >= Date.parse(kept.recordedAt)) {
      perMonth.set(month, { odometer: Number(p.odometer), recordedAt: p.recorded_at });
    }
    byVehicle.set(p.vehicle_id, perMonth);
  }
  return byVehicle;
}

/**
 * Самый ранний месяц журнала, который нужен этим строкам: месяц ПЕРЕД первым считаемым
 * (он даёт базу). Пусто — точки не нужны вовсе, и запрос не идёт.
 */
export function pointsSinceMonth(months: string[]): string | null {
  if (months.length === 0) return null;
  return shiftMonth(months.reduce((min, m) => (m < min ? m : min)), -1);
}

/**
 * Месяцы, за которые строкам нужны точки. `lastPerVehicle` — сколько последних месяцев
 * машины считать: список машин показывает только последний месяц (плюс предыдущий на
 * тренд), и тянуть ради него журнал за все годы незачем.
 */
export function monthsNeeded(entries: EntryRow[], lastPerVehicle: number | null): string[] {
  const months = entries.map((e) => e.period_month.slice(0, 7));
  if (lastPerVehicle == null) return months;
  const byVehicle = new Map<string, string[]>();
  for (const e of entries) {
    const list = byVehicle.get(e.vehicle_id) ?? [];
    const month = e.period_month.slice(0, 7);
    if (!list.includes(month)) list.push(month);
    byVehicle.set(e.vehicle_id, list);
  }
  const out: string[] = [];
  for (const list of byVehicle.values()) out.push(...list.slice(-lastPerVehicle));
  return out;
}

// Compute per-month rows for one vehicle from entries sorted ascending by month.
//
// `monthEnd` — точки журнала этой машины по месяцам (`monthEndPoints`). Километры месяца
// это разница между его последней точкой и последней точкой предыдущего месяца; нет
// любой из двух — километров нет, и строка говорит почему (`mileageGap`). Базу берём
// именно у предыдущего месяца, а не «последнюю точку до начала месяца»: точка трёхмесячной
// давности дала бы километры за три месяца рядом с литрами за один, и расход вышел бы
// втрое ниже настоящего.
//
// `thresholdPct` — допуск к норме машины, один на модуль (решение 32): его читает
// `loadOrg` из настроек аудита и передаёт сюда. Умолчание оставлено для вызова из
// ассистента, у которого настроек под рукой нет; оно совпадает с умолчанием аудита,
// поэтому «свои 10 %» на этом экране больше не живут.
export function computeRows(
  vehicle: NormVehicle,
  entries: EntryRow[],
  monthEnd: Map<string, MonthEndPoint>,
  thresholdPct?: number,
): FuelMonthRow[] {
  const rows: FuelMonthRow[] = [];
  const norm = monthNorm(vehicle);
  let prevL: number | null = null;

  for (const e of entries) {
    const month = e.period_month.slice(0, 7);
    const point = monthEnd.get(month) ?? null;
    const base = monthEnd.get(shiftMonth(month, -1)) ?? null;
    const km = point && base ? kmDriven(point.odometer, base.odometer) : null;
    const mileageGap: MileageGap | null = !point
      ? "no_point"
      : !base
        ? "no_base"
        : km == null
          ? "not_growing"
          : null;
    const liters = Number(e.liters);
    const lPer100 = litersPer100(liters, km);
    const trend = consumptionTrend(lPer100, prevL);
    const theo = theoreticalLiters(km, norm);
    rows.push({
      id: e.id,
      periodMonth: e.period_month,
      odometer: point?.odometer ?? null,
      enteredOdometer: e.odometer,
      liters,
      comment: e.comment,
      km,
      lPer100,
      trend,
      anomaly: isOverConsumption(liters, theo, thresholdPct),
      isBaseline: mileageGap === "no_base",
      mileageGap,
      recordedBy: e.recorded_by,
      authorName: "", // filled in by getVehicleFuelHistory after name resolution
    });
    prevL = lPer100 ?? prevL;
  }
  return rows;
}

/**
 * Точки журнала организаций с момента `sinceAt`. Аннулированные не читаем вовсе
 * (решение 31): аннулированная точка невидима для любого расчёта и любого отчёта.
 * Растущая таблица — только страницами с `.order()` и `.range()`.
 */
async function readOrgPoints(
  supabase: ReportDb,
  orgId: string,
  sinceAt: string,
): Promise<OdometerPointRow[]> {
  const { data, error } = await readAll<OdometerPointRow>((from, to) =>
    supabase
      .from("vehicle_odometer_entries")
      .select("vehicle_id, odometer, recorded_at")
      .eq("organization_id", orgId)
      .is("voided_at", null)
      .gte("recorded_at", sinceAt)
      .order("vehicle_id")
      .order("recorded_at")
      .order("id")
      .range(from, to),
  );
  // Неполный журнал занизил бы километры и раздул расход. Молчать нельзя: строка в лог,
  // а экран покажет «нет показания за месяц» — то есть не соврёт числом.
  if (error) console.error("[fuel] odometer points read:", error.message);
  return data;
}

/** Те же точки, но по одной машине — для её экрана: парк целиком ему не нужен. */
async function readVehiclePoints(
  supabase: ReportDb,
  orgId: string,
  vehicleId: string,
  sinceAt: string,
): Promise<OdometerPointRow[]> {
  const { data, error } = await readAll<OdometerPointRow>((from, to) =>
    supabase
      .from("vehicle_odometer_entries")
      .select("vehicle_id, odometer, recorded_at")
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .is("voided_at", null)
      .gte("recorded_at", sinceAt)
      .order("recorded_at")
      .order("id")
      .range(from, to),
  );
  if (error) console.error("[fuel] vehicle odometer points read:", error.message);
  return data;
}

type LoadOpts = {
  sinceIso?: string;
  db?: ReportDb;
  vehicleId?: string;
  /** Сколько последних месяцев машины реально считаются (список — последний и предыдущий). */
  lastMonthsPerVehicle?: number;
};

async function loadOrg(orgId: string, opts: LoadOpts = {}) {
  const supabase = opts.db ?? (await createClient());
  const [{ data: vehicles }, { data: entries }, settingsRow, orgRow] = await Promise.all([
    supabase
      .from("vehicles")
      .select(
        "id, fleet_number, plate_number, make, model, fuel_type, current_odometer, avg_fuel_consumption, avg_kwh_consumption",
      )
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .order("fleet_number"),
    // Окно (см. src/lib/fuel/window.ts): только движку напоминаний, который
    // считается на каждой загрузке страницы. Без границы запрос рос с историей
    // (облако 12.09: 35 мс и первое место среди запросов приложения).
    // `sinceIso ?? "0001-01-01"` — одна цепочка до `.range`, чтобы сторож
    // unbounded-select видел границу.
    readAll((from, to) =>
      supabase
        .from("fuel_entries")
        .select("id, vehicle_id, period_month, odometer, liters, comment, recorded_by")
        .eq("organization_id", orgId)
        .gte("period_month", opts.sinceIso ?? "0001-01-01")
        .order("period_month", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    // Порог перерасхода — тот же, которым считает аудит (решение 32). Строки настроек
    // может не быть вовсе: она появляется при первом сохранении (решение 20), и тогда
    // действуют умолчания кода. Запрос идёт третьим в ТОЙ ЖЕ волне, а не ступенью
    // следом: страницу топлива и колокольчик напоминаний ждёт человек, и лишний
    // последовательный round-trip платит каждый из них.
    supabase.from("fuel_audit_settings").select("*").eq("organization_id", orgId).maybeSingle(),
    // Пояс фирмы — им режутся месяцы журнала. В той же волне по той же причине.
    supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle(),
  ]);
  // Отказ чтения настроек не должен ронять экран: без них считаем по умолчаниям кода,
  // но пишем в лог — молчаливый порог «не тот» дороже, чем строка в журнале.
  if (settingsRow.error) console.error("[fuel] audit settings read:", settingsRow.error.message);
  if (orgRow.error) console.error("[fuel] organization timezone read:", orgRow.error.message);

  const tz = orgRow.data?.timezone || DEFAULT_TIMEZONE;
  const rows = (entries ?? []) as EntryRow[];
  const scoped = opts.vehicleId ? rows.filter((e) => e.vehicle_id === opts.vehicleId) : rows;

  // Вторая волна, а не третий запрос первой: окно журнала считается по уже прочитанным
  // месяцам. Тянуть точки «на всякий случай за всю историю» дороже одного round-trip —
  // телематика пишет их десятками в месяц на машину.
  const since = pointsSinceMonth(monthsNeeded(scoped, opts.lastMonthsPerVehicle ?? null));
  const points = !since
    ? []
    : opts.vehicleId
      ? await readVehiclePoints(supabase, orgId, opts.vehicleId, localToUtcIso(`${since}-01T00:00`, tz))
      : await readOrgPoints(supabase, orgId, localToUtcIso(`${since}-01T00:00`, tz));

  return {
    thresholdPct: parseAuditSettings(settingsRow.data).normTolerancePercent,
    tz,
    // Номера теперь числовые (миграция 063) — сортируем численно, не по алфавиту.
    vehicles: ((vehicles ?? []) as VehicleRow[]).sort((a, b) =>
      compareFleetNumbers(a.fleet_number, b.fleet_number),
    ),
    entries: scoped,
    monthEnd: monthEndPoints(points, tz),
  };
}

function groupByVehicle(entries: EntryRow[]): Map<string, EntryRow[]> {
  const map = new Map<string, EntryRow[]>();
  for (const e of entries) {
    const list = map.get(e.vehicle_id) ?? [];
    list.push(e);
    map.set(e.vehicle_id, list);
  }
  return map;
}

/** Машина без точек журнала: километров у её месяцев не будет, и это честный ответ. */
export const EMPTY_MONTH_END: Map<string, MonthEndPoint> = new Map();
const NO_POINTS = EMPTY_MONTH_END;

/** One row per active vehicle with its latest month's metrics — for the list page. */
/**
 * Одна строка на активную машину с метриками последнего месяца.
 * `sinceIso` — окно истории (движок напоминаний); без него — вся история
 * (страница топлива, карты, ассистент), чтобы «есть ли данные по машине»
 * везде отвечалось одинаково. Первый месяц окна — baseline без метрик, как и
 * первый месяц истории.
 */
export async function getFuelOverview(orgId: string, opts?: { sinceIso?: string }): Promise<VehicleFuel[]> {
  // Журнал читаем только под два последних месяца каждой машины: список показывает
  // последний месяц, а предыдущий нужен его тренду.
  const { vehicles, entries, monthEnd, thresholdPct } = await loadOrg(orgId, {
    sinceIso: opts?.sinceIso,
    lastMonthsPerVehicle: 2,
  });
  const byVehicle = groupByVehicle(entries);
  return vehicles.map((v) => {
    const rows = computeRows(v, byVehicle.get(v.id) ?? [], monthEnd.get(v.id) ?? NO_POINTS, thresholdPct);
    return {
      vehicleId: v.id,
      fleetNumber: v.fleet_number,
      plateNumber: v.plate_number,
      make: v.make,
      model: v.model,
      fuelType: v.fuel_type ?? "diesel",
      consumption: monthNorm(v),
      latest: rows.length ? rows[rows.length - 1] : null,
    };
  });
}

/**
 * Помесячные показатели по каждой машине: vehicleId → «YYYY-MM» → строка месяца.
 * Нужно там, где месяц выбирает пользователь (например, реестр топливных карт),
 * а не только последний с данными. Плюс список месяцев, где вообще есть записи.
 */
export async function getFuelMonthsByVehicle(
  orgId: string,
): Promise<{ byVehicle: Map<string, Map<string, FuelMonthRow>>; months: string[] }> {
  const { vehicles, entries, monthEnd, thresholdPct } = await loadOrg(orgId);
  const grouped = groupByVehicle(entries);
  const byVehicle = new Map<string, Map<string, FuelMonthRow>>();
  const months = new Set<string>();
  for (const v of vehicles) {
    const perMonth = new Map<string, FuelMonthRow>();
    for (const r of computeRows(v, grouped.get(v.id) ?? [], monthEnd.get(v.id) ?? NO_POINTS, thresholdPct)) {
      const ym = r.periodMonth.slice(0, 7);
      perMonth.set(ym, r);
      months.add(ym);
    }
    byVehicle.set(v.id, perMonth);
  }
  return { byVehicle, months: [...months].sort().reverse() };
}

/** Flat per-month rows across all vehicles — for the CSV export. */
export async function getFuelReport(orgId: string, db?: ReportDb) {
  const { vehicles, entries, monthEnd, thresholdPct } = await loadOrg(orgId, { db });
  const byVehicle = groupByVehicle(entries);
  const out: (FuelMonthRow & {
    fleetNumber: string;
    plateNumber: string;
    fuelType: VehicleFuelType;
  })[] = [];
  for (const v of vehicles) {
    for (const r of computeRows(v, byVehicle.get(v.id) ?? [], monthEnd.get(v.id) ?? NO_POINTS, thresholdPct)) {
      out.push({
        ...r,
        fleetNumber: v.fleet_number,
        plateNumber: v.plate_number,
        fuelType: v.fuel_type ?? "diesel",
      });
    }
  }
  return out;
}

/**
 * Сумма заправок машины по месяцам, «ГГГГ-ММ» → количество (решение 29).
 *
 * Ничего не хранится и ничего не переписывается: ручная строка остаётся ручной, а
 * рядом с ней экран показывает то же число по выпискам провайдера — расхождение
 * решает человек. Проект не хранит вычислимое, как остаток склада (сумма движений).
 *
 * Три правила суммы, каждое из которых уже стоило ошибки в этом модуле:
 *  • продукт — СВОЙ у каждой машины (решение 1): литры разных продуктов не
 *    складываются, и у электро это кВт·ч. Берём продукт по `fuel_type` машины,
 *    иначе AdBlue из той же карты попал бы в расход дизеля;
 *  • аннулированные строки вне любой суммы (решение 15) — `voided_at is null`;
 *  • месяц берём из `occurred_local` (решение 21) — локальной даты из файла, а не
 *    из `occurred_at`: по UTC заправка 1-го числа в 00:30 по Берлину уехала бы в
 *    предыдущий месяц, то есть к другой ручной строке.
 */
async function statementLitersByMonth(
  supabase: ReportDb,
  orgId: string,
  vehicleId: string,
  product: FuelProduct,
): Promise<Map<string, number>> {
  const { data, error } = await readAll<{ occurred_local: string; liters: number }>((from, to) =>
    supabase
      .from("fuel_transactions")
      .select("occurred_local, liters")
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .eq("product", product)
      .is("voided_at", null)
      .order("occurred_local", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  // Отказ чтения — пустая карта и строка в лог: экран покажет только ручные числа,
  // а не соврёт нулём «по выпискам не заправлялись».
  if (error) console.error("[fuel] statement sums read:", error.message);
  const byMonth = new Map<string, number>();
  for (const row of data) {
    const ym = row.occurred_local.slice(0, 7);
    byMonth.set(ym, (byMonth.get(ym) ?? 0) + Number(row.liters));
  }
  return byMonth;
}

/**
 * Последнее живое показание машины по журналу — подсказка «прошлый пробег» в форме.
 *
 * Раньше здесь стоял `vehicles.current_odometer`, когда месячных строк ещё не было:
 * число из другого хранилища под подписью «прошлый пробег». Теперь подсказка либо из
 * журнала, либо её нет вовсе — пустая подсказка честнее чужого числа.
 */
async function lastLivePoint(
  supabase: ReportDb,
  orgId: string,
  vehicleId: string,
): Promise<number | null> {
  const { data, error } = await supabase
    .from("vehicle_odometer_entries")
    .select("odometer")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .is("voided_at", null)
    // Ноль — пустое поле, доехавшее до журнала (передача авто до 169), а не показание:
    // под подписью «прошлый пробег» он значил бы, что машина стояла с нуля.
    .gt("odometer", 0)
    .order("recorded_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) console.error("[fuel] last odometer point read:", error.message);
  return data ? Number(data.odometer) : null;
}

/** Full monthly history (newest first) for one vehicle — for the detail page. */
export async function getVehicleFuelHistory(orgId: string, vehicleId: string) {
  const { vehicles, entries, monthEnd, thresholdPct } = await loadOrg(orgId, { vehicleId });
  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? null;
  if (!vehicle) return null;
  const rows = computeRows(vehicle, entries, monthEnd.get(vehicleId) ?? NO_POINTS, thresholdPct);
  // Resolve author names (each row maps 1:1 to a single entry, so this is unambiguous).
  const supabase = await createClient();
  const [authors, statementByMonth, previousOdometer] = await Promise.all([
    authorNames(supabase, rows.map((r) => r.recordedBy)),
    statementLitersByMonth(supabase, orgId, vehicleId, (vehicle.fuel_type ?? "diesel") as FuelProduct),
    lastLivePoint(supabase, orgId, vehicleId),
  ]);
  for (const r of rows) r.authorName = authors.get(r.recordedBy ?? "") ?? "";
  return {
    vehicle,
    thresholdPct,
    /** Норма, по которой судится перерасход ЭТОЙ машины (у электро — кВт·ч). */
    norm: monthNorm(vehicle),
    statementByMonth,
    previousOdometer,
    rows: rows.reverse(), // newest first for display
  };
}
