// src/lib/fuel-audit/odometer-query.ts — данные экрана «Обход одометра» (спек § 7, экран 4).
//
// Экран только читает (решение 26): ни строки настроек, ни точек здесь не создаётся —
// запись делает `saveOdometerRound`. Строки `fuel_audit_settings` у организации может не
// быть вовсе, и это нормальный путь, а не сбой: пороги тогда берутся из кода.
//
// Растущие таблицы (точки одометра, заправки) читаются только через `readAll` с явными
// `.order()` и `.range()`: PostgREST молча отдаёт первую тысячу строк со статусом 200, и
// обход парка потерял бы прошлые показания, выглядя полным.
//
// Моменты сравниваем через `Date.parse`, а не строками: база отдаёт
// «2026-08-31T21:59:00+00:00», а `localToUtcIso` — «2026-08-31T21:59:00.000Z». Строковое
// сравнение этих двух записей одного и того же мгновения даёт неверный ответ, и точка
// месяца уехала бы в соседний.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import { isElectric } from "@/lib/fuel/units";
import { isUsableReading } from "@/lib/fuel/calc";
import { dateIn } from "@/lib/i18n/datetime";
import { parseAuditSettings } from "./audit-settings";
import { localToUtcIso } from "./normalize";
import { addDays } from "./period";
import { toNum } from "./recompute-diff";
import { aliveInMonth, canVoidSource, monthBounds, type ChipLimits, type RoundBase } from "./odometer-round";
import type { FuelProduct, VehicleFuelType } from "@/types/database";

const MS_PER_DAY = 86_400_000;

/**
 * Насколько далеко назад ищем прошлое показание. Год с запасом: машина, простоявшая
 * полгода в ремонте, обязана показать своё настоящее последнее показание, а не «нет
 * данных» — иначе человек впишет текущий пробег как первый, и интервал расхода
 * потеряется. Окно нужно, чтобы чтение не тянуло всю историю телематики за все годы.
 */
const LOOKBACK_DAYS = 400;

export type RoundEntry = {
  id: string;
  odometer: number;
  recordedAt: string;
  source: string;
  voidedAt: string | null;
  voidReason: string;
  /** Кто внёс: через месяц «чьё это показание» — первый вопрос к спорной точке. */
  authorName: string | null;
  canVoid: boolean;
};

export type RoundVehicle = {
  id: string;
  fleetNumber: string;
  plateNumber: string;
  archived: boolean;
  /** Электро считается в кВт·ч — у поля и чипа другая единица. */
  electric: boolean;
  base: RoundBase | null;
  /**
   * Счётчик из карточки машины (`vehicles.current_odometer`), когда прошлой точки нет
   * вовсе и счётчик заполнен. НЕ подставляется сам и в расчёт не идёт: это подсказка,
   * которую человек подтверждает одним касанием, и только тогда она становится
   * показанием. Без неё у фирмы после импорта парка нет первой точки, и расход не
   * начинает считаться никогда; а число, подставленное программой, — не измерение.
   */
  cardOdometer: number | null;
  /** Заправки основного продукта с прошлой точки до момента обхода; null — считать нечем. */
  liters: number | null;
  entries: RoundEntry[];
};

export type OdometerRound = {
  month: string;
  /** Момент будущей точки (решение 30): раньше из «23:59 последнего дня» и «сейчас». */
  moment: string;
  vehicles: RoundVehicle[];
  limits: ChipLimits;
};

type VehicleRow = {
  id: string;
  fleet_number: string;
  plate_number: string;
  is_archived: boolean;
  archived_at: string | null;
  fuel_type: VehicleFuelType;
  current_odometer: number | null;
};

type EntryRow = {
  id: string;
  vehicle_id: string;
  odometer: number;
  recorded_at: string;
  recorded_by: string | null;
  source: string;
  voided_at: string | null;
  void_reason: string;
};

type TxRow = { vehicle_id: string | null; liters: number; product: FuelProduct; occurred_at: string };

function failed(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`fuel-odometer ${what}: ${error.message}`);
}

