// src/lib/warenschaden/query.ts — чтение Warenschaden для экранов, карточки и выгрузки.
// Растущие таблицы читаем только через readAll (потолок PostgREST — 1000 строк без ошибки).
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import type { ReportDb } from "@/lib/reports/export-db-server";
import { readAll } from "@/lib/supabase/paged";
import { todayIn } from "@/lib/i18n/datetime";
import type {
  WarenschadenClaim,
  WarenschadenComment,
  WarenschadenMonth,
} from "@/types/database";
import { searchState } from "./deadline";
import { monthOf } from "./stats";
import { getComplaintPeopleNames, getEmployeeNamesDirect } from "@/lib/complaints/people-server";

type Holidays = Parameters<typeof searchState>[2];

export type ComplaintRef = { id: string; client_task_no: string | null };

export type WarenschadenListItem = WarenschadenClaim & {
  /** Пусто, если водителя не указали — экран подставляет «Без водителя». */
  driverName: string;
  search: ReturnType<typeof searchState>;
  /** Жалоба в другом депо RLS не отдаёт — тогда null (карточка: «жалоба в другом депо»). */
  complaintRef: ComplaintRef | null;
};

/** Контекст срока: праздники и пояс фирмы. Без него — Берлин и без праздников. */
export type WarenschadenCtx = { holidays?: Holidays; timeZone?: string | null };

type ItemCtx = { today: string; holidays: Holidays; timeZone: string };

const num = (v: number | string | null): number | null => (v === null ? null : Number(v));

/** Чистый маппинг строки в элемент списка. */
export function toListItem(
  row: WarenschadenClaim,
  names: ReadonlyMap<string, string>,
  ctx: ItemCtx,
  complaints: ReadonlyMap<string, ComplaintRef> = new Map(),
): WarenschadenListItem {
  return {
    ...row,
    amount_eur: num(row.amount_eur),
    company_eur: num(row.company_eur),
    driver_eur: num(row.driver_eur),
    driverName: row.driver_id ? (names.get(row.driver_id) ?? "") : "",
    search: searchState(row, ctx.today, ctx.holidays, ctx.timeZone),
    complaintRef: row.complaint_id ? (complaints.get(row.complaint_id) ?? null) : null,
  };
}

export async function getWarenschadenList(
  orgId: string,
  opts: {
    strict?: boolean;
    holidays?: Holidays;
    timeZone?: string | null;
    db?: ReportDb;
    /** Выгрузка под служебным ключом: локации компании, где искать имена прямо в `employees`. */
    serviceNameOrgIds?: readonly string[];
  } = {},
): Promise<WarenschadenListItem[]> {
  const supabase = opts.db ?? (await createClient());
  const { data, error } = await readAll((from, to) =>
    supabase
      .from("warenschaden_claims")
      .select("*")
      .eq("organization_id", orgId)
      .order("received_on", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  // strict: экран списка и выгрузка — сбой чтения не должен выглядеть как «Нет требований».
  if (error && opts.strict) throw new Error(`warenschaden_claims read failed: ${error.message}`);
  const rows = (data ?? []) as WarenschadenClaim[];

  const [names, complaints] = await Promise.all([
    (opts.serviceNameOrgIds
      ? getEmployeeNamesDirect(supabase, opts.serviceNameOrgIds, rows.map((r) => r.driver_id ?? ""))
      : getComplaintPeopleNames(orgId, rows.map((r) => r.driver_id ?? ""), supabase)
    ).catch((e) => {
      if (opts.strict) throw e;
      return new Map<string, string>();
    }),
    complaintRefs(supabase, rows.map((r) => r.complaint_id ?? ""), opts.db ? (opts.serviceNameOrgIds ?? [orgId]) : undefined).catch((e) => {
      if (opts.strict) throw e;
      return new Map<string, ComplaintRef>();
    }),
  ]);
  const tz = opts.timeZone ?? "Europe/Berlin";
  const ctx: ItemCtx = { today: todayIn(tz), holidays: opts.holidays ?? new Map(), timeZone: tz };
  return rows.map((r) => toListItem(r, names, ctx, complaints));
}

/** Оставляет только жалобы своих организаций: служебный читатель обходит RLS. */
export function keepOwnRefs(
  rows: readonly (ComplaintRef & { organization_id: string })[],
  orgIds: readonly string[],
): Map<string, ComplaintRef> {
  const out = new Map<string, ComplaintRef>();
  for (const r of rows) {
    if (!orgIds.includes(r.organization_id)) continue;
    out.set(r.id, { id: r.id, client_task_no: r.client_task_no });
  }
  return out;
}

/** Номера заданий связанных жалоб одним проходом (пачками по 100 id), не по запросу на строку. */
async function complaintRefs(
  db: ReportDb,
  ids: string[],
  orgIds?: readonly string[],
): Promise<Map<string, ComplaintRef>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, ComplaintRef>();
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await db
      .from("complaints")
      .select("id, client_task_no, organization_id")
      .in("id", unique.slice(i, i + 100))
      .order("id")
      .range(0, 999);
    if (error) throw new Error(`complaints refs read failed: ${error.message}`);
    const rows = (data ?? []) as (ComplaintRef & { organization_id: string })[];
    // Под сессией границу держит RLS; под служебным ключом (orgIds задан) — отсев здесь.
    for (const [k, v] of orgIds ? keepOwnRefs(rows, orgIds) : new Map(rows.map((r) => [r.id, { id: r.id, client_task_no: r.client_task_no }]))) out.set(k, v);
  }
  return out;
}

