// Исполнение инструментов ассистента. Чтение — сразу (RLS-клиент сессии),
// запись — только сборка предложения: пишет пользователь кнопкой на карточке
// через существующий server action. Здесь insert/update НЕТ.
import { createClient } from "@/lib/supabase/server";
import { cents, partLineCost } from "@/lib/maintenance/calc";
import { readAll } from "@/lib/supabase/paged";
import { getInspectionOverview } from "@/lib/inspection/query";
import { DEFAULT_TIMEZONE, dateIn, todayIn } from "@/lib/i18n/datetime";
import { isElectric } from "@/lib/fuel/units";
import { shiftMonth } from "@/lib/fuel-audit/odometer-journal";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { fuelCompanyOrgIds, fuelHeadOf } from "@/lib/fuel-audit/fuel-org-server";
import { monthRange, type MonthStatusKind } from "@/lib/fuel-audit/month";
import { auditStartMonth, loadMonthViews } from "@/lib/fuel-audit/month-server";
import {
  legacyMonthsFromEntries,
  mainProductOf,
  monthlyFuelByVehicle,
  type MonthlyFuel,
} from "@/lib/fuel-audit/monthly-fuel";
import { addDays } from "@/lib/fuel-audit/period";
import { chunk } from "@/lib/fuel-audit/recompute-diff";
import { fuelConsumption } from "@/lib/reports/vehicle/fuel";
import { complaintsBreakdown, fuelTrend } from "./aggregates";
import { lookupGuide } from "./guide-index";
import { assigneeNamesOf, getOpenVehicleTasks } from "@/lib/vehicle-tasks/query";
import { fleetTaskAssignees } from "@/lib/vehicle-tasks/assignees";
import { taskPeopleNames } from "@/lib/vehicle-tasks/names";
import { getMembers } from "@/lib/members/query";
import { getComplaints } from "@/lib/complaints/query";
import { getWarenschadenList } from "@/lib/warenschaden/query";
import { sortForAssistant } from "@/lib/warenschaden/list";
import { previewWarenschadenLink } from "@/lib/actions/warenschaden";
import { claimKeyOf } from "@/lib/warenschaden/input";
import { linkNoticeKey } from "@/lib/warenschaden/form";
import { complaintStatsByKind } from "@/lib/complaints/stats";
import { isClosed, statusIntent, STATUS_TARGETS, type StatusTarget } from "@/lib/complaints/status";
import { COMPLAINT_KINDS, kindLabel, statusLabel } from "@/lib/complaints/labels";
import { parcelBase, taskKey } from "@/lib/complaints/task-keys";
import { getComplaintPeople, getComplaintPeopleNames, resolveDriverServer } from "@/lib/complaints/people-server";
import { toComplaintInput } from "@/lib/complaints/batch";
import type { ComplaintExtraction } from "@/lib/assistant/complaint-photo";
import type { ComplaintInput } from "@/lib/actions/complaints";
import { routedReminders, type ReminderViewer } from "@/lib/reminders/personal";
import { reminderDetail, reminderTitle } from "@/lib/reminders/detail";
import { getMaState, instanceLabel } from "@/lib/marktzugang/query";
import { expiringWithin, listShortName } from "@/lib/marktzugang/trackers";
import { COMPLIANCE_REFERENCE } from "./compliance-reference";
import { comparePlates } from "@/lib/fleet/sort";
import { t, type Locale } from "@/lib/i18n/messages";
import { MODULE_KEYS, type ComplaintKind, type ComplaintStatus, type FuelProduct, type ModuleAccess } from "@/types/database";
import type { AssistantProposal } from "./chat-types";
import { legacyClientValue } from "@/lib/org/client-legacy";
import { DATASETS, datasetsFor } from "./datasets";
import { checkQuery, FORBIDDEN_CHARACTER_HINT, redactSqlLiterals } from "./sql-guard";
import { isRepairCause, REPAIR_CAUSE_KEY } from "@/lib/workshop/repair-cause";

const MAX_ROWS = 40; // защита контекста: длинные списки режем

// Тип отпуска → существующий i18n-ключ (тот же маппинг, что в leave-manager).
const LEAVE_KEY = { vacation: "vacation", unpaid: "unpaid", other: "otherLeave", parental: "parentalLeave" } as const;

export type ExecResult = { ok: true; json: unknown } | { ok: false; error: string };

/**
 * Журнал запросов. Пишется всегда, но НИКОГДА не роняет ответ: если человек
 * получил цифру, а журнал не записался — это наша проблема, а не его.
 */
async function logQuery(
  orgId: string,
  userId: string,
  sql: string,
  rowCount: number | null,
  ms: number,
  error: string | null,
): Promise<void> {
  try {
    const supabase = await createClient();
    await supabase.from("ai_query_log").insert({
      organization_id: orgId,
      user_id: userId,
      // Текст «зачем» пишет модель, и имя туда может попасть вопреки просьбе —
      // в журнал не кладём (прогулка 02.10): по обезличенному SQL и так видно, что спрашивали.
      purpose: "",
      sql: redactSqlLiterals(sql).slice(0, 4000),
      row_count: rowCount,
      duration_ms: ms,
      // Postgres цитирует значение в двойных кавычках («invalid input syntax: "Müller"»).
      error: error ? redactSqlLiterals(error).replace(/"[^"]*"/g, '"…"').slice(0, 500) : null,
    });
  } catch {
    // Намеренно молча: см. комментарий выше.
  }
}

async function resolveVehicle(orgId: string, ref: string) {
  const supabase = await createClient();
  // Машину называют госномером (решение владельца 23.10): номер парка людям больше
  // не показывается, поэтому по нему и не ищем.
  const plain = ref.trim().toLowerCase().replace(/[\s-]/g, "");
  const { data } = await supabase
    .from("vehicles")
    .select("id, plate_number, make, model, status, current_odometer, assigned_employee_id")
    .eq("organization_id", orgId)
    .eq("is_archived", false);
  return (data ?? []).find((v) => v.plate_number.toLowerCase().replace(/[\s-]/g, "") === plain) ?? null;
}

/** Один сотрудник по подстроке имени; неоднозначность возвращаем списком имён. */
async function resolveEmployee(orgId: string, name: string) {
  const supabase = await createClient();
  const needle = name.trim().toLowerCase();
  if (!needle) return null;
  const { data } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("organization_id", orgId)
    .is("archived_at", null);
  const hits = (data ?? []).filter((e) => e.full_name.toLowerCase().includes(needle));
  if (hits.length === 1) return hits[0];
  if (hits.length === 0) return null;
  return { ambiguous: hits.map((h) => h.full_name) };
}

/** Незавершённые ремонты авто (new|in_progress), свежие сверху. */
async function openRepairsOf(vehicleId: string) {
  const supabase = await createClient();
  // Открытых ремонтов у одной машины — единицы (обычно 0–1, на практике не
  // больше десятка): потолка в сотню хватает с запасом, readAll здесь лишний.
  const { data } = await supabase
    .from("repairs")
    .select("id, description, status, occurred_on, odometer")
    .eq("vehicle_id", vehicleId)
    .in("status", ["new", "in_progress"])
    .order("occurred_on", { ascending: false })
    .order("id")
    .range(0, 99);
  return data ?? [];
}

/**
 * Есть ли у машины открытый ремонт — для предупреждения «уже в ремонте» при заведении нового.
 * Через функцию базы, а не таблицу `repairs`: диспетчер с одним «Автопарком» таблицу не читает,
 * и предупреждение для него молчало бы (форма на экране берёт то же из `vehicle_open_repairs`).
 */
async function hasOpenRepair(vehicleId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("vehicle_open_repairs", { p_vehicle: vehicleId });
  if (error) return (await openRepairsOf(vehicleId)).length > 0;
  return ((data ?? []) as unknown[]).length > 0;
}

/** Задача авто по подстроке названия среди задач нужного статуса. */
async function resolveVehicleTask(
  orgId: string,
  vehicleId: string,
  titleRef: string,
  status: "open" | "done",
) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("vehicle_tasks")
    .select("id, title, status")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .eq("status", status);
  const needle = titleRef.trim().toLowerCase();
  const hits = (data ?? []).filter((t) => t.title.toLowerCase().includes(needle));
  if (hits.length === 1) return hits[0];
  if (hits.length === 0) return null;
  return { ambiguous: hits.map((h) => h.title) };
}

type ComplaintRef = { id: string; parcel_number: string; occurred_on: string; status: string; client_task_no: string | null };

/**
 * Жалоба по номеру посылки — по `parcel_base`, как дубли (контрольная цифра и пробелы не
 * мешают), среди основных И дополнительных посылок. Из нескольких берём незакрытые; осталось
 * больше одной — неоднозначно (модель переспросит по номеру задачи), а не первая попавшаяся.
 */
async function resolveComplaint(orgId: string, parcelRef: string): Promise<ComplaintRef | { ambiguous: string[] } | null> {
  const supabase = await createClient();
  const base = parcelBase(parcelRef.trim());
  if (!base) return null;
  const cols = "id, parcel_number, occurred_on, status, client_task_no";
  const [main, extra] = await Promise.all([
    supabase.from("complaints").select(cols).eq("organization_id", orgId).eq("parcel_base", base).order("id").range(0, 199),
    supabase
      .from("complaint_parcels")
      .select("complaint_id")
      .eq("organization_id", orgId)
      .eq("parcel_base", base)
      .order("complaint_id")
      .range(0, 199),
  ]);
  const rows = new Map<string, ComplaintRef>(((main.data ?? []) as ComplaintRef[]).map((c) => [c.id, c]));
  const extraIds = [...new Set(((extra.data ?? []) as { complaint_id: string }[]).map((r) => r.complaint_id))].filter(
    (id) => !rows.has(id),
  );
  if (extraIds.length) {
    const { data } = await supabase
      .from("complaints")
      .select(cols)
      .eq("organization_id", orgId)
      .in("id", extraIds.slice(0, IDS_PER_QUERY))
      .order("id")
      .range(0, 199);
    for (const c of (data ?? []) as ComplaintRef[]) rows.set(c.id, c);
  }
  const all = [...rows.values()];
  if (all.length <= 1) return all[0] ?? null;
  const open = all.filter((c) => !isClosed(c.status as ComplaintStatus));
  const pool = open.length ? open : all;
  if (pool.length === 1) return pool[0];
  return {
    ambiguous: pool.map((c) => [c.parcel_number, c.client_task_no, c.occurred_on, c.status].filter(Boolean).join(" · ")),
  };
}

/** Тур по номеру (без регистра/пробелов). */
async function resolveTour(orgId: string, tourRef: string) {
  const supabase = await createClient();
  const needle = tourRef.trim().toLowerCase().replace(/\s/g, "");
  if (!needle) return null;
  const { data } = await supabase
    .from("tours")
    .select("id, tour_number, zone")
    .eq("organization_id", orgId);
  return (
    (data ?? []).find((t) => t.tour_number.toLowerCase().replace(/\s/g, "") === needle) ?? null
  );
}

/** Read-инструменты: имя → компактный JSON. Ошибка — текстом (Claude её перескажет). */
/** Контекст для run_query: какие витрины открыты и кто спрашивает (для журнала). */
export interface ReadToolContext {
  access: ModuleAccess;
  adminBypass: boolean;
  userId: string;
  /** Язык собеседника: лента напоминаний отдаётся модели уже на нём. */
  locale?: Locale;
  /**
   * `hasAiAccess(session)`, посчитанный вызывающим. Нужен инструментам, которые читают
   * служебным ключом (list_fuel_audit_months): без явного `true` они отказывают.
   */
  aiAccess?: boolean;
  /**
   * Сессия собеседника — для list_reminders: лента у каждого своя (по
   * ответственным и правам), та же, что в колокольчике, а не вся фирма.
   */
  viewer?: ReminderViewer;
}

/** Ответ длиннее этого модели не нужен — она всё равно не сможет им распорядиться. */
const MAX_RESULT_BYTES = 50_000;

/** Пояснение человека к «открыт снова» уходит модели — не длиннее этого. */
const REOPEN_NOTE_MAX = 200;
/** Значений в одном `in(...)`: длинный список не влезает в адрес запроса. */
const IDS_PER_QUERY = 100;
/**
 * Запас перед окном месяцев для заправок и точек пробега: интервал между показаниями бывает
 * длиннее месяца, и без запаса первый месяц окна остался бы без километров (то же число,
 * что в реестре карт — src/lib/cards/query.ts).
 */
const FUEL_MARGIN_DAYS = 62;

type SessionDb = Awaited<ReturnType<typeof createClient>>;
type VehicleFuelType = "diesel" | "petrol" | "electric" | null;

/**
 * Топливо машин по месяцам — ТЕМ ЖЕ расчётом, что досье машины и реестр карт
 * (`monthlyFuelByVehicle`): заправки из выписок, километры по интервалам журнала пробега,
 * старый месячный учёт — только за месяцы без заправок основного топлива. Второго расчёта
 * расхода у ассистента нет намеренно: число, отличное от экрана, хуже отсутствия ответа.
 *
 * Читает сессией человека (RLS): заправки — под головой компании (230) и только по
 * переданным машинам; журнал пробега — по локациям компании (сколько отдаст RLS), старый
 * учёт — в локации `orgId`. `sinceMonth` («YYYY-MM») —
 * первый месяц, который нужен вызывающему; null — вся история машин.
 * Ошибка любого чтения — ошибка, а не «топлива нет»: нули выглядели бы как экономная машина.
 */