/**
 * Момент, которым будет помечена точка обхода — тот же расчёт, что в `saveOdometerRound`.
 * Экран обязан считать сутки интервала от ТОГО ЖЕ мгновения, иначе чип «проверь» и
 * правило P расходятся на границе месяца: у экрана интервал короткий, у движка — длинный.
 */
export function roundMoment(month: string, tz: string, now: Date = new Date()): string {
  const endOfMonth = localToUtcIso(`${monthBounds(month).to}T23:59`, tz);
  const nowIso = now.toISOString();
  return Date.parse(endOfMonth) < Date.parse(nowIso) ? endOfMonth : nowIso;
}

export async function getOdometerRound(orgId: string, tz: string, month: string): Promise<OdometerRound> {
  const supabase = await createClient();
  const { from, to } = monthBounds(month);
  const moment = roundMoment(month, tz);
  const momentMs = Date.parse(moment);
  const monthStartMs = Date.parse(localToUtcIso(`${from}T00:00`, tz));
  const monthEndMs = Date.parse(localToUtcIso(`${addDays(to, 1)}T00:00`, tz));
  const lookbackIso = localToUtcIso(`${addDays(from, -LOOKBACK_DAYS)}T00:00`, tz);

  const [vehicles, entries, settingsRow] = await Promise.all([
    readAll<VehicleRow>((f, t) =>
      supabase.from("vehicles")
        .select("id, fleet_number, plate_number, is_archived, archived_at, fuel_type, current_odometer")
        .eq("organization_id", orgId).order("fleet_number").order("id").range(f, t)),
    // Аннулированные точки тоже читаем: человек, аннулировавший опечатку, должен увидеть
    // её зачёркнутой с причиной — иначе «я же отменил, куда делось» превращается в повтор.
    readAll<EntryRow>((f, t) =>
      supabase.from("vehicle_odometer_entries")
        .select("id, vehicle_id, odometer, recorded_at, recorded_by, source, voided_at, void_reason")
        .eq("organization_id", orgId)
        .gte("recorded_at", lookbackIso).lte("recorded_at", moment)
        .order("vehicle_id").order("recorded_at").order("id").range(f, t)),
    // Строки настроек может не быть (решение 20) — тогда пороги умолчания из кода.
    supabase.from("fuel_audit_settings").select("*").eq("organization_id", orgId).maybeSingle(),
  ]);
  failed("vehicles", vehicles.error);
  failed("entries", entries.error);
  failed("settings", settingsRow.error);

  const settings = parseAuditSettings(settingsRow.data);
  const limits: ChipLimits = {
    plausibleMin: settings.plausibleMin,
    plausibleMax: settings.plausibleMax,
    pMinDays: settings.pMinDays,
    pMinKm: settings.pMinKm,
  };

  const shown = vehicles.data.filter((v) =>
    aliveInMonth(
      // Дата вывода — календарная в поясе фирмы: вывод 1 сентября в 00:30 по Берлину
      // в UTC ещё 31 августа, и машина исчезла бы из обхода за сентябрь.
      { isArchived: v.is_archived, archivedOn: v.archived_at ? dateIn(v.archived_at, tz) : null },
      month,
    ),
  );

  const byVehicle = new Map<string, EntryRow[]>();
  for (const e of entries.data) {
    const list = byVehicle.get(e.vehicle_id);
    if (list) list.push(e);
    else byVehicle.set(e.vehicle_id, [e]);
  }

  // Прошлое показание — последняя ЖИВАЯ точка строго ДО начала месяца. Именно это число
  // экран обещает подписью «прошлое показание», и от него же считается интервал: точки
  // внутри месяца (акт передачи, телематика) базой не берём, иначе одна и та же графа
  // значила бы то «конец прошлого месяца», то «позавчера».
  const bases = new Map<string, RoundBase>();
  for (const v of shown) {
    const live = (byVehicle.get(v.id) ?? []).filter(
      // `isUsableReading`: точка «0 км» — пустое поле, доехавшее до журнала передачей
      // авто (до 169), а не показание. Взять её базой значит посчитать интервалом весь
      // пробег машины и подписать это «прошлым показанием» (прод, 21.09).
      (e) => !e.voided_at && isUsableReading(e.odometer) && Date.parse(e.recorded_at) < monthStartMs,
    );
    const last = live.at(-1);
    if (last) {
      bases.set(v.id, {
        odometer: last.odometer,
        recordedAt: last.recorded_at,
        days: (momentMs - Date.parse(last.recorded_at)) / MS_PER_DAY,
      });
    }
  }

  const [liters, authors] = await Promise.all([
    litersSinceBase(supabase, orgId, shown, bases, moment),
    authorNames(
      supabase,
      entries.data
        .filter((e) => Date.parse(e.recorded_at) >= monthStartMs && Date.parse(e.recorded_at) < monthEndMs)
        .map((e) => e.recorded_by),
    ),
  ]);

  const rows: RoundVehicle[] = shown.map((v) => ({
    id: v.id,
    fleetNumber: v.fleet_number,
    plateNumber: v.plate_number,
    archived: v.is_archived,
    electric: isElectric(v.fuel_type),
    base: bases.get(v.id) ?? null,
    // Подсказку даём только там, где сравнивать не с чем: при живой прошлой точке
    // карточка — второе мнение, и предлагать выбор между двумя числами значит
    // перекладывать на человека расхождение, которого он не создавал.
    cardOdometer:
      !bases.has(v.id) && isUsableReading(Number(v.current_odometer)) ? Number(v.current_odometer) : null,
    liters: liters.get(v.id) ?? null,
    entries: (byVehicle.get(v.id) ?? [])
      .filter((e) => Date.parse(e.recorded_at) >= monthStartMs && Date.parse(e.recorded_at) < monthEndMs)
      .map((e) => ({
        id: e.id,
        odometer: e.odometer,
        recordedAt: e.recorded_at,
        source: e.source,
        voidedAt: e.voided_at,
        voidReason: e.void_reason,
        authorName: e.recorded_by ? (authors.get(e.recorded_by) ?? null) : null,
        canVoid: canVoidSource(e.source) && !e.voided_at,
      })),
  }));

  // Номер парка в базе — текст, и порядок БД даёт «1, 10, 11, 2». В обходе на сорок
  // машин по такому порядку свою строку не найти.
  rows.sort((a, b) => compareFleetNumbers(a.fleetNumber, b.fleetNumber));
  return { month, moment, vehicles: rows, limits };
}