export async function getWarenschaden(orgId: string, id: string, ctx: WarenschadenCtx = {}) {
  const supabase = await createClient();
  const { data, error: claimError } = await supabase
    .from("warenschaden_claims")
    .select("*")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (claimError) throw new Error(`warenschaden_claims read failed: ${claimError.message}`);
  if (!data) return null;
  const row = data as WarenschadenClaim;
  const claim: WarenschadenClaim = {
    ...row,
    amount_eur: num(row.amount_eur),
    company_eur: num(row.company_eur),
    driver_eur: num(row.driver_eur),
  };
  const [names, parcels, complaintRes] = await Promise.all([
    row.driver_id ? getComplaintPeopleNames(orgId, [row.driver_id], supabase) : Promise.resolve(new Map<string, string>()),
    supabase
      .from("warenschaden_parcels")
      .select("parcel_number")
      .eq("organization_id", orgId)
      .eq("claim_id", id)
      .order("created_at")
      .order("id")
      .limit(200),
    // Опирается на RLS (жалоба может лежать в другом депо — тогда data пуст);
    // вызывающий сверяет organization_id с компанией сессии.
    row.complaint_id
      ? supabase
          .from("complaints")
          .select("id, status, client_task_no, occurred_on, organization_id")
          .eq("id", row.complaint_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (complaintRes.error) throw new Error(`complaints read failed: ${complaintRes.error.message}`);
  if (parcels.error) throw new Error(`warenschaden_parcels read failed: ${parcels.error.message}`);
  const tz = ctx.timeZone ?? "Europe/Berlin";
  return {
    claim,
    driverName: row.driver_id ? (names.get(row.driver_id) ?? "") : "",
    search: searchState(row, todayIn(tz), ctx.holidays ?? new Map(), tz),
    complaint: (complaintRes.data ?? null) as {
      id: string;
      status: string;
      client_task_no: string | null;
      occurred_on: string;
      organization_id: string;
    } | null,
    extraParcels: ((parcels.data ?? []) as { parcel_number: string }[]).map((p) => p.parcel_number),
  };
}

/** Доп. посылки всех требований организации — «Из файлов» ищет требование и по ним. */
export async function getWarenschadenExtraParcels(orgId: string): Promise<{ claim_id: string; parcel_base: string }[]> {
  const supabase = await createClient();
  const { data, error } = await readAll((from, to) =>
    supabase
      .from("warenschaden_parcels")
      .select("claim_id, parcel_base")
      .eq("organization_id", orgId)
      .order("id")
      .range(from, to),
  );
  if (error) throw new Error(`warenschaden_parcels read failed: ${error.message}`);
  return (data ?? []) as { claim_id: string; parcel_base: string }[];
}

export async function getWarenschadenMonths(orgId: string): Promise<WarenschadenMonth[]> {
  const supabase = await createClient();
  const { data, error } = await readAll((from, to) =>
    supabase
      .from("warenschaden_months")
      .select("*")
      .eq("organization_id", orgId)
      .order("month", { ascending: false })
      .order("id")
      .range(from, to),
  );
  if (error) throw new Error(`warenschaden_months read failed: ${error.message}`);
  return ((data ?? []) as WarenschadenMonth[]).map((m) => ({ ...m, company_paid_eur: Number(m.company_paid_eur) }));
}

/**
 * Последнее требование по жалобе (если их несколько — по `created_at`) — по всей компании:
 * требование могло остаться в прежнем депо при переводе водителя, а под сессией RLS его там
 * не отдаст, и блок соврал бы «UHB не заведён» с кнопкой «Ожидать UHB» (второе требование
 * к той же жалобе). Поэтому служебным ключом, но только по `complaint_id` и только в
 * локациях компании сессии. Вызывающий — карточка жалобы своей организации (её чтение под
 * RLS и есть гард); чужое депо блок показывает одним названием, без суммы и ссылки внутрь.
 */
export async function getWarenschadenForComplaint(
  org: { id: string; parent_id: string | null },
  complaintId: string,
): Promise<ComplaintClaim | null> {
  const companyOrgIds = await companyOrgIdsOf(org);
  const { data, error } = await createAdminClient()
    .from("warenschaden_claims")
    .select("*, depot:organizations!warenschaden_claims_organization_id_fkey(name, location_name, parent_id)")
    .eq("complaint_id", complaintId)
    .in("organization_id", companyOrgIds)
    .order("created_at", { ascending: false })
    .order("id")
    .limit(1);
  if (error) throw new Error(`warenschaden_claims read failed: ${error.message}`);
  type Row = WarenschadenClaim & { depot: { name: string; location_name: string | null; parent_id: string | null } | null };
  const row = ((data ?? []) as unknown as Row[])[0];
  if (!row) return null;
  const { depot, ...claim } = row;
  return {
    ...claim,
    amount_eur: num(claim.amount_eur),
    company_eur: num(claim.company_eur),
    driver_eur: num(claim.driver_eur),
    // Имя депо требования: у основной — имя локации (133), пусто → имя компании.
    depotName: depot ? (depot.parent_id ? depot.name : depot.location_name || depot.name) : "",
  };
}

/** Требование жалобы и имя депо, где оно лежит (может быть не депо сессии). */
export type ComplaintClaim = WarenschadenClaim & { depotName: string };

export type EmployeeWarenschadenGroup = {
  /** YYYY-MM по дате поступления; null — ожидаемые требования без бумаги. */
  month: string | null;
  count: number;
  amount: number;
  company: number;
  driver: number;
  ids: string[];
  /**
   * Требования группы для ссылок: дата поступления (null — ожидается), сумма (null — ещё нет)
   * и локация — требование другого депо карточка подписывает и открывает с переключением.
   */
  claims: { id: string; received_on: string | null; amount: number | null; organization_id: string }[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Чистая группировка по месяцам: свежие первыми, группа без месяца — в конце. */
export function groupEmployeeSummary(
  rows: Pick<WarenschadenClaim, "id" | "received_on" | "amount_eur" | "company_eur" | "driver_eur" | "organization_id">[],
): EmployeeWarenschadenGroup[] {
  const groups = new Map<string | null, EmployeeWarenschadenGroup>();
  for (const r of rows) {
    const month = r.received_on ? monthOf(r.received_on) : null;
    let g = groups.get(month);
    if (!g) {
      g = { month, count: 0, amount: 0, company: 0, driver: 0, ids: [], claims: [] };
      groups.set(month, g);
    }
    g.count += 1;
    g.amount = r2(g.amount + Number(r.amount_eur ?? 0));
    g.company = r2(g.company + Number(r.company_eur ?? 0));
    g.driver = r2(g.driver + Number(r.driver_eur ?? 0));
    g.ids.push(r.id);
    g.claims.push({
      id: r.id,
      received_on: r.received_on ?? null,
      amount: r.amount_eur == null ? null : r2(Number(r.amount_eur)),
      organization_id: r.organization_id,
    });
  }
  return [...groups.values()].sort((a, b) => {
    if (a.month === b.month) return 0;
    if (a.month === null) return 1;
    if (b.month === null) return -1;
    return a.month < b.month ? 1 : -1;
  });
}

/** Требования водителя по локациям компании (`orgIds` — из сессии), сводка по месяцам. */
export async function getEmployeeWarenschadenSummary(
  orgIds: readonly string[],
  employeeId: string,
): Promise<EmployeeWarenschadenGroup[]> {
  if (!orgIds.length) return [];
  const supabase = await createClient();
  const { data, error } = await readAll((from, to) =>
    supabase
      .from("warenschaden_claims")
      .select("id, received_on, amount_eur, company_eur, driver_eur, organization_id")
      .in("organization_id", [...orgIds])
      .eq("driver_id", employeeId)
      .order("received_on", { ascending: false, nullsFirst: false })
      .order("id")
      .range(from, to),
  );
  if (error) throw new Error(`warenschaden_claims read failed: ${error.message}`);
  return groupEmployeeSummary((data ?? []) as Parameters<typeof groupEmployeeSummary>[0]);
}

export async function getWarenschadenComments(orgId: string, claimId: string): Promise<WarenschadenComment[]> {
  const supabase = await createClient();
  const { data, error } = await readAll((from, to) =>
    supabase
      .from("warenschaden_comments")
      .select("*")
      .eq("organization_id", orgId)
      .eq("claim_id", claimId)
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  if (error) throw new Error(`warenschaden_comments read failed: ${error.message}`);
  return (data ?? []) as WarenschadenComment[];
}
