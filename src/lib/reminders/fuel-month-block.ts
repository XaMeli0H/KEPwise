// src/lib/reminders/fuel-month-block.ts — строка колокольчика про незакрытые месяцы топлива (спек § 6).
//
// ОДНА строка на всю фирму (и в «Все локации» тоже): топливо лежит в голове компании, и
// считать «по строке на месяц» — значит шуметь. Окно — три последних завершённых месяца
// от начала аудита; N по всей истории не считаем (слишком дорого для опроса раз в минуту).
// Видит её каждый, кто может закрыть месяц: «Топливо: запись» (+ подписка не «только чтение»),
// а не только ответственный за топливо (`viewerAddressed`).
//
// Чтения идут под клиентом зрителя (RLS), по голове компании, без `select("*")`.
// «Сегодня» — день в поясе фирмы (`todayIn`), а не UTC. Не прочитали — молчим: строка по
// неизвестному состоянию месяцев была бы враньём.
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { activeMarks, monthHalves, monthRange, type MonthKey } from "@/lib/fuel-audit/month";
import { fuelBellLine, type BellMonth } from "@/lib/fuel-audit/month-bell";
import { fuelHeadOf } from "@/lib/fuel-audit/fuel-org-server";
import { addDays } from "@/lib/fuel-audit/period";
import { readAll } from "@/lib/supabase/paged";
import type { FuelAuditMonthEvent } from "@/types/database";
import type { Reminder } from "./query";

/** Сколько последних завершённых месяцев смотрим. */
export const FUEL_BELL_MONTHS = 3;

/**
 * Получит ли зритель строку: нужен «Топливо: запись» (владелец и админ фирмы — как везде)
 * и подписка не «только чтение». Платформа — нет: строка адресована тому, кто закроет месяц.
 */
export function mayReceiveFuelAuditReminder(viewer: {
  isPlatformAdmin: boolean;
  membership?: { is_owner?: boolean; module_access?: Partial<Record<string, string>> | null } | null;
  billing?: { accessLevel?: string } | null;
}): boolean {
  if (viewer.isPlatformAdmin) return false;
  if (viewer.billing && viewer.billing.accessLevel !== "full") return false;
  const m = viewer.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  return m.module_access?.fuel === "edit";
}