/**
 * Литры (или кВт·ч) по каждой машине с её прошлой точки до момента обхода — вход для чипа
 * правдоподобия. Считаем только продукт самой машины: AdBlue в литрах дизеля превратил бы
 * расход в выдумку (решение 1 — продукты не складываются).
 */
async function litersSinceBase(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  vehicles: VehicleRow[],
  bases: Map<string, RoundBase>,
  moment: string,
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (bases.size === 0) return result;

  // Окно одно на весь парк — от самой ранней прошлой точки: сорок отдельных запросов
  // «заправки этой машины» превратили бы открытие экрана в сорок обращений к базе.
  const earliest = [...bases.values()].reduce(
    (min, b) => (Date.parse(b.recordedAt) < Date.parse(min) ? b.recordedAt : min),
    [...bases.values()][0].recordedAt,
  );

  const { data, error } = await readAll<TxRow>((f, t) =>
    supabase.from("fuel_transactions").select("vehicle_id, liters, product, occurred_at")
      .eq("organization_id", orgId).is("voided_at", null)
      .gt("occurred_at", earliest).lte("occurred_at", moment)
      .order("occurred_at").order("id").range(f, t));
  failed("transactions", error);

  const electricById = new Map(vehicles.map((v) => [v.id, isElectric(v.fuel_type)]));
  for (const tx of data) {
    if (!tx.vehicle_id) continue;
    const base = bases.get(tx.vehicle_id);
    // Общее окно шире личного: заправка до прошлой точки ЭТОЙ машины в её интервал не идёт.
    if (!base || Date.parse(tx.occurred_at) <= Date.parse(base.recordedAt)) continue;
    const wantElectric = electricById.get(tx.vehicle_id) === true;
    const matches = wantElectric ? tx.product === "electric" : tx.product === "diesel" || tx.product === "petrol";
    if (!matches) continue;
    result.set(tx.vehicle_id, (result.get(tx.vehicle_id) ?? 0) + toNum(tx.liters));
  }
  return result;
}