async function monthlyFuelFor(
  supabase: SessionDb,
  orgId: string,
  vehicles: readonly { id: string; fuel_type: VehicleFuelType }[],
  tz: string,
  sinceMonth: string | null,
): Promise<{ ok: true; byVehicle: Map<string, MonthlyFuel[]> } | { ok: false; error: string }> {
  const byVehicle = new Map<string, MonthlyFuel[]>();
  if (vehicles.length === 0) return { ok: true, byVehicle };
  const head = await fuelHeadOf(orgId);
  // Показания пробега — по локациям КОМПАНИИ, как их читает аудит и досье (точки машины,
  // переехавшей между депо, лежат в журнале прежней локации). Читает сессия человека: RLS
  // «odometer select» (157) отдаёт лишь локации, где он состоит с правом «Топливо» или
  // «Автопарк», — у сотрудника одной локации расчёт остаётся по её точкам. При окне
  // (`sinceMonth`) точка ДО окна не дочитывается: первый интервал у редко обходимой машины теряется.
  const companyIds = await fuelCompanyOrgIds(head);
  // Нижние границы чтения; «вся история» — граница заведомо раньше любых данных (так запрос
  // остаётся одной цепочкой с `.range()`, которую видит сторож unbounded-select).
  const marginDay = sinceMonth ? addDays(`${sinceMonth}-01`, -FUEL_MARGIN_DAYS) : "1900-01-01";
  const marginUtc = sinceMonth ? localToUtcIso(`${marginDay}T00:00`, tz) : "1900-01-01T00:00:00Z";
  // Старому учёту километры даёт показание предыдущего месяца — берём месяц с запасом.
  const legacySince = sinceMonth ? `${shiftMonth(sinceMonth, -1)}-01` : "1900-01-01";

  type Tx = {
    vehicle_id: string | null; occurred_local: string; occurred_at: string;
    liters: number | string; product: FuelProduct; net_amount: number | string | null;
  };
  type Point = { vehicle_id: string; odometer: number | string; recorded_at: string; source: string };
  type Entry = { vehicle_id: string; period_month: string; odometer: number | null; liters: number | string };

  const parts = chunk(vehicles.map((v) => v.id), IDS_PER_QUERY);
  const [txPages, pointPages, entryPages] = await Promise.all([
    Promise.all(parts.map((ids) =>
      readAll<Tx>((from, to) =>
        supabase
          .from("fuel_transactions")
          .select("vehicle_id, occurred_local, occurred_at, liters, product, net_amount")
          .eq("organization_id", head)
          .is("voided_at", null)
          .in("vehicle_id", ids)
          .gte("occurred_local", `${marginDay}T00:00`)
          .order("occurred_at")
          .order("id")
          .range(from, to)))),
    // Аннулированные показания (157) в расчёт не идут.
    Promise.all(parts.map((ids) =>
      readAll<Point>((from, to) =>
        supabase
          .from("vehicle_odometer_entries")
          .select("vehicle_id, odometer, recorded_at, source")
          .in("organization_id", companyIds)
          .is("voided_at", null)
          .in("vehicle_id", ids)
          .gte("recorded_at", marginUtc)
          .order("recorded_at")
          .order("id")
          .range(from, to)))),
    Promise.all(parts.map((ids) =>
      readAll<Entry>((from, to) =>
        supabase
          .from("fuel_entries")
          .select("vehicle_id, period_month, odometer, liters")
          .eq("organization_id", orgId)
          .in("vehicle_id", ids)
          .gte("period_month", legacySince)
          .order("period_month")
          .order("id")
          .range(from, to)))),
  ]);
  for (const [what, pages] of [["fuel", txPages], ["odometer", pointPages], ["fuel log", entryPages]] as const) {
    const failed = pages.find((p) => p.error);
    if (failed?.error) return { ok: false, error: `${what}: ${failed.error.message}` };
  }
  const group = <T extends { vehicle_id: string | null }>(pages: { data: T[] }[]) => {
    const out = new Map<string, T[]>();
    for (const row of pages.flatMap((p) => p.data)) {
      if (!row.vehicle_id) continue;
      const list = out.get(row.vehicle_id) ?? [];
      list.push(row);
      out.set(row.vehicle_id, list);
    }
    return out;
  };
  const txs = group(txPages);
  const points = group(pointPages);
  const entries = group(entryPages);
  for (const v of vehicles) {
    byVehicle.set(
      v.id,
      monthlyFuelByVehicle(
        // numeric из PostgREST может прийти строкой — суммы не должны склеиваться.
        (txs.get(v.id) ?? []).map((t) => ({
          occurred_local: t.occurred_local,
          occurred_at: t.occurred_at,
          liters: Number(t.liters),
          product: t.product,
          net_amount: t.net_amount == null ? null : Number(t.net_amount),
        })),
        (points.get(v.id) ?? []).map((p) => ({ recordedAt: p.recorded_at, odometer: Number(p.odometer), source: p.source })),
        legacyMonthsFromEntries(
          (entries.get(v.id) ?? []).map((e) => ({ period_month: e.period_month, odometer: e.odometer, liters: Number(e.liters) })),
        ),
        mainProductOf(v.fuel_type),
        tz,
      ),
    );
  }
  return { ok: true, byVehicle };
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;

/** Сколько последних месяцев аудита топлива отдаёт list_fuel_audit_months. */
const FUEL_AUDIT_MONTHS = 12;

/**
 * Что значит статус месяца аудита топлива (спек 2026-10-11, § 3.4). Уходит модели рядом с
 * кодом статуса: без пояснения она гадала бы, чем «ready» отличается от «closed».
 */
export const FUEL_MONTH_STATUS_MEANING: Record<MonthStatusKind, string> = {
  before_start: "До начала аудита: месяц раньше месяца начала, проверять и закрывать его не нужно.",
  running: "Месяц ещё идёт: закрыть его можно только после его окончания.",
  reopened: "Открыт снова: месяц уже закрывали, но после закрытия появилось существенное — его нужно пройти и закрыть ещё раз.",
  closed: "Проверено: месяц закрыт, открытых пунктов нет.",
  empty: "Нет заправок: за месяц нет ни заправок, ни счетов, ни находок — закрывать нечего.",
  waiting_invoice: "Ждёт счёт: за месяц ещё не загружен счёт поставщика топлива хотя бы за одну половину.",
  in_work: "В работе: остались открытые пункты (число — в left), месяц закрыть пока нельзя.",
  ready: "Готов к закрытию: открытых пунктов нет, осталось нажать «Закрыть месяц».",
};

export async function executeReadTool(
  name: string,
  input: Record<string, unknown>,
  orgId: string,
  ctx?: ReadToolContext,
): Promise<ExecResult> {
  const supabase = await createClient();
  try {
    switch (name) {
      /*
       * Запрос к витринам. Три вещи, которые здесь важнее кода:
       *
       * 1. Отказ по правам возвращается как ДАННЫЕ (ok: true), а не как ошибка
       *    инструмента. Для модели это не сбой, а ответ: «раздел закрыт» — то,
       *    что она должна пересказать человеку, назвав раздел.
       * 2. Ошибку синтаксиса отдаём модели текстом, чтобы она переписала запрос.
       *    Число попыток ограничивает вызывающий, здесь мы просто честно
       *    сообщаем, что не так.
       * 3. Запрос попадает в журнал в любом случае — и удачный, и упавший.
       *    Иначе разбирать инцидент «откуда он взял эту цифру» будет нечем.
       */
      case "run_query": {
        if (!ctx) return { ok: false, error: "context required" };
        const sql = typeof input.sql === "string" ? input.sql : "";

        const available = datasetsFor(ctx.access, ctx.adminBypass);
        const allowed = new Map(available.map((d) => [d.name, d.module as string]));
        const known = new Map(DATASETS.map((d) => [d.name, d.module as string]));

        const verdict = checkQuery(sql, allowed, known);
        if (!verdict.ok) {
          const e = verdict.error;
          await logQuery(orgId, ctx.userId, sql, null, 0, e.kind);
          if (e.kind === "module_forbidden") {
            return { ok: true, json: { error: "module_forbidden", module: e.module } };
          }
          if (e.kind === "forbidden_character") {
            // Причина и способ переписать — текстом: по одному слову модель запрос не исправит.
            return { ok: true, json: { error: e.kind, message: FORBIDDEN_CHARACTER_HINT } };
          }
          return { ok: true, json: { error: e.kind, detail: "detail" in e ? e : undefined } };
        }

        const started = Date.now();
        const { data, error } = await supabase.rpc("ai_run_query", {
          p_sql: sql,
          p_org: orgId,
          p_limit: 200,
        });
        const ms = Date.now() - started;

        if (error) {
          // Второй слой проверки живёт в базе и говорит на своём языке: имя
          // закрытого модуля приходит текстом ошибки — ровно `module_forbidden:<модуль>`.
          // Модулем считается только настоящий ключ права — см. `forbiddenModule`.
          const forbidden = forbiddenModule(error.message);
          // В журнал (читают автор и админы) — тот же текст, что видит модель: без значений строк.
          // Полный — только в серверный лог.
          // Сырой текст ошибки данных содержит ЗНАЧЕНИЕ строки — в лог идут только SQLSTATE, чистый текст
          // и начало запроса с обезличенными литералами (имена и почты модель вписывает как строки).
          const message = sqlErrorForModel(error, sql);
          console.error("[assistant run_query]", {
            org: orgId,
            sqlstate: error.code ?? "",
            message,
            query: redactSqlLiterals(sql).slice(0, 200),
          });
          await logQuery(orgId, ctx.userId, sql, null, ms, message);
          if (forbidden) {
            return { ok: true, json: { error: "module_forbidden", module: forbidden } };
          }
          return { ok: true, json: { error: "sql_error", message } };
        }

        const rows = Array.isArray(data) ? data : [];
        if (JSON.stringify(rows).length > MAX_RESULT_BYTES) {
          // Резать строки молча нельзя: модель посчитает по обрезку и выдаст
          // цифру, которая выглядит полной. Пусть лучше сузит запрос сама.
          await logQuery(orgId, ctx.userId, sql, rows.length, ms, "too_much");
          return {
            ok: true,
            json: {
              error: "too_much",
              rows: rows.length,
              hint: "Ответ слишком большой. Сузь запрос: добавь фильтр, группировку или limit.",
            },
          };
        }
        await logQuery(orgId, ctx.userId, sql, rows.length, ms, null);
        // sql возвращаем вместе с данными: на нём держится «показать, как
        // посчитано» — единственный способ для человека проверить цифру.
        return { ok: true, json: { rows, sql, row_count: rows.length } };
      }
      case "list_vehicles": {
        // driver — чтобы ассистент видел, кто на машине (свободна/занята).
        const { data } = await supabase
          .from("vehicles")
          .select("plate_number, make, model, status, current_odometer, driver:employees!vehicles_assigned_employee_id_fkey(full_name)")
          .eq("organization_id", orgId)
          .eq("is_archived", false)
          .order("plate_number")
          .limit(MAX_ROWS);
        // Порядок — по цифрам госномера, как в списке «Автопарк» (23.10).
        return {
          ok: true,
          json: (data ?? [])
            .sort((a, b) => comparePlates(a.plate_number, b.plate_number))
            .map(({ driver, ...v }) => ({
              ...v,
              driver: (driver as unknown as { full_name: string } | null)?.full_name ?? null,
            })),
        };
      }
      case "get_vehicle": {
        const v = await resolveVehicle(orgId, String(input.vehicle ?? ""));
        if (!v) return { ok: false, error: "vehicle_not_found" };
        const tasks = (await getOpenVehicleTasks(orgId)).filter((tk) => tk.vehicle_id === v.id);
        const { data: drv } = v.assigned_employee_id
          ? await supabase
              .from("employees")
              .select("full_name")
              .eq("id", v.assigned_employee_id)
              .maybeSingle()
          : { data: null };
        return {
          ok: true,
          json: {
            plate: v.plate_number,
            make: v.make,
            model: v.model,
            status: v.status,
            odometer: v.current_odometer,
            driver: drv?.full_name ?? null,
            open_tasks: tasks.map((x) => x.title),
          },
        };
      }
      case "list_inspections": {
        // Пояс фирмы: без него «сегодня» обхода — UTC, и с полуночи до двух по
        // Берлину ассистент расходился со списком обходов на день.
        const rows = await getInspectionOverview(orgId, ctx?.viewer?.organization?.timezone ?? null);
        return {
          ok: true,
          json: rows.slice(0, MAX_ROWS).map((r) => ({
            plate: r.plateNumber,
            last: r.lastInspectedOn,
            due: r.due,
            daysUntil: r.daysUntil,
            condition: r.condition,
          })),
        };
      }
      case "list_fuel_audit_months": {
        // Загрузчик месяцев читает СЛУЖЕБНЫМ ключом по всей компании (month-server.ts), сессии
        // у него нет. Поэтому право проверяется здесь и до первого чтения: чтение топлива (как
        // у остальных инструментов топлива — filterTools) и доступ к ИИ. Отказ по праву —
        // данными, как у run_query: модель называет закрытый раздел, а не «не получилось».
        if (!ctx?.viewer?.organization || ctx.aiAccess !== true) return { ok: false, error: "forbidden" };
        const fuelLevel = ctx.access.fuel;
        if (!ctx.adminBypass && fuelLevel !== "view" && fuelLevel !== "edit") {
          return { ok: true, json: { error: "module_forbidden", module: "fuel" } };
        }
        // Организация — из той же сессии, по которой проверено право, а не из аргумента вызова.
        const fuelOrg = ctx.viewer.organization.id;
        const tz = ctx.viewer.organization.timezone || DEFAULT_TIMEZONE;
        const start = await auditStartMonth(fuelOrg);
        const current = todayIn(tz).slice(0, 7);
        if (!start || start > current) {
          return {
            ok: true,
            json: {
              auditStart: start,
              months: [],
              note: start
                ? "Аудит начинается с месяца auditStart — он ещё не наступил."
                : "Аудит ещё не начат: заправок нет и месяц начала не задан.",
            },
          };
        }
        const views = await loadMonthViews(fuelOrg, tz, monthRange(start, current).slice(0, FUEL_AUDIT_MONTHS));
        return {
          ok: true,
          json: {
            auditStart: start,
            months: views.map((v) => ({
              month: v.month,
              status: v.status,
              meaning: FUEL_MONTH_STATUS_MEANING[v.status],
              // «Осталось N» и по шагам: счета → привязка → пробег → находки.
              left: v.summary.left,
              leftBySteps: {
                invoices: v.summary.step1,
                binding: v.summary.step2,
                mileage: v.summary.step3,
                findings: v.summary.step4,
              },
              // Мягкие находки, появившиеся после закрытия: месяц они не открывают.
              appearedAfterClosing: v.summary.lateSoft,
              closedBy: v.closedBy,
              // День закрытия — в поясе фирмы: ночное закрытие в UTC ещё вчерашнее.
              closedOn: v.closedAt ? dateIn(v.closedAt, tz) : null,
              objectionDeadline: v.deadline,
              reopenedBecause: v.reopenEvent?.reason_code ?? null,
              // Текст печатал человек — модели хватит начала.
              reopenNote: v.reopenEvent?.reason ? v.reopenEvent.reason.slice(0, REOPEN_NOTE_MAX) : null,
            })),
          },
        };
      }
      case "fuel_trends": {
        const months = Math.min(Math.max(Number(input.months) || 6, 1), 12);
        // Окно — по календарю фирмы, а не UTC (ночной аудит 27.09): в первую ночь месяца
        // по Берлину UTC ещё в прошлом месяце, и окно съезжало на месяц.
        const tzWindow = ctx?.viewer?.organization?.timezone || DEFAULT_TIMEZONE;
        const currentMonth = todayIn(tzWindow).slice(0, 7);
        const firstMonth = shiftMonth(currentMonth, -(months - 1));

        let vehicleFilter: string | null = null;
        if (typeof input.vehicle === "string" && input.vehicle.trim()) {
          const v = await resolveVehicle(orgId, input.vehicle);
          if (!v) return { ok: false, error: `vehicle not found: ${input.vehicle}` };
          vehicleFilter = v.id;
        }
        const { data: vehicleRows, error: vehiclesError } = await supabase
          .from("vehicles")
          .select("id, plate_number, fuel_type")
          .eq("organization_id", orgId)
          .eq("is_archived", false);
        if (vehiclesError) return { ok: false, error: `vehicles: ${vehiclesError.message}` };
        const vehicles = ((vehicleRows ?? []) as { id: string; plate_number: string; fuel_type: VehicleFuelType }[])
          .filter((v) => !vehicleFilter || v.id === vehicleFilter);
        // Месяцы с заправками — из выписок, старые месяцы без заправок — из прежнего месячного
        // учёта; километры и расход — тем же расчётом, что досье машины (monthlyFuelFor).
        const fuel = await monthlyFuelFor(supabase, orgId, vehicles, tzWindow, firstMonth);
        if (!fuel.ok) return { ok: false, error: fuel.error };
        const trends = vehicles
          .map((v) => {
            const main = mainProductOf(v.fuel_type);
            // Ряд — по основному топливу машины: AdBlue в динамике расхода не участвует.
            const rows = (fuel.byVehicle.get(v.id) ?? [])
              .filter((r) => r.product === main && r.month >= firstMonth && r.month <= currentMonth)
              .map((r) => ({
                periodMonth: r.month,
                liters: round(r.liters, 2),
                // Километры месяца — доля интервала между показаниями, поэтому дробные; до целых.
                km: r.km == null ? null : Math.round(r.km),
                // Три знака: округление до показа — дело того, кто показывает число.
                lPer100: r.per100 == null ? null : round(r.per100, 3),
                // transactions — заправки из выписок; entries — прежний ручной месячный учёт.
                source: r.source,
                // Км и расход — пропорцией между показаниями: литры (заправки месяца), км и
                // расход такого месяца друг на друга ровно не делятся.
                estimated: r.estimated === true,
              }));
            const trend = fuelTrend(v.plate_number, rows);
            // Единица машины — рядом с её рядом чисел: литры и кВт·ч не одно и то же.
            const electric = isElectric(v.fuel_type);
            return { ...trend, fuelType: v.fuel_type, unit: electric ? "kWh" : "l", per100Unit: electric ? "kWh/100km" : "l/100km" };
          })
          .filter((t) => t.months.length > 0)
          .sort(
            (a, b) =>
              b.risingStreak - a.risingStreak ||
              Math.abs(b.months.at(-1)?.deltaPct ?? 0) -
                Math.abs(a.months.at(-1)?.deltaPct ?? 0),
          )
          .slice(0, MAX_ROWS);
        return { ok: true, json: { months, trends } };
      }
      case "list_vehicle_tasks": {
        // Исполнители по имени (271: до двух); с отключёнными — задача их снимок, а
        // RLS профилей имя отключённого не отдаёт (197) — читаем узко, после гарда инструмента.
        const rows = (await getOpenVehicleTasks(orgId)).slice(0, MAX_ROWS);
        const { byMember: nameById } = await taskPeopleNames(orgId, rows);
        return {
          ok: true,
          json: rows.map((x) => ({
            plate: x.plate_number,
            title: x.title,
            due: x.due_date,
            assignees: assigneeNamesOf(x, nameById),
          })),
        };
      }
      case "list_employees": {
        const { data } = await supabase
          .from("employees")
          .select("full_name, is_driver")
          .eq("organization_id", orgId)
          .is("archived_at", null)
          .order("full_name")
          .limit(MAX_ROWS);
        return { ok: true, json: data ?? [] };
      }
      case "list_complaints": {
        // Праздники не нужны: ассистент читает только «просрочено» (due_at против сегодня в поясе фирмы);
        // праздники влияют лишь на «осталось р.д.», которого в выдаче нет.
        const rows = await getComplaints(orgId, null, undefined, { timeZone: ctx?.viewer?.organization?.timezone });
        return {
          ok: true,
          json: rows.slice(0, MAX_ROWS).map((c) => ({
            parcel: c.parcel_number,
            driver: c.driverName,
            occurred: c.occurred_on,
            kind: c.kind,
            status: c.status,
            overdue: c.deadline.tone === "overdue",
            value: c.value,
          })),
        };
      }
      case "list_warenschaden": {
        // Как list_complaints: праздники не нужны — в выдаче только «сегодня / просрочено» и день срока,
        // «осталось р.д.» ассистент не называет. Имена водителей — через функции базы для claims (258).
        const tz = ctx?.viewer?.organization?.timezone ?? DEFAULT_TIMEZONE;
        // strict: сбой чтения — отказ инструмента, а не «требований нет» (ассистент соврал бы).
        // Порядок — горящие сверху: срез MAX_ROWS не должен отрезать открытые со сроком.
        const rows = sortForAssistant(await getWarenschadenList(orgId, { timeZone: tz, strict: true }));
        return {
          ok: true,
          json: rows.slice(0, MAX_ROWS).map((w) => ({
            parcel: w.parcel_number,
            claimNo: w.client_claim_no,
            status: w.status,
            kind: w.kind,
            amount: w.amount_eur,
            received: w.received_on,
            searchDue: w.search_due_at ? dateIn(w.search_due_at, tz) : null,
            dueToday: w.search.tone === "today",
            overdue: w.search.tone === "overdue",
            driver: w.driverName || null,
            noPriorComplaint: w.no_prior_complaint,
            priorSignature: w.prior_signature,
            ...(w.status === "lost" ? { companyEur: w.company_eur, driverEur: w.driver_eur, fault: w.fault_level } : {}),
          })),
        };
      }
      case "complaints_stats": {
        // Разреза по водителям нет намеренно (02.10): рейтинг людей ИИ — высокий
        // риск по AI Act, Anhang III п. 4(b). Сравнение по турам — complaints_breakdown.
        // Праздники не нужны: ассистент читает только «просрочено» (due_at против сегодня в поясе фирмы);
        // праздники влияют лишь на «осталось р.д.», которого в выдаче нет.
        const rows = await getComplaints(orgId, null, undefined, { timeZone: ctx?.viewer?.organization?.timezone });
        return {
          ok: true,
          json: {
            total: rows.length,
            totalValue: rows.reduce((sum, c) => sum + (c.value ?? 0), 0),
            byKind: complaintStatsByKind(rows),
            open: rows.filter((c) => !isClosed(c.status)).length,
          },
        };
      }
      case "complaints_breakdown": {
        // «driver» больше не принимается (02.10, AI Act): просьба о водителях
        // получает разрез по турам — модель объяснит это по правилу промпта.
        const by = input.by === "type" || input.by === "kind" ? "kind" : "tour";
        const months = Math.min(Math.max(Number(input.months) || 3, 1), 6);
        // Начало окна — по календарю фирмы (ночью по Берлину UTC-дата была бы вчерашней).
        const tzBreak = ctx?.viewer?.organization?.timezone || DEFAULT_TIMEZONE;
        const sinceIso = `${shiftMonth(todayIn(tzBreak).slice(0, 7), -(months - 1))}-01`;

        const [{ data: complaints }, { data: tours }] =
          await Promise.all([
            // Разрез — это счёт: за полгода у большой фирмы жалоб бывает больше
            // тысячи, и обрезанная выборка дала бы заниженные числа без ошибки.
            readAll((from, to) =>
              supabase
                .from("complaints")
                .select("driver_id, kind, occurred_on, client_tour_no")
                .eq("organization_id", orgId)
                .gte("occurred_on", sinceIso)
                .order("occurred_on")
                .order("id")
                .range(from, to),
            ),
            supabase
              .from("tours")
              .select("tour_number, assigned_employee_id")
              .eq("organization_id", orgId),
          ]);
        const tourOfDriver = new Map(
          (tours ?? [])
            .filter((t) => t.assigned_employee_id)
            .map((t) => [t.assigned_employee_id as string, t.tour_number]),
        );
        const rows = (complaints ?? []).map((c) => {
          let key = "—";
          if (by === "kind") key = c.kind;
          else {
            const viaDriver = c.driver_id ? tourOfDriver.get(c.driver_id) : undefined;
            key = c.client_tour_no || viaDriver || "—";
            if (key !== "—" && !key.toLowerCase().startsWith("tour")) key = `Tour ${key}`;
          }
          return { key, month: String(c.occurred_on).slice(0, 7) };
        });
        return {
          ok: true,
          json: {
            by,
            months,
            total: rows.length,
            groups: complaintsBreakdown(rows).slice(0, MAX_ROWS),
          },
        };
      }
      case "vehicle_costs_summary": {
        // Затраты по авто: ремонты (работы+запчасти), топливо и пробег за
        // отслеживаемый период (разброс показаний одометра по всем источникам) —
        // чтобы убыточность считалась на километр, а не по абсолютным суммам.
        const { data: vehicleRows, error: vehiclesError } = await supabase
          .from("vehicles")
          .select("id, plate_number, current_odometer, year, fuel_type")
          .eq("organization_id", orgId)
          .eq("is_archived", false);
        if (vehiclesError) return { ok: false, error: `vehicles: ${vehiclesError.message}` };
        const vehicles = (vehicleRows ?? []) as {
          id: string; plate_number: string; current_odometer: number | null;
          year: number | null; fuel_type: VehicleFuelType;
        }[];
        const tzFuel = ctx?.viewer?.organization?.timezone || DEFAULT_TIMEZONE;
        const [{ data: repairs }, { data: parts }, fuel, { data: odo }] = await Promise.all([
          // Расходы на ремонт машины — ОДНО определение на список ремонтов, досье и ассистента:
          // все НЕ отменённые ремонты (завершённые + открытые). Ремонтов и позиций бывает больше 1000.
          readAll((from, to) =>
            supabase
              .from("repairs")
              .select("id, vehicle_id, labor_cost, status")
              .eq("organization_id", orgId)
              .neq("status", "cancelled")
              .order("id")
              .range(from, to),
          ),
          readAll((from, to) =>
            supabase
              .from("repair_parts")
              .select("repair_id, quantity, unit_price, price_known, line_total")
              .eq("organization_id", orgId)
              .is("removed_at", null)
              .order("id")
              .range(from, to),
          ),
          // Топливо — по заправкам из выписок (спек 2026-10-11, решение 12), тем же расчётом,
          // что досье машины: вся история машин локации, только их заправки.
          monthlyFuelFor(supabase, orgId, vehicles, tzFuel, null),
          readAll((from, to) =>
            supabase
              .from("vehicle_odometer_entries")
              .select("vehicle_id, odometer")
              .eq("organization_id", orgId)
              // Аннулированные показания (157) в ответ ассистента не идут: иначе на вопрос
              // «какой пробег у KEP-12» он уверенно назовёт стёртую опечатку.
              .is("voided_at", null)
              .order("id")
              .range(from, to),
          ),
        ]);
        // Топливо не прочиталось — это не «топлива нет»: нули выглядели бы как самая
        // экономная машина. Лучше ошибка инструмента, чем уверенный неверный ответ.
        if (!fuel.ok) return { ok: false, error: fuel.error };
        // Цена неизвестна (price_known = false) — не ноль, а отсутствие числа: в сумму такие позиции не входят,
        // их число отдаём отдельно. В сумме все неотменённые ремонты — как в статистике списка
        // (`getVehicleRepairStats`) и в досье (`repairSums`); доля открытых — отдельным полем, потому что
        // их суммы ещё меняются. Копейки — по строке запчасти, как на экране и в досье.
        const repairRows = repairs ?? [];
        const stageOf = new Map(repairRows.map((r) => [r.id, r.status as string]));
        const partsByRepair = new Map<string, number>();
        const unknownByRepair = new Map<string, number>();
        for (const p of parts ?? []) {
          if (!stageOf.has(p.repair_id)) continue; // отменённый или чужой ремонт
          if (p.price_known === false) {
            unknownByRepair.set(p.repair_id, (unknownByRepair.get(p.repair_id) ?? 0) + 1);
            continue;
          }
          // То же правило, что у экранов, досье и выгрузки (`@/lib/maintenance/calc`): строка — до центов.
          const line = partLineCost({ quantity: Number(p.quantity) || 0, unit_price: Number(p.unit_price) || 0, line_total: p.line_total == null ? null : Number(p.line_total) });
          partsByRepair.set(p.repair_id, cents((partsByRepair.get(p.repair_id) ?? 0) + line));
        }
        const costOf = (list: { id: string; labor_cost: unknown }[]) =>
          cents(list.reduce((sum, r) => sum + cents(Number(r.labor_cost) || 0) + (partsByRepair.get(r.id) ?? 0), 0));
        return {
          ok: true,
          json: vehicles
            .map((v) => {
              // Запрос уже без отменённых; фильтр здесь — чтобы определение не зависело от запроса.
              const vr = repairRows.filter((r) => r.vehicle_id === v.id && r.status !== "cancelled");
              const open = vr.filter((r) => r.status === "new" || r.status === "in_progress");
              const repairsCost = costOf(vr);
              const unknownPriceParts = vr.reduce((sum, r) => sum + (unknownByRepair.get(r.id) ?? 0), 0);
              const vFuel = fuel.byVehicle.get(v.id) ?? [];
              // Литры — только основного топлива машины: AdBlue в той же сумме исказил бы
              // картину. Сумма — по всем продуктам: это деньги на машину.
              const mainRows = vFuel.filter((r) => r.product === mainProductOf(v.fuel_type));
              const fuelLiters = round(mainRows.reduce((s, r) => s + r.liters, 0), 2);
              const priced = vFuel.filter((r) => r.netAmount != null);
              const fuelNetAmount =
                priced.length > 0 ? round(priced.reduce((s, r) => s + (r.netAmount ?? 0), 0), 2) : null;
              // Расход — ТЕМ ЖЕ правилом, что итог досье (`fuelConsumption`): только месяцы с
              // пробегом, литры — те, что стоят за расходом месяца. Делить все литры на размах
              // всего журнала нельзя: у машины с журналом за три года и выписками за два месяца
              // вышло бы «0,4 л/100 км» — уверенно и неверно.
              const consumption = fuelConsumption(
                mainRows.map((r) => ({
                  period_month: `${r.month}-01`, product: r.product, odometer: null,
                  liters: r.liters, km: r.km, per100: r.per100, source: r.source,
                })),
                { from: null, to: null },
              );
              // Пробег — ТОЛЬКО по журналу одометра. Раньше сюда подмешивались числа из
              // месячных строк топлива и `vehicles.current_odometer`: три хранилища в
              // одной разности, и расхождение любого из них молча искажало цену
              // километра — то есть ответ на вопрос «какая машина убыточна».
              // Одна точка → пробег неизвестен; выдумывать разность не из чего.
              const readings = (odo ?? [])
                .filter((o) => o.vehicle_id === v.id)
                .map((o) => Number(o.odometer))
                .filter((n) => Number.isFinite(n) && n > 0);
              const kmTracked =
                readings.length >= 2 ? Math.max(...readings) - Math.min(...readings) : null;
              return {
                plate: v.plate_number,
                year: v.year,
                odometer: v.current_odometer,
                kmTracked,
                repairsCount: vr.length,
                openRepairs: open.length,
                repairsCost,
                openRepairsCost: costOf(open),
                unknownPriceParts,
                fuelLiters,
                fuelNetAmount,
                costPerKm:
                  kmTracked && kmTracked > 0
                    ? Math.round((repairsCost / kmTracked) * 100) / 100
                    : null,
                // Километры, на которых посчитан расход (месяцы с заправками и пробегом), —
                // не то же, что kmTracked.
                fuelKm: consumption.km > 0 ? Math.round(consumption.km) : null,
                fuelPer100km: consumption.per100 == null ? null : round(consumption.per100, 1),
              };
            })
            .slice(0, MAX_ROWS),
        };
      }
      case "guide_lookup":
        // Справочник — статичный индекс в памяти, базы не касаемся.
        return { ok: true, json: lookupGuide(input) };
      case "list_reminders": {
        // Та же лента, что у колокольчика и /reminders: маршрутизация по
        // ответственным, больничные — только тому, у кого есть на них право,
        // скрытое крестиком — скрыто. Раньше инструмент отдавал ленту всей
        // фирмы любому с правом на автопарк (ночной прогон 27.09, M7).
        if (!ctx?.viewer) return { ok: false, error: "no_session" };
        const { reminders: rows } = await routedReminders(ctx.viewer);
        // Движок отдаёт подписи частями (ключ словаря, день) — собираем их на
        // языке собеседника, иначе модель пересказывает немецкие строки и даты
        // вида 2026-09-17 человеку, который пишет ей по-русски.
        const locale: Locale = ctx?.locale ?? "de";
        return {
          ok: true,
          json: rows.slice(0, MAX_ROWS).map((r) => ({
            category: r.category,
            title: reminderTitle(r, locale),
            detail: reminderDetail(r, locale),
            severity: r.severity,
          })),
        };
      }
      case "list_leaves": {
        // Текущие и будущие отсутствия; прошедшие не тянем — контекст маленький.
        // «Сегодня» — по поясу фирмы: ночью по Берлину UTC-дата была бы вчерашней.
        const today = todayIn(ctx?.viewer?.organization?.timezone || DEFAULT_TIMEZONE);
        const { data } = await supabase
          .from("leaves")
          .select("leave_type, starts_on, ends_on, status, employee:employees(full_name)")
          .eq("organization_id", orgId)
          .gte("ends_on", today)
          .order("starts_on")
          .limit(MAX_ROWS);
        return {
          ok: true,
          json: (data ?? []).map((l) => ({
            employee:
              (l.employee as unknown as { full_name: string } | null)?.full_name ?? "—",
            type: l.leave_type,
            from: l.starts_on,
            to: l.ends_on,
            status: l.status,
            current: l.starts_on <= today,
          })),
        };
      }
      case "marktzugang_summary": {
        // Те же трекеры, что у /marktzugang (trackers.ts) — иначе цифры разойдутся.
        // Реестр — у компании (209); общего процента нет (ТЗ v2 § 13).
        const companyId = ctx?.viewer?.organization?.parent_id ?? orgId;
        const today = todayIn(ctx?.viewer?.organization?.timezone ?? DEFAULT_TIMEZONE);
        const state = await getMaState(companyId, today);
        const nameOf = (code: string) => state.catalog.docTypes.get(code)?.name_de ?? code;
        return {
          ok: true,
          json: {
            registration: {
              status: state.registration.status,
              provisional_until: state.registration.until,
              route: state.facts.route,
              stammnummer: state.profile?.bnetza_stammnummer ?? "",
            },
            trackers: state.trackers.map((tr) => ({
              list: listShortName(tr.list.code),
              counts: tr.counts,
              refresh_for_pq_check: tr.refreshForCheck,
              items: tr.items.flatMap((item) =>
                item.rows.map((row) => {
                  const type = state.catalog.docTypes.get(row.docType);
                  return {
                    document: item.docTypes.map(nameOf).join(" / "),
                    instance: type ? instanceLabel(type.instance_kind, row.instanceKey, state.catalog, state.directors) : "",
                    state: row.state,
                    valid_until_for_list: row.expiresOn,
                  };
                }),
              ),
            })),
            expiring_60_days: expiringWithin(state.trackers, 60).map((e) => ({
              document: nameOf(e.docType),
              until: e.expiresOn,
              lists: e.lists.map(listShortName),
            })),
            unconfirmed_documents: state.documents.filter((d) => d.status === "needs_confirmation").length,
          },
        };
      }
      case "compliance_reference": {
        return { ok: true, json: { text: COMPLIANCE_REFERENCE } };
      }
      default:
        return { ok: false, error: `unknown_tool ${name}` };
    }
  } catch (e) {
    // Сырое сообщение исключения (из ридеров таблиц) может нести текст базы со значением — модели отдаём фиксированное.
    console.error("[assistant read tool]", name, e instanceof Error ? e.name : typeof e, (e as { code?: string } | null)?.code ?? "");
    return { ok: false, error: "tool_failed" };
  }
}


/** Разобранное число из ввода модели: ключа нет / разобрано / ключ есть, но смысл неоднозначен. */
export type ParsedNumber = { kind: "absent" } | { kind: "ok"; value: number } | { kind: "bad" };

/**
 * Число из ввода модели. Число — как есть. Строка — в привычных человеческих видах:
 * «12500», «12 500», «1 200,50», «1200.50», «1.200,50», «1,200.50»; хвост «€»/«EUR»/«km» отбрасывается.
 * Неоднозначное («1.200», «12,500» — тысячи или дробь?), с минусом и мусор — «bad»: молча терять
 * продиктованную сумму нельзя, поэтому «ключ есть, но не разобран» отличается от «ключа нет».
 */
export function parseHumanNumber(v: unknown): ParsedNumber {
  if (v === undefined || v === null) return { kind: "absent" };
  if (typeof v === "number") return Number.isFinite(v) ? { kind: "ok", value: v } : { kind: "bad" };
  if (typeof v !== "string") return { kind: "bad" };
  const raw = v.trim().replace(/\s*(€|eur|euro|евро|km|км)\.?$/i, "").trim();
  if (raw === "") return v.trim() === "" ? { kind: "absent" } : { kind: "bad" };
  const SP = "[ \\u00a0\\u202f]";
  let norm: string | null = null;
  if (/^\d+$/.test(raw)) norm = raw;
  else if (/^\d+[.,]\d{1,2}$/.test(raw)) norm = raw.replace(",", ".");
  else if (new RegExp(`^\\d{1,3}(${SP}\\d{3})+([.,]\\d{1,2})?$`).test(raw)) {
    norm = raw.replace(new RegExp(SP, "g"), "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(raw)) norm = raw.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(raw)) norm = raw.replace(/,/g, "");
  if (norm === null) return { kind: "bad" };
  const n = Number(norm);
  return Number.isFinite(n) ? { kind: "ok", value: n } : { kind: "bad" };
}

/** Ответ модели на «ключ есть, но разобрать нельзя»: текст, по которому она может исправиться. */
function invalidField(field: string, hint: string): { ok: false; error: string } {
  return { ok: false, error: `invalid_payload: ${field} — ${hint}` };
}

type FieldRead<T> = { ok: true; value: T | null } | { ok: false; error: string };

/** Пробег: целое неотрицательное число километров. */
function readKm(input: Record<string, unknown>, field: string): FieldRead<number> {
  const p = parseHumanNumber(input[field]);
  if (p.kind === "absent") return { ok: true, value: null };
  if (p.kind === "bad" || p.value < 0 || !Number.isInteger(p.value)) {
    return invalidField(field, "ожидается целое число километров, например 84210 или 84 210");
  }
  return { ok: true, value: p.value };
}

/**
 * Дата YYYY-MM-DD: ключа нет — null; есть, но формат другой, день несуществующий (2026-02-31) или позже
 * «сегодня» организации (если оно передано и `notAfter`) — ошибка сразу, а не отказ после подтверждения.
 */
function readDate(
  input: Record<string, unknown>,
  field: string,
  opts: { today?: string; notAfter?: boolean } = {},
): FieldRead<string> {
  const v = input[field];
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) return { ok: true, value: null };
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) {
    return invalidField(field, "ожидается дата в формате YYYY-MM-DD");
  }
  const d = v.trim();
  const parsed = new Date(`${d}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== d) {
    return invalidField(field, `${d} — такого дня в календаре нет`);
  }
  if (opts.notAfter && opts.today && d > opts.today) {
    return invalidField(field, `${d} в будущем; сегодня у организации ${opts.today}, дата работы не может быть позже`);
  }
  return { ok: true, value: d };
}

/** Флаг: true/false, "true"/"false", «да»/«нет», yes/no, 1/0. Другое — ошибка, а не молчаливое «нет». */
function readBool(input: Record<string, unknown>, field: string): FieldRead<boolean> {
  const v = input[field];
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) return { ok: true, value: null };
  if (typeof v === "boolean") return { ok: true, value: v };
  if (v === 1 || v === 0) return { ok: true, value: v === 1 };
  if (typeof v === "string") {
    const w = v.trim().toLowerCase();
    if (["true", "да", "yes", "1", "ja"].includes(w)) return { ok: true, value: true };
    if (["false", "нет", "no", "0", "nein"].includes(w)) return { ok: true, value: false };
  }
  return invalidField(field, "ожидается true или false (допустимо «да»/«нет»)");
}

/**
 * Отказы шлюза ai.run_query (249) — постоянные строки без значений строк; идут дословно.
 * `ai_data_error` и `ai_query_failed` сюда НЕ входят: это обёртки ошибок выполнения, см. ниже.
 */
const GATE_MESSAGES = new Set([
  "not_a_member",
  // 288: ИИ выключен у фирмы или запрещён человеку. Приложение проверяет это раньше, сюда
  // доходит только гонка (админ выключил ИИ посреди разговора) и прямой вызов функции.
  "ai_disabled",
  "not_select",
  "multiple_statements",
  "too_long",
  "forbidden_keyword",
  "unknown_relation",
  "query_changed_settings",
  "ai_org_not_set",
]);

/**
 * Подсказка к отказу базы `forbidden_keyword`: шлюз 249 отвечает этим словом и на запретное слово,
 * и на любую двойную кавычку или знак $ в тексте запроса. Свою проверку символов (`checkQuery`)
 * запрос проходит раньше, так что сюда он попадает редко — но голое слово модели ничего не говорит.
 * Текст постоянный и начинается с кода отказа: в журнале `ai_query_log` его по-прежнему видно.
 */
const FORBIDDEN_KEYWORD_HINT =
  "forbidden_keyword: база отклонила запрос — в тексте запрещённое слово или символ. Только чтение " +
  "(select / with) по витринам ai.*; не используй двойные кавычки и знак $ — псевдонимы латиницей в " +
  "snake_case без кавычек, строки в одинарных кавычках.";

/** Ключи прав: модули приложения и спец-ключи `ModuleAccess`. Закрытый список. */
const GATE_MODULES = new Set<string>([...MODULE_KEYS, "admin", "ai", "ai_usage"]);

/**
 * Модуль из отказа базы `module_forbidden:<модуль>` — или null. Хелпер базы печатает свой АРГУМЕНТ,
 * а аргумент может подставить сам запрос: значение чужой строки, перекодированное в строчные буквы,
 * вышло бы наружу как «модуль». Поэтому шаблона `[a-z_]+` мало — принимается только настоящий
 * ключ права; всё остальное с этим префиксом идёт общим текстом, как любая незнакомая ошибка.
 */
function forbiddenModule(message: string): string | null {
  const m = /^module_forbidden:([a-z_]+)$/.exec(message);
  return m && GATE_MODULES.has(m[1]) ? m[1] : null;
}

/** Постоянный текст, которым база заменяет ошибку ВЫПОЛНЕНИЯ запроса, сохраняя её SQLSTATE. */
const RUNTIME_WRAPPERS = new Set(["ai_data_error", "ai_query_failed"]);

/**
 * Коды класса 42, у которых сообщение МОЖЕТ пойти дословно — если пройдёт сверку с текстом запроса
 * (`class42IsFromQuery`). Сам код ничего не гарантирует: те же коды поднимает и выполнение
 * (`значение::regtype` → 42601, `значение::regproc` → 42883, `значение::regclass` → 42P01).
 */
const QUERY_CHECKED_CODES = new Set([
  "42P01", // undefined table
  "42704", // undefined object
  "42601", // syntax error
  "42703", // undefined column
  "42883", // undefined function / operator
  "42804", // datatype mismatch
  "42846", // cannot coerce
  "42P02", // undefined parameter
  "42P10", // invalid column reference
  "42803", // grouping error
  "42P20", // windowing error
  "42702", // ambiguous column
  "42712", // duplicate alias
  "42725", // ambiguous function
]);

/**
 * Сообщения класса 42 БЕЗ кавычек, которые пишет планировщик: постоянный английский текст и
 * переменные части (группы). Каждое слово переменной части сверяется с запросом или со словарём
 * имён типов — см. `class42IsFromQuery`. Сообщение не из списка наружу не идёт.
 */
const UNQUOTED_PLANNING_FAMILIES: RegExp[] = [
  /^syntax error at end of input$/,
  /^operator does not exist: (.+)$/,
  /^function (.+) does not exist$/,
  /^argument of (.+) must be type (.+), not type (.+)$/,
  /^cannot cast type (.+) to (.+)$/,
  /^(.+) types (.+) and (.+) cannot be matched$/,
  /^each (.+) query must have the same number of columns$/,
  /^aggregate functions are not allowed in (.+)$/,
  /^window functions are not allowed in (.+)$/,
  /^aggregate function calls cannot be nested$/,
  /^subquery must return only one column$/,
];

/** Слова, из которых база складывает имена встроенных типов в сообщениях планировщика. */
const TYPE_WORDS = new Set(
  (
    "unknown record void integer bigint smallint numeric real double precision boolean text character varying " +
    "name bytea date time timestamp with without zone interval uuid json jsonb inet oid anyelement anyarray"
  ).split(" "),
);

/** Длиннее — семействами не разбираем (см. `class42IsFromQuery`). */
const MAX_FAMILY_MESSAGE = 300;

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/**
 * Кусок стоит в тексте запроса (оба — в нижнем регистре). Если край куска — буква или цифра,
 * рядом в запросе не должно быть буквы или цифры: «mark» внутри «remarks» не считается.
 */
function occursInQuery(haystack: string, needle: string): boolean {
  if (!needle) return false;
  const guardStart = WORD_CHAR.test(needle[0]);
  const guardEnd = WORD_CHAR.test(needle[needle.length - 1]);
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    const before = haystack[at - 1] ?? "";
    const after = haystack[at + needle.length] ?? "";
    if ((!guardStart || !WORD_CHAR.test(before)) && (!guardEnd || !WORD_CHAR.test(after))) return true;
  }
  return false;
}

/**
 * Можно ли вернуть сообщение класса 42 дословно. Правило одно для всех кодов: всё переменное в
 * сообщении уже стоит в тексте запроса, то есть автору возвращается только им же набранное.
 *  - Есть кавычки — проверяется ВСЁ от первой кавычки до последней, одним куском. Не по парам:
 *    значение с кавычкой внутри (`a" СЕКРЕТ "b`) иначе пронесло бы середину. Цена — сообщения с
 *    двумя именами (`column "x" of relation "y"`) закрыты.
 *  - Кавычек нет — только семейства из `UNQUOTED_PLANNING_FAMILIES`, и каждое слово переменной
 *    части есть в запросе или в словаре имён типов (`значение::regoper` даёт
 *    `operator does not exist: <значение>` без кавычек).
 * Регистр не учитываем: идентификатор без кавычек база приводит к нижнему.
 */
function class42IsFromQuery(message: string, sql: string): boolean {
  if (!sql) return false;
  const haystack = sql.toLowerCase();
  const first = message.indexOf('"');
  if (first !== -1) {
    const last = message.lastIndexOf('"');
    return last > first && occursInQuery(haystack, message.slice(first + 1, last).toLowerCase());
  }
  // Семейства с несколькими `(.+)` на несовпавшей строке перебираются за кубическое время:
  // 4 200 знаков — 0,2 с, 8 400 — 1,8 с, дальше минуты. Сообщение планировщика о типах и функциях
  // длиннее пары строк не бывает; длинное — не подсказка, а чужой текст. Отказ → общий текст.
  if (message.length > MAX_FAMILY_MESSAGE) return false;
  for (const family of UNQUOTED_PLANNING_FAMILIES) {
    const m = family.exec(message);
    if (!m) continue;
    return m
      .slice(1)
      .flatMap((part) => part.toLowerCase().split(/[\s,()[\]]+/))
      .filter(Boolean)
      .every((chunk) => TYPE_WORDS.has(chunk) || occursInQuery(haystack, chunk));
  }
  return false;
}

/**
 * Текст ошибки запроса — для модели, журнала `ai_query_log` и серверного лога. ЗАКРЫТ ПО УМОЛЧАНИЮ.
 *
 * Зачем: ошибка базы может цитировать ЗНАЧЕНИЕ строки (`invalid input syntax for type integer: "…"`,
 * `relation "…" does not exist` от `значение::regclass`), а витрины не все security_barrier — значение
 * может быть из строки ЧУЖОЙ организации. Это канал утечки между фирмами.
 *
 * Две фазы:
 *  - ПЛАНИРОВАНИЕ (нет колонки, синтаксис, несовпадение типов) цитирует текст самого автора и
 *    имена из каталога — по нему модель переписывает запрос;
 *  - ВЫПОЛНЕНИЕ видит строки. База (249) заменяет такие ошибки постоянным текстом `ai_data_error` /
 *    `ai_query_failed` с ИСХОДНЫМ SQLSTATE. Эти слова наружу не выходят никогда: текст выбирается по
 *    коду (22… → подсказка по подклассу, 57014 → таймаут, любой другой, включая класс 42, → общий).
 *
 * Порядок проверок — часть защиты:
 *  1. обёртки выполнения — только по SQLSTATE (раньше `ai_data_error` стоял в списке шлюза и уходил
 *     голым словом: код и подсказки «nullif», «проверь приведение» терялись);
 *  2. отказы шлюза и `module_forbidden:<модуль>` — дословно (их код 42501, поэтому до ветки класса 42);
 *     модуль — только настоящий ключ права (`forbiddenModule`), иначе это канал для значения строки;
 *  3. класс 22 и 57014 — постоянные тексты, даже если база прислала сырое сообщение;
 *  4. класс 42 НЕ считается безопасным по коду: фазу по SQLSTATE не различить. Приведение ЗНАЧЕНИЯ
 *     строки во время выполнения поднимает те же коды, что и планировщик: `::regclass` → 42P01,
 *     `::regtype` → 42601 `invalid type name "<значение>"` и 42704, `::regproc` / `::regoper` → 42883.
 *     Правило — сверка с текстом запроса (`class42IsFromQuery`): дословно идёт только то сообщение,
 *     в котором всё переменное уже набрано автором; чего в запросе нет — пришло из данных.
 *     После 249 ошибки выполнения приходят обёрнутыми (п. 1) и до этой ветки не доходят; сверка —
 *     страховка на время до применения миграции в облаке и на случай, если обёртка что-то пропустит;
 *  5. всё прочее (23… с DETAIL, 42501, прочие 42…, P0…, неизвестный код, нет кода) — общий текст.
 *
 * `sql` — текст запроса, как его прислал автор; без него весь класс 42 закрыт.
 */
export function sqlErrorForModel(error: { message: string; code?: string | null }, sql = ""): string {
  const code = error.code ?? "";
  const state = code ? ` (SQLSTATE ${code})` : "";
  const generic = `Запрос не выполнен${state}. Упрости запрос или проверь типы.`;
  const wrapped = RUNTIME_WRAPPERS.has(error.message);

  // 2. Отказы шлюза — постоянные строки. У `forbidden_keyword` к слову добавлена постоянная же
  //    подсказка; сравнение — точное, сообщение с хвостом идёт дальше общим порядком.
  if (!wrapped && error.message === "forbidden_keyword") return FORBIDDEN_KEYWORD_HINT;
  if (!wrapped && (forbiddenModule(error.message) !== null || GATE_MESSAGES.has(error.message))) {
    return error.message;
  }
  // 1, 3. Класс 22 (data exception): тексты по подклассам, без значений.
  if (code === "22012") return `Деление на ноль в запросе${state}. Защити делитель: nullif(x, 0).`;
  if (code === "22003" || code === "22008") {
    return `Переполнение числа или даты в запросе${state}. Проверь диапазоны значений и приведение типов.`;
  }
  if (code.startsWith("22")) return `Ошибка преобразования данных в запросе${state}. Проверь приведение типов и сравнения.`;
  // 1, 3. Таймаут.
  if (code === "57014") return `Запрос выполнялся слишком долго${state}. Сузь выборку: фильтр, период, limit.`;
  // 1. Обёртка выполнения с любым другим кодом (в том числе класса 42) — общий текст.
  if (wrapped) return generic;
  // 4. Класс 42: дословно только то, что сверено с текстом запроса.
  if (QUERY_CHECKED_CODES.has(code) && class42IsFromQuery(error.message, sql)) return error.message;
  // 5. Закрыто.
  return generic;
}

type ProposalResult =
  | { ok: true; proposal: Omit<AssistantProposal, "id"> }
  | { ok: false; error: string };

type ComplaintCtx = {
  orgId: string;
  locale: Locale;
  timeZone: string;
  /** Имя водителя, которое назвал человек в чате; только тогда источник «вручную». */
  namedDriver?: string | null;
};

/**
 * Карточка «внести жалобу» — общая для чата и фото бумаги. Всё через функции базы для
 * claims (258), а не таблицы employees/tours: у сотрудника только с «Рекламациями» прямое
 * чтение даёт пусто. Тур — снимок номера с бумаги: запись свяжет его с существующим туром
 * сама (addComplaint), новых туров жалоба не заводит — поэтому без «(новый)». Водитель —
 * названный человеком (источник «вручную») или определённый как в форме (resolveDriverServer:
 * день доставки, иначе поступления; оба номера заказчика) с его источником и «проверить».
 * Та же задача заказчика уже заведена — предупреждение и ссылка ещё до записи.
 */
async function complaintProposal(input: Partial<ComplaintInput>, ctx: ComplaintCtx): Promise<ProposalResult> {
  const L = (k: string) => t(ctx.locale, k);
  const parcelNumber = (input.parcelNumber ?? "").replace(/\s/g, "");
  const occurredOn = input.occurredOn ?? "";
  const kind = input.kind ?? "";
  const description = (input.description ?? "").trim();
  const value = typeof input.value === "number" && Number.isFinite(input.value) ? input.value : -1;
  if (
    !parcelNumber ||
    !/^\d{4}-\d{2}-\d{2}$/.test(occurredOn) ||
    !(COMPLAINT_KINDS as readonly string[]).includes(kind) ||
    !description ||
    value < 0
  ) {
    return { ok: false, error: "invalid_payload" };
  }

  const deliveredLocal = typeof input.deliveredAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.deliveredAt)
    ? input.deliveredAt
    : null;
  const deliveredIso = deliveredLocal ? localToUtcIso(deliveredLocal, ctx.timeZone) : null;
  const on = deliveredIso ? dateIn(deliveredIso, ctx.timeZone) : occurredOn;
  const tourNumbers = [input.clientTourNo, input.clientVehicleNo].filter((n): n is string => Boolean(n && n.trim()));

  let driver: { id: string; name: string; source: string; check: boolean; byReceived: boolean } | null = null;
  if (ctx.namedDriver) {
    // Названное имя — среди людей для жалоб на дату (уволенные тоже); неоднозначное не гадаем.
    const needle = ctx.namedDriver.trim().toLowerCase();
    const hits = (await getComplaintPeople(ctx.orgId, on).catch(() => [])).filter((p) =>
      p.full_name.toLowerCase().includes(needle),
    );
    if (hits.length === 1) {
      driver = { id: hits[0].id, name: hits[0].full_name, source: "manual", check: false, byReceived: false };
    }
  } else if (tourNumbers.length || input.clientDriverName) {
    const r = await resolveDriverServer(
      ctx.orgId,
      { deliveredAt: deliveredIso, receivedOn: occurredOn, tourNumbers, clientName: input.clientDriverName },
      ctx.timeZone,
    ).catch(() => null);
    if (r?.driverId && r.source) {
      const name =
        r.candidates.find((c) => c.employeeId === r.driverId)?.fullName ??
        (await getComplaintPeopleNames(ctx.orgId, [r.driverId]).catch(() => new Map<string, string>())).get(r.driverId) ??
        "";
      driver = { id: r.driverId, name, source: r.source, check: r.needsCheck || !deliveredIso, byReceived: !deliveredIso };
    }
  }

  let existingTask: string | null = null;
  const key = input.clientTaskNo ? taskKey(input.clientTaskNo) : "";
  if (key) {
    const supabase = await createClient();
    const { data } = await supabase
      .from("complaints")
      .select("id")
      .eq("organization_id", ctx.orgId)
      .eq("client_task_key", key)
      .limit(1)
      .maybeSingle();
    existingTask = (data as { id: string } | null)?.id ?? null;
  }

  const comment = input.comment ?? "";
  const driverText = driver
    ? [driver.name || "—", L(`cdrvsrc_${driver.source}`), driver.check ? L("cformDriverCheck") : ""].filter(Boolean).join(" · ")
    : null;
  return {
    ok: true,
    proposal: {
      action: "add_complaint",
      fields: [
        { label: L("assistParcel"), value: parcelNumber },
        ...(input.clientTaskNo ? [{ label: L("cformTaskNo"), value: input.clientTaskNo }] : []),
        ...(existingTask ? [{ label: L("assistAttention"), value: L("cbatchTaskExists") }] : []),
        { label: L("assistDate"), value: occurredOn },
        { label: L("assistType"), value: kindLabel(kind as ComplaintKind, ctx.locale) },
        ...(input.carrierReason ? [{ label: L("cformReason"), value: input.carrierReason }] : []),
        { label: L("assistWork"), value: description },
        { label: L("assistCost"), value: `${value} €` },
        ...(input.documentDueAt ? [{ label: L("cformDueDoc"), value: input.documentDueAt.replace("T", " ") }] : []),
        ...(deliveredLocal ? [{ label: L("cformDeliveredAt"), value: deliveredLocal.replace("T", " ") }] : []),
        ...(input.clientTourNo ? [{ label: L("tour"), value: input.clientTourNo }] : []),
        ...(input.clientVehicleNo && input.clientVehicleNo !== input.clientTourNo
          ? [{ label: L("cformVehicleNo"), value: input.clientVehicleNo }]
          : []),
        ...(driverText ? [{ label: L("assistEmployee"), value: driverText }] : []),
        ...(comment ? [{ label: L("notes"), value: comment }] : []),
      ],
      payload: {
        ...input,
        parcelNumber,
        occurredOn,
        kind,
        description,
        value,
        comment,
        driverId: driver?.id ?? null,
        ...(driver ? { driverSource: driver.source, driverByReceivedDate: driver.byReceived } : {}),
      },
      ...(existingTask ? { link: { href: `/complaints/${existingTask}`, label: L("cbatchOpenExisting") } } : {}),
    },
  };
}

/**
 * Фото/скан бумаги заказчика → карточка. Поля — тем же `toComplaintInput`, что у пакетного экрана
 * (тип по таблице причин, Fälligkeit, Zugestellt, номера заказчика, флаги, события): чат и пакет
 * пишут одно и то же. Водителя с бумаги (это имя у заказчика, не наш человек) не считаем
 * «названным»: он идёт в определение как clientName.
 */
export async function buildComplaintPhotoProposal(
  extraction: ComplaintExtraction,
  orgId: string,
  locale: Locale,
  timeZone: string,
): Promise<ProposalResult> {
  return complaintProposal(toComplaintInput(extraction, todayIn(timeZone)), { orgId, locale, timeZone });
}

/** propose_*: валидация сущностей + локализованная карточка. Ничего не пишет. */
export async function buildProposal(
  name: string,
  input: Record<string, unknown>,
  orgId: string,
  locale: Locale,
  /** «Сегодня» организации (YYYY-MM-DD): без него дату работы «не из будущего» проверит только действие. */
  today?: string,
  /** Пояс организации: день доставки и событий журнала тура при определении водителя жалобы. */
  timeZone?: string,
): Promise<ProposalResult> {
  const L = (k: string) => t(locale, k);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const day = (v: unknown) => {
    const s = str(v);
    return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  };

  const needsVehicle = [
    "propose_add_inspection",
    "propose_record_odometer",
    "propose_create_vehicle_task",
    "propose_add_repair",
    "propose_record_done_work",
    "propose_report_breakdown",
    "propose_start_repair",
    "propose_complete_repair",
    "propose_set_task_status",
    "propose_add_vehicle_document",
  ].includes(name);
  let vehicle: Awaited<ReturnType<typeof resolveVehicle>> = null;
  if (needsVehicle) {
    vehicle = await resolveVehicle(orgId, String(input.vehicle ?? ""));
    if (!vehicle) return { ok: false, error: "vehicle_not_found" };
  }
  const vehicleField = vehicle
    ? [{ label: L("assistVehicle"), value: vehicle.plate_number }]
    : [];

  switch (name) {
    case "propose_add_inspection": {
      const inspectedOn = day(input.inspectedOn);
      if (!inspectedOn) return { ok: false, error: "invalid_date" };
      const equipment =
        typeof input.equipment === "object" && input.equipment !== null
          ? (input.equipment as Record<string, boolean>)
          : {};
      return {
        ok: true,
        proposal: {
          action: "add_inspection",
          fields: [
            ...vehicleField,
            { label: L("assistDate"), value: inspectedOn },
            ...(num(input.odometer) != null
              ? [{ label: L("assistOdometer"), value: `${input.odometer} km` }]
              : []),
            ...(num(input.condition) != null
              ? [{ label: L("assistCondition"), value: `${input.condition}/10` }]
              : []),
            ...(str(input.notes) ? [{ label: L("notes"), value: String(input.notes) }] : []),
          ],
          payload: {
            vehicleId: vehicle!.id,
            inspectedOn,
            odometer: num(input.odometer),
            condition: num(input.condition),
            equipment,
            notes: str(input.notes) ?? "",
          },
        },
      };
    }
    case "propose_record_odometer": {
      const odometer = num(input.odometer);
      if (odometer == null || odometer < 0) return { ok: false, error: "invalid_payload" };
      return {
        ok: true,
        proposal: {
          action: "record_odometer",
          fields: [...vehicleField, { label: L("assistOdometer"), value: `${odometer} km` }],
          payload: { vehicleId: vehicle!.id, odometer, comment: str(input.comment) ?? "" },
        },
      };
    }
    case "propose_create_vehicle_task": {
      const title = str(input.title);
      const taskType = str(input.taskType);
      const allowed = ["tires", "prepare_sale", "cleaning", "inspection_prep", "document", "other"];
      if (!title || !taskType || !allowed.includes(taskType)) {
        return { ok: false, error: "invalid_payload" };
      }
      // Кому уйдёт (271): исполнителя карточка не выбирает — задача уходит обоим
      // ответственным за автопарк (активным и с правом), никого — без исполнителя.
      // Сбой чтения ответственных — отказ карточки, а не «без исполнителя».
      let assigneeIds: string[];
      let members: Awaited<ReturnType<typeof getMembers>>;
      try {
        [assigneeIds, members] = await Promise.all([fleetTaskAssignees(await createClient(), orgId), getMembers(orgId)]);
      } catch {
        return { ok: false, error: "read_failed" };
      }
      const nameById = new Map(members.map((m) => [m.id, m.fullName]));
      const assigneeNames = assigneeIds.map((id) => nameById.get(id) ?? "").filter(Boolean);
      return {
        ok: true,
        proposal: {
          action: "create_vehicle_task",
          fields: [
            ...vehicleField,
            { label: L("assistTask"), value: title },
            ...(day(input.dueDate) ? [{ label: L("assistDue"), value: String(input.dueDate) }] : []),
            {
              label: L("assistTaskAssignees"),
              value: assigneeNames.length ? assigneeNames.join(", ") : L("assistTaskNoAssignee"),
            },
          ],
          payload: {
            vehicleId: vehicle!.id,
            title,
            taskType,
            description: str(input.description) ?? "",
            dueDate: day(input.dueDate),
          },
        },
      };
    }
    case "propose_add_repair": {
      const od = readKm(input, "odometer");
      if (!od.ok) return od;
      const description = str(input.description);
      if (od.value == null) return invalidField("odometer", "обязателен: целое число километров");
      if (!description) return invalidField("description", "обязательно: что случилось");
      // Причина (263): одна из четырёх; не названа или чужая — «Ремонт», карточка её покажет.
      const cause = isRepairCause(input.cause) ? input.cause : "breakdown";
      // Пробег ниже текущего пробега машины база отвергает (`repair_odometer_below_current`, 248,
      // repair_create) — уже после того, как человек нажал кнопку на карточке. Машина загружена,
      // поэтому говорим сразу и с числами: модель переспросит пробег.
      const currentOdometer = Number(vehicle!.current_odometer ?? 0);
      if (od.value < currentOdometer) {
        return invalidField(
          "odometer",
          `пробег ${od.value} км ниже текущего пробега машины (${currentOdometer} км); ` +
            "новый ремонт заводится с пробегом не ниже текущего — уточни пробег у человека",
        );
      }
      // Второй открытый ремонт завести можно, но человек должен это видеть — как в форме (repairOpenExists).
      const alreadyOpen = await hasOpenRepair(vehicle!.id);
      return {
        ok: true,
        proposal: {
          action: "add_repair",
          fields: [
            ...vehicleField,
            { label: L("assistWork"), value: description },
            { label: L("repairCause"), value: L(REPAIR_CAUSE_KEY[cause]) },
            { label: L("assistOdometer"), value: `${od.value} km` },
            { label: L("assistEffect"), value: L("assistWillBreak") },
            ...(alreadyOpen ? [{ label: L("assistAttention"), value: L("repairOpenExists") }] : []),
          ],
          payload: { vehicleId: vehicle!.id, odometer: od.value, description, cause },
        },
      };
    }
    case "propose_record_done_work": {
      const occurred = readDate(input, "occurredOn", { today, notAfter: true });
      if (!occurred.ok) return occurred;
      const warrantyFlag = readBool(input, "underWarranty");
      if (!warrantyFlag.ok) return warrantyFlag;
      const resetFlag = readBool(input, "resetCounter");
      if (!resetFlag.ok) return resetFlag;
      const underWarranty = warrantyFlag.value;
      const resetCounter = resetFlag.value;
      const od = readKm(input, "odometer");
      if (!od.ok) return od;
      const until = readDate(input, "workWarrantyUntil");
      if (!until.ok) return until;
      const description = str(input.description);
      if (!occurred.value) return invalidField("occurredOn", "обязательна: дата работы YYYY-MM-DD");
      if (od.value == null) return invalidField("odometer", "обязателен: пробег на момент работы, целое число километров");
      if (!description) return invalidField("description", "обязательно: что сделано");
      // Причина обязательна (264), как в форме: не названа или чужая — переспросить, не подставлять.
      if (!isRepairCause(input.cause)) {
        return invalidField("cause", "обязательна: breakdown (ремонт), maintenance (обслуживание), wear (износ) или accident (авария) — спроси человека");
      }
      const cause = input.cause;
      const occurredOn = occurred.value;
      const odometer = od.value;
      const workWarrantyUntil = until.value;
      const serviceName = str(input.serviceName);
      const invoiceNumber = str(input.invoiceNumber);
      return {
        ok: true,
        proposal: {
          action: "record_done_work",
          fields: [
            ...vehicleField,
            { label: L("assistWork"), value: description },
            { label: L("repairCause"), value: L(REPAIR_CAUSE_KEY[cause]) },
            { label: L("assistDate"), value: occurredOn },
            { label: L("assistOdometer"), value: `${odometer} km` },
            ...(serviceName ? [{ label: L("assistService"), value: serviceName }] : []),
            ...(invoiceNumber ? [{ label: L("repairInvoice"), value: invoiceNumber }] : []),
            ...(underWarranty === true ? [{ label: L("repairUnderWarrantyHint"), value: L("yes") }] : []),
            ...(workWarrantyUntil ? [{ label: L("repairWorkWarrantyUntil"), value: workWarrantyUntil }] : []),
            ...(resetCounter === true ? [{ label: L("repairResetCounter"), value: L("yes") }] : []),
            { label: L("assistEffect"), value: L("assistNoStatusChange") },
          ],
          payload: {
            vehicleId: vehicle!.id,
            occurredOn,
            odometer,
            description,
            cause,
            ...(serviceName ? { isExternal: true, serviceName } : {}),
            ...(invoiceNumber ? { invoiceNumber } : {}),
            ...(underWarranty === true ? { underWarranty: true } : {}),
            ...(workWarrantyUntil ? { workWarrantyUntil } : {}),
            ...(resetCounter === true ? { resetCounter: true } : {}),
            parts: [],
          },
        },
      };
    }
    case "propose_add_complaint": {
      // Чат: человек называет поля сам. Тот же сборщик, что у фото (buildComplaintPhotoProposal).
      const tourNumber = str(input.tourNumber);
      return complaintProposal(
        {
          parcelNumber: str(input.parcelNumber) ?? "",
          occurredOn: day(input.occurredOn) ?? "",
          kind: (str(input.kind) ?? "") as ComplaintKind,
          description: str(input.description) ?? "",
          value: num(input.value) ?? -1,
          comment: str(input.comment) ?? "",
          ...(tourNumber ? { clientTourNo: tourNumber } : {}),
        },
        { orgId, locale, timeZone: timeZone ?? DEFAULT_TIMEZONE, namedDriver: str(input.driver) },
      );
    }
    case "propose_add_warenschaden": {
      // Чат: бумага Auftraggeber пришла, человек называет поля. Запись — тот же addWarenschaden, что у формы
      // и пачки «Из файлов»: связь с жалобой, водитель и тур решает он сам по автопроверке.
      // Номер — как у действия (requireParcel): любой непустой, пробелы убраны.
      const parcel = (str(input.parcelNumber) ?? "").replace(/\s/g, "");
      if (!parcel) return { ok: false, error: "parcel_required" };
      const receivedOn = day(input.receivedOn) ?? today ?? todayIn(timeZone ?? DEFAULT_TIMEZONE);
      if (today && receivedOn > today) return { ok: false, error: "invalid_date: дата поступления в будущем" };
      const kind = input.kind === "damaged" ? "damaged" : "lost";
      const amount = num(input.amountEur);
      if (amount !== null && amount < 0) return { ok: false, error: "invalid_amount" };
      const clientClaimNo = str(input.clientClaimNo) ?? "";

      // Автопроверка — тем же previewWarenschadenLink, что под полем посылки в форме.
      // Он же держит гард записи (canEditModule claims): read-only подписка — отказ инструмента,
      // а не 500 всего ответа.
      let link: Awaited<ReturnType<typeof previewWarenschadenLink>>;
      try {
        link = await previewWarenschadenLink({ parcelNumbers: [parcel], kind });
      } catch (e) {
        return { ok: false, error: e instanceof Error && e.message ? e.message : "failed" };
      }
      if (link.tone === "other_depot") {
        return { ok: false, error: `warenschaden_other_depot: ${link.otherDepotName ?? ""}`.trim() };
      }
      let existing: string | null = null;
      const key = claimKeyOf(clientClaimNo);
      if (key) {
        const supabase = await createClient();
        const { data } = await supabase
          .from("warenschaden_claims")
          .select("id")
          .eq("organization_id", orgId)
          .eq("client_claim_key", key)
          .limit(1)
          .maybeSingle();
        existing = (data as { id: string } | null)?.id ?? null;
      }
      const notice = L(linkNoticeKey(link));
      const driver = link.complaint?.driverName ?? "";
      return {
        ok: true,
        proposal: {
          action: "add_warenschaden",
          fields: [
            { label: L("assistParcel"), value: parcel },
            ...(clientClaimNo ? [{ label: L("uhbClaimNo"), value: clientClaimNo }] : []),
            ...(existing ? [{ label: L("assistAttention"), value: L("errWarenschadenExists") }] : []),
            { label: L("uhbKindOnPaper"), value: L(`uhbKind_${kind}`) },
            ...(amount !== null ? [{ label: L("uhbAmount"), value: `${amount} €` }] : []),
            { label: L("uhbReceivedOn"), value: receivedOn },
            { label: L("uhbComplaint"), value: notice },
            ...(driver ? [{ label: L("assistEmployee"), value: driver }] : []),
          ],
          payload: {
            parcelNumber: parcel,
            receivedOn,
            kind,
            ...(amount !== null ? { amountEur: amount } : {}),
            ...(clientClaimNo ? { clientClaimNo } : {}),
          },
          ...(existing
            ? { link: { href: `/warenschaden/${existing}`, label: L("cbatchOpenExisting") } }
            : link.complaint
              ? { link: { href: `/complaints/${link.complaint.id}`, label: L("uhbComplaint") } }
              : {}),
        },
      };
    }
    case "propose_add_vehicle": {
      const plateNumber = str(input.plateNumber);
      const make = str(input.make);
      const model = str(input.model);
      if (!plateNumber || !make || !model) {
        return { ok: false, error: "invalid_payload" };
      }
      // Дубликат по госномеру — отказ до карточки. Номер парка выдаёт БД сама.
      const dup = await resolveVehicle(orgId, plateNumber);
      if (dup) return { ok: false, error: `vehicle_already_exists: ${dup.plate_number}` };
      const fuelType = ["diesel", "petrol", "electric"].includes(String(input.fuelType))
        ? (String(input.fuelType) as "diesel" | "petrol" | "electric")
        : "diesel";
      const vehicleClass = ["N1", "N2", "N3", "M1", "other"].includes(String(input.vehicleClass))
        ? String(input.vehicleClass)
        : "N1";
      const year = num(input.year);
      const odometer = num(input.odometer) ?? 0;
      return {
        ok: true,
        proposal: {
          action: "add_vehicle",
          fields: [
            { label: L("plateNumber"), value: plateNumber },
            { label: L("assistVehicle"), value: `${make} ${model}${year ? ` · ${year}` : ""}` },
            { label: L("fuelType"), value: `${fuelType} · ${vehicleClass}` },
            ...(odometer ? [{ label: L("assistOdometer"), value: `${odometer} km` }] : []),
          ],
          payload: {
            plate_number: plateNumber,
            vehicle_type: "van",
            vehicle_class: vehicleClass,
            make,
            model,
            year,
            current_odometer: odometer,
            // Точка отсчёта ТО = текущий пробег, чтобы новая машина не попадала
            // сразу в «просрочен сервис»; уточняется в карточке авто.
            last_service_odometer: odometer,
            service_interval_km: 15000,
            status: "active",
            fuel_type: fuelType,
            has_fire_extinguisher: false,
            has_cargo_net: false,
            has_blaue_mappe: false,
          },
        },
      };
    }
    case "propose_report_breakdown": {
      // Тонкий псевдоним propose_add_repair: один createRepair, без второго шага.
      const cause = input.reason === "accident" ? "accident" : "breakdown";
      const comment = str(input.comment);
      const description = comment ?? L(cause === "accident" ? "reasonAccident" : "reasonBreakdown");
      return {
        ok: true,
        proposal: {
          action: "report_breakdown",
          fields: [
            ...vehicleField,
            { label: L("assistType"), value: L(cause === "accident" ? "reasonAccident" : "reasonBreakdown") },
            ...(comment ? [{ label: L("assistWork"), value: comment }] : []),
            {
              label: L("assistOdometer"),
              value: `${Number(vehicle!.current_odometer ?? 0)} km · ${L("assistOdometerFromCard")}`,
            },
            { label: L("assistEffect"), value: L("assistWillBreak") },
          ],
          payload: {
            vehicleId: vehicle!.id,
            // Пробег ремонта = текущий пробег машины: человек сообщает о поломке, а не вносит замер.
            odometer: Number(vehicle!.current_odometer ?? 0),
            description,
            cause,
          },
        },
      };
    }
    case "propose_add_leave": {
      const emp = await resolveEmployee(orgId, String(input.employee ?? ""));
      if (!emp) return { ok: false, error: "employee_not_found" };
      if ("ambiguous" in emp) {
        return { ok: false, error: `employee_ambiguous: ${emp.ambiguous.join(", ")}` };
      }
      const startsOn = day(input.startsOn);
      const endsOn = day(input.endsOn);
      const leaveType = str(input.leaveType);
      const allowed = ["vacation", "unpaid", "other", "parental"];
      if (!startsOn || !endsOn || !leaveType || !allowed.includes(leaveType) || endsOn < startsOn) {
        return { ok: false, error: "invalid_payload" };
      }
      return {
        ok: true,
        proposal: {
          action: "add_leave",
          fields: [
            { label: L("assistEmployee"), value: emp.full_name },
            { label: L("assistType"), value: L(LEAVE_KEY[leaveType as keyof typeof LEAVE_KEY]) },
            { label: L("assistPeriod"), value: `${startsOn} — ${endsOn}` },
          ],
          payload: {
            employee_id: emp.id,
            leave_type: leaveType,
            starts_on: startsOn,
            ends_on: endsOn,
            note: str(input.note) ?? "",
          },
        },
      };
    }
    case "propose_start_repair":
    case "propose_complete_repair": {
      const completing = name === "propose_complete_repair";
      // Ввод проверяем ДО поиска ремонта: продиктованное значение, которое не разобрали, не теряем молча.
      const fin = completing ? readKm(input, "finishedOdometer") : ({ ok: true, value: null } as FieldRead<number>);
      if (!fin.ok) return fin;
      const occ = completing ? readDate(input, "occurredOn", { today, notAfter: true }) : ({ ok: true, value: null } as FieldRead<string>);
      if (!occ.ok) return occ;
      const until = completing ? readDate(input, "workWarrantyUntil") : ({ ok: true, value: null } as FieldRead<string>);
      if (!until.ok) return until;
      const wFlag = completing ? readBool(input, "underWarranty") : ({ ok: true, value: null } as FieldRead<boolean>);
      if (!wFlag.ok) return wFlag;
      const rFlag = completing ? readBool(input, "resetCounter") : ({ ok: true, value: null } as FieldRead<boolean>);
      if (!rFlag.ok) return rFlag;
      const underWarranty = wFlag.value;
      const resetCounter = rFlag.value;
      const finishedOdometer = fin.value;
      const occurredOn = occ.value;
      const workWarrantyUntil = until.value;
      const wanted = completing ? "in_progress" : "new";
      const needle = str(input.description)?.toLowerCase();
      const hits = (await openRepairsOf(vehicle!.id)).filter(
        (r) => r.status === wanted && (!needle || r.description.toLowerCase().includes(needle)),
      );
      if (hits.length === 0) return { ok: false, error: completing ? "no_in_progress_repair" : "no_new_repair" };
      if (hits.length > 1) {
        return { ok: false, error: `repair_ambiguous: ${hits.map((h) => h.description).join(" | ")}` };
      }
      const hit = hits[0];
      // Итоговый пробег ниже пробега самого ремонта база отвергает общим `repair_invalid_payload`
      // (248, repair_set_stage) — уже после того, как человек нажал кнопку на карточке. Говорим
      // сразу и с числами: модель переспросит пробег, а не покажет карточку, которая не запишется.
      const repairOdometer = hit.odometer == null ? null : Number(hit.odometer);
      if (finishedOdometer != null && repairOdometer != null && finishedOdometer < repairOdometer) {
        return invalidField(
          "finishedOdometer",
          `итоговый пробег ${finishedOdometer} км ниже пробега ремонта при заведении (${repairOdometer} км); ` +
            "он не может быть меньше — уточни пробег у человека",
        );
      }
      if (!completing) {
        return {
          ok: true,
          proposal: {
            action: "start_repair",
            fields: [
              ...vehicleField,
              { label: L("assistWork"), value: hit.description },
              { label: L("status"), value: L("repairStageInProgress") },
              { label: L("assistEffect"), value: L("assistWillInRepair") },
            ],
            payload: { id: hit.id, stage: "in_progress" },
          },
        };
      }
      const serviceName = str(input.serviceName);
      const invoiceNumber = str(input.invoiceNumber);
      const completion = {
        ...(occurredOn ? { occurredOn } : {}),
        ...(finishedOdometer != null ? { finishedOdometer } : {}),
        ...(serviceName ? { isExternal: true, serviceName } : {}),
        ...(invoiceNumber ? { invoiceNumber } : {}),
        ...(underWarranty === true ? { underWarranty: true } : {}),
        ...(workWarrantyUntil ? { workWarrantyUntil } : {}),
        ...(resetCounter === true ? { resetCounter: true } : {}),
      };
      return {
        ok: true,
        proposal: {
          action: "complete_repair",
          fields: [
            ...vehicleField,
            { label: L("assistWork"), value: hit.description },
            { label: L("status"), value: L("repairStageDone") },
            ...(occurredOn ? [{ label: L("assistDate"), value: occurredOn }] : []),
            ...(finishedOdometer != null
              ? [{ label: L("assistOdometer"), value: `${finishedOdometer} km` }]
              : []),
            ...(serviceName ? [{ label: L("assistService"), value: serviceName }] : []),
            ...(invoiceNumber ? [{ label: L("repairInvoice"), value: invoiceNumber }] : []),
            ...(underWarranty === true ? [{ label: L("repairUnderWarrantyHint"), value: L("yes") }] : []),
            ...(workWarrantyUntil ? [{ label: L("repairWorkWarrantyUntil"), value: workWarrantyUntil }] : []),
            ...(resetCounter === true ? [{ label: L("repairResetCounter"), value: L("yes") }] : []),
            { label: L("assistEffect"), value: L("assistWillReturn") },
          ],
          payload: { id: hit.id, stage: "done", completion },
        },
      };
    }
    case "propose_set_task_status": {
      const status = input.status === "open" ? "open" : input.status === "done" ? "done" : null;
      const taskRef = str(input.task);
      if (!status || !taskRef) return { ok: false, error: "invalid_payload" };
      // Ищем среди задач противоположного статуса: закрыть можно open, открыть — done.
      const task = await resolveVehicleTask(orgId, vehicle!.id, taskRef, status === "done" ? "open" : "done");
      if (!task) return { ok: false, error: "task_not_found" };
      if ("ambiguous" in task) {
        return { ok: false, error: `task_ambiguous: ${task.ambiguous.join(", ")}` };
      }
      return {
        ok: true,
        proposal: {
          action: "set_task_status",
          fields: [
            ...vehicleField,
            { label: L("assistTask"), value: task.title },
            { label: L("status"), value: status === "done" ? L("repairDone") : L("repairOpen") },
          ],
          payload: { id: task.id, vehicleId: vehicle!.id, status },
        },
      };
    }
    case "propose_update_complaint_status": {
      const parcel = str(input.parcelNumber);
      // Старое имя статуса (до 270) модель могла помнить из прежних ответов.
      const targetRaw = str(input.status);
      const target = targetRaw ? legacyClientValue(targetRaw) : targetRaw;
      if (!parcel || !target || !(STATUS_TARGETS as readonly string[]).includes(target)) {
        return { ok: false, error: "invalid_payload" };
      }
      const complaint = await resolveComplaint(orgId, parcel);
      if (!complaint) return { ok: false, error: "complaint_not_found" };
      if ("ambiguous" in complaint) {
        return { ok: false, error: `complaint_ambiguous: ${complaint.ambiguous.join("; ")}` };
      }
      // Переход решает таблица допустимых действий (status.ts), как на экране жалобы.
      const intent = statusIntent(complaint.status as ComplaintStatus, target as StatusTarget);
      if (!intent) return { ok: false, error: "complaint_bad_transition" };
      return {
        ok: true,
        proposal: {
          action: "update_complaint_status",
          fields: [
            { label: L("assistParcel"), value: complaint.parcel_number || "—" },
            ...(complaint.client_task_no ? [{ label: L("cformTaskNo"), value: complaint.client_task_no }] : []),
            { label: L("status"), value: statusLabel(target as ComplaintStatus, locale) },
          ],
          payload: { id: complaint.id, ...intent },
        },
      };
    }
    case "propose_add_employee": {
      const fullName = str(input.fullName);
      if (!fullName) return { ok: false, error: "invalid_payload" };
      // Дубликат по имени — отказ до карточки (тёзок в пилоте нет; спорное — вручную).
      const dup = await resolveEmployee(orgId, fullName);
      if (dup && !("ambiguous" in dup) && dup.full_name.toLowerCase() === fullName.toLowerCase()) {
        return { ok: false, error: "employee_already_exists" };
      }
      const isDriver = input.isDriver === false ? false : true;
      const code = str(input.employeeCode);
      return {
        ok: true,
        proposal: {
          action: "add_employee",
          fields: [
            { label: L("assistEmployee"), value: fullName },
            ...(code ? [{ label: L("employeeCode"), value: code }] : []),
            ...(isDriver ? [{ label: L("assistType"), value: L("driver") }] : []),
          ],
          payload: { full_name: fullName, employee_code: code ?? undefined, is_driver: isDriver },
        },
      };
    }
    case "propose_add_sick_leave": {
      const emp = await resolveEmployee(orgId, String(input.employee ?? ""));
      if (!emp) return { ok: false, error: "employee_not_found" };
      if ("ambiguous" in emp) {
        return { ok: false, error: `employee_ambiguous: ${emp.ambiguous.join(", ")}` };
      }
      const startsOn = day(input.startsOn);
      const endsOn = day(input.endsOn);
      if (!startsOn || (endsOn && endsOn < startsOn)) return { ok: false, error: "invalid_payload" };
      // Больничный из чата не заводим (решение владельца 26.09): в форме карточки
      // человек видит записи без скана и сразу прикладывает Krankenschein, если он
      // есть (с 186 скан необязателен, его можно приложить и позже). Даты
      // проверили выше, чтобы ассистент не отправил человека с опечаткой.
      return {
        ok: false,
        error: `sick_leave_in_form: Krankmeldung in der Mitarbeiterkarte erfassen (Krankenschein optional, später anhängbar) — /employees/${emp.id}?add=sick`,
      };
    }
    case "propose_end_sick_leave": {
      const emp = await resolveEmployee(orgId, String(input.employee ?? ""));
      if (!emp) return { ok: false, error: "employee_not_found" };
      if ("ambiguous" in emp) {
        return { ok: false, error: `employee_ambiguous: ${emp.ambiguous.join(", ")}` };
      }
      const endsOn = day(input.endsOn);
      if (!endsOn) return { ok: false, error: "invalid_date" };
      const supabase = await createClient();
      const { data: open } = await supabase
        .from("sick_leaves")
        .select("id, starts_on")
        .eq("organization_id", orgId)
        .eq("employee_id", emp.id)
        .is("ends_on", null)
        .order("starts_on", { ascending: false })
        .limit(1);
      const leave = open?.[0];
      if (!leave) return { ok: false, error: "no_open_sick_leave" };
      return {
        ok: true,
        proposal: {
          action: "end_sick_leave",
          fields: [
            { label: L("assistEmployee"), value: emp.full_name },
            { label: L("assistPeriod"), value: `${leave.starts_on} — ${endsOn}` },
          ],
          payload: { id: leave.id, employee_id: emp.id, ends_on: endsOn },
        },
      };
    }
    case "propose_set_leave_status": {
      const emp = await resolveEmployee(orgId, String(input.employee ?? ""));
      if (!emp) return { ok: false, error: "employee_not_found" };
      if ("ambiguous" in emp) {
        return { ok: false, error: `employee_ambiguous: ${emp.ambiguous.join(", ")}` };
      }
      const status = input.status === "approved" || input.status === "planned" ? String(input.status) : null;
      if (!status) return { ok: false, error: "invalid_payload" };
      const supabase = await createClient();
      // «Сегодня» организации пришло от маршрута; без него — по поясу фирмы
      // (или Берлину), но не UTC: ночью UTC-дата — вчерашняя.
      const leaveToday = today ?? todayIn(timeZone || DEFAULT_TIMEZONE);
      // Текущие и будущие отпуска ОДНОГО человека — десятки строк от силы;
      // потолка в 200 хватает, readAll здесь лишний.
      const { data } = await supabase
        .from("leaves")
        .select("id, starts_on, ends_on, status")
        .eq("organization_id", orgId)
        .eq("employee_id", emp.id)
        .gte("ends_on", leaveToday)
        .order("starts_on")
        .order("id")
        .range(0, 199);
      const wantedStart = day(input.startsOn);
      const candidates = (data ?? []).filter((l) => !wantedStart || l.starts_on === wantedStart);
      if (candidates.length === 0) return { ok: false, error: "leave_not_found" };
      if (candidates.length > 1) {
        return {
          ok: false,
          error: `leave_ambiguous: ${candidates.map((l) => l.starts_on).join(", ")}`,
        };
      }
      const leave = candidates[0];
      return {
        ok: true,
        proposal: {
          action: "set_leave_status",
          fields: [
            { label: L("assistEmployee"), value: emp.full_name },
            { label: L("assistPeriod"), value: `${leave.starts_on} — ${leave.ends_on}` },
            { label: L("status"), value: L(status === "approved" ? "statusApproved" : "statusPlanned") },
          ],
          payload: { id: leave.id, status },
        },
      };
    }
    case "propose_create_tour": {
      const tourNumber = str(input.tourNumber);
      if (!tourNumber) return { ok: false, error: "invalid_payload" };
      const dup = await resolveTour(orgId, tourNumber);
      if (dup) return { ok: false, error: `tour_already_exists: ${dup.tour_number}` };
      const zone = str(input.zone);
      return {
        ok: true,
        proposal: {
          action: "create_tour",
          fields: [{ label: L("tour"), value: zone ? `${tourNumber} · ${zone}` : tourNumber }],
          payload: { tour_number: tourNumber, zone },
        },
      };
    }
    case "propose_add_vehicle_document":
    case "propose_add_employee_document": {
      const forVehicle = name === "propose_add_vehicle_document";
      const allowed = forVehicle
        ? ["registration", "tuv_hu", "warranty", "maintenance_package", "other"]
        : ["contract", "insurance", "drivers_license", "other"];
      const docType = str(input.docType);
      if (!docType || !allowed.includes(docType)) return { ok: false, error: "invalid_payload" };
      let emp: { id: string; full_name: string } | null = null;
      if (!forVehicle) {
        const hit = await resolveEmployee(orgId, String(input.employee ?? ""));
        if (!hit) return { ok: false, error: "employee_not_found" };
        if ("ambiguous" in hit) {
          return { ok: false, error: `employee_ambiguous: ${hit.ambiguous.join(", ")}` };
        }
        emp = hit;
      }
      const DOC_KEY: Record<string, string> = {
        registration: "vdocRegistration",
        tuv_hu: "vdocTuvHu",
        warranty: "vdocWarranty",
        maintenance_package: "vdocMaintenancePackage",
        contract: "contractDoc",
        insurance: "insuranceDoc",
        drivers_license: "licenseDoc",
        other: "otherDoc",
      };
      const issuedOn = day(input.issuedOn);
      const expiresOn = day(input.expiresOn);
      const base = {
        doc_type: docType,
        provider: str(input.provider),
        number: str(input.number),
        issued_on: issuedOn,
        expires_on: expiresOn,
      };
      return {
        ok: true,
        proposal: {
          action: forVehicle ? "add_vehicle_document" : "add_employee_document",
          fields: [
            ...(forVehicle
              ? vehicleField
              : [{ label: L("assistEmployee"), value: emp!.full_name }]),
            { label: L("documentType"), value: L(DOC_KEY[docType]) },
            ...(str(input.provider) ? [{ label: L("provider"), value: String(input.provider) }] : []),
            ...(str(input.number) ? [{ label: L("docNumber"), value: String(input.number) }] : []),
            ...(issuedOn ? [{ label: L("issuedOn"), value: issuedOn }] : []),
            ...(expiresOn ? [{ label: L("expiresOn"), value: expiresOn }] : []),
          ],
          payload: forVehicle
            ? { vehicle_id: vehicle!.id, ...base }
            : { employee_id: emp!.id, ...base },
        },
      };
    }
    default:
      return { ok: false, error: `unknown_tool ${name}` };
  }
}