/** Три последних завершённых месяца (от новых к старым), не раньше начала аудита. */
export function fuelBellWindow(today: string, startMonth: MonthKey | null): MonthKey[] {
  const [y, mo] = today.slice(0, 7).split("-").map(Number);
  // Date.UTC сам переносит январь на декабрь прошлого года.
  const label = (offset: number) => {
    const d = new Date(Date.UTC(y, mo - 1 - offset, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  return monthRange(label(FUEL_BELL_MONTHS), label(1)).filter((m) => !startMonth || m >= startMonth);
}

type SettingsRow = { audit_start_month: string | null; reconcile_invoices: boolean | null };
type InvoiceRow = {
  period_from: string;
  fuel_invoice_parts: { fuel_statements: { invoice_date: string | null } | { invoice_date: string | null }[] | null }[] | null;
};

export type FuelBellInput = { months: BellMonth[]; reconcile: boolean };

/**
 * Читает окно: настройки, журнал, счета (с датами документов) и по одному «есть ли заправки»
 * на месяц — шесть крошечных запросов одной волной. Ошибка любого — null (молчим).
 */
export async function loadFuelBellInput(
  supabase: SupabaseClient,
  head: string,
  today: string,
): Promise<FuelBellInput | null> {
  try {
    return await readFuelBellInput(supabase, head, today);
  } catch (e) {
    // Лента не должна падать из-за одной строки: молчим и пишем в лог.
    console.error("[reminders] месяцы топлива не прочитаны", e instanceof Error ? e.message : e);
    return null;
  }
}

async function readFuelBellInput(
  supabase: SupabaseClient,
  head: string,
  today: string,
): Promise<FuelBellInput | null> {
  // Окно зависит от начала аудита, которое лежит в настройках, — но запросы журнала и счетов
  // берут все три месяца, а лишние (до начала) отсекаем в памяти: ждать настройки незачем.
  const wide = fuelBellWindow(today, null);
  if (wide.length === 0) return null;
  const oldest = wide[wide.length - 1];
  const newest = wide[0];
  const from = `${oldest}-01`;
  const lastDay = monthHalves(newest)[1].to;

  const [settings, events, invoices, ...txs] = await Promise.all([
    supabase.from("fuel_audit_settings").select("audit_start_month, reconcile_invoices").eq("organization_id", head).maybeSingle(),
    readAll<Pick<FuelAuditMonthEvent, "id" | "month" | "kind" | "half" | "vehicle_id" | "created_at">>((a, b) =>
      supabase.from("fuel_audit_month_events").select("id, month, kind, half, vehicle_id, created_at")
        // Строке нужно одно: закрыт ли месяц сейчас. Пометки машин и половин не читаем.
        .eq("organization_id", head).in("kind", ["closed", "reopened"]).gte("month", from).lte("month", `${newest}-01`)
        .order("created_at").order("id").range(a, b)),
    // Дата счёта живёт на документе-счёте (fuel_statements.invoice_date), к итогу — через слагаемые (176).
    readAll<InvoiceRow>((a, b) =>
      supabase.from("fuel_invoices").select("period_from, fuel_invoice_parts(fuel_statements(invoice_date))")
        .eq("organization_id", head).gte("period_from", from).lte("period_from", lastDay)
        .order("period_from").order("id").range(a, b)),
    ...wide.map((m) =>
      supabase.from("fuel_transactions").select("id").eq("organization_id", head).is("voided_at", null)
        .gte("occurred_local", `${m}-01T00:00`).lt("occurred_local", `${addDays(monthHalves(m)[1].to, 1)}T00:00`)
        .limit(1)),
  ]);
  const err = settings.error ?? events.error ?? invoices.error ?? txs.find((t) => t.error)?.error ?? null;
  if (err) {
    console.error("[reminders] месяцы топлива не прочитаны", err.message);
    return null;
  }

  const s = (settings.data ?? null) as SettingsRow | null;
  return buildBellInput({
    wide,
    startMonth: s?.audit_start_month ? s.audit_start_month.slice(0, 7) : null,
    reconcile: s?.reconcile_invoices ?? true,
    events: events.data,
    invoices: invoices.data,
    txExists: txs.map((t) => (t.data?.length ?? 0) > 0),
  });
}

/**
 * Раскладка прочитанного по месяцам окна — в памяти. Первая половина счёта — период с 1-го
 * по 15-е, вторая — с 16-го; дата счёта лежит на документе слагаемого (объект или массив).
 * `txExists[i]` — есть ли неаннулированная заправка в месяце `wide[i]`; месяцы до начала
 * аудита отбрасываются здесь, а не запросом (настройки читаются в той же волне).
 */
export function buildBellInput(p: {
  wide: readonly MonthKey[];
  startMonth: MonthKey | null;
  reconcile: boolean;
  events: readonly Pick<FuelAuditMonthEvent, "id" | "month" | "kind" | "half" | "vehicle_id" | "created_at">[];
  invoices: readonly InvoiceRow[];
  txExists: readonly boolean[];
}): FuelBellInput {
  const months: BellMonth[] = [];
  p.wide.forEach((m, i) => {
    if (p.startMonth && m < p.startMonth) return;
    const marks = activeMarks(p.events.filter((e) => e.month.slice(0, 7) === m) as FuelAuditMonthEvent[]);
    const inv = p.invoices.filter((r) => r.period_from.slice(0, 7) === m);
    const halves = new Set(inv.map((r) => (r.period_from.slice(8, 10) <= "15" ? 1 : 2)));
    const dates = inv.flatMap((r) =>
      (r.fuel_invoice_parts ?? []).flatMap((part) => {
        const st = part.fuel_statements;
        return (Array.isArray(st) ? st : st ? [st] : []).map((x) => x.invoice_date);
      }),
    ).filter((d): d is string => !!d);
    months.push({
      month: m,
      closed: marks.lastCloseOrReopen?.kind === "closed",
      hasBothInvoices: halves.size === 2,
      deadline: dates.length ? addDays(dates.reduce((x, y) => (x > y ? x : y)), 30) : null,
      hasData: inv.length > 0 || Boolean(p.txExists[i]),
    });
  });
  return { months, reconcile: p.reconcile };
}

/**
 * Один прогон на компанию за запрос: в «Все локации» движок идёт по каждому депо, а читать
 * журнал и счета головы шесть раз подряд незачем (React cache — по примитивам).
 */
export const loadFuelBellInputCached = cache(async (companyId: string, today: string): Promise<FuelBellInput | null> => {
  try {
    // Топливо лежит в голове компании (230): приводим вход к голове явно (для головы — она сама).
    // Клиент сессии и поиск головы — ВНУТРИ try: их сбой тоже «молчим», а не упавшая лента.
    return await loadFuelBellInput(await createClient(), await fuelHeadOf(companyId), today);
  } catch (e) {
    console.error("[reminders] месяцы топлива не прочитаны", e instanceof Error ? e.message : e);
    return null;
  }
});

/** Строка ленты: одна на компанию, ведёт на экран аудита. */
export function fuelMonthReminders(input: FuelBellInput | null, today: string): Reminder[] {
  if (!input) return [];
  const line = fuelBellLine(input.months, today, input.reconcile);
  if (!line) return [];
  return [{
    // Состояние — в ключе (как `inventory-open-<…>`): скрытая обычная строка не прячет ни
    // другой месяц, ни число, ни жёлтую строку у срока. Префикс `fuel-audit-` — склейка по компании.
    key: `fuel-audit-months-${line.firstMonth}-${line.count}${line.tone === "warn" ? "-warn" : ""}`,
    category: "fuel_audit",
    title: "",
    ...(line.count === 1
      ? { titleKey: "fuelBellOneMonth", titleParams: { month: { month: line.firstMonth } } }
      : { titleKey: "fuelBellManyMonths", titleParams: { n: line.count } }),
    detail: "",
    href: "/fuel/audit",
    severity: "yellow",
    // Обычная строка — для сведения (её можно скрыть крестиком); за 7 дней до конца срока
    // возражения она становится делом: крестика нет, строка в разделе «Требует решения».
    actionRequired: line.tone === "warn",
    // Строку видит КАЖДЫЙ, у кого «Топливо: запись» (спек § 6), а не только назначенный
    // ответственный за топливо или владелец: движок считает её лишь для того, кто может
    // закрыть месяц (`mayReceiveFuelAuditReminder`), — маршрут по ответственному не нужен.
    viewerAddressed: true,
  }];
}
