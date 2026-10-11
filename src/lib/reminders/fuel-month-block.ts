// src/lib/reminders/fuel-month-block.ts — строка колокольчика про незакрытые месяцы топлива (спек § 6).
//
// ОДНА строка на всю фирму (и в «Все локации» тоже): топливо лежит в голове компании, и
// считать «по строке на месяц» — значит шуметь. Окно — три последних завершённых месяца
// от начала аудита; N по всей истории не считаем (слишком дорого для опроса раз в минуту).
// Видит её только тот, кто может закрыть месяц: «Топливо: запись» (+ подписка не «только чтение»).
//
// Чтения идут под клиентом зрителя (RLS), по голове компании, без `select("*")`.
// «Сегодня» — день в поясе фирмы (`todayIn`), а не UTC. Не прочитали — молчим: строка по
// неизвестному состоянию месяцев была бы враньём.
import type { SupabaseClient } from "@supabase/supabase-js";
import { activeMarks, monthHalves, monthRange, type MonthKey } from "@/lib/fuel-audit/month";
import { fuelBellLine, type BellMonth } from "@/lib/fuel-audit/month-bell";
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
        .eq("organization_id", head).gte("month", from).lte("month", `${newest}-01`)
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
  const start = s?.audit_start_month ? s.audit_start_month.slice(0, 7) : null;
  const reconcile = s?.reconcile_invoices ?? true;

  const months: BellMonth[] = [];
  wide.forEach((m, i) => {
    if (start && m < start) return;
    const marks = activeMarks(
      events.data.filter((e) => e.month.slice(0, 7) === m) as FuelAuditMonthEvent[],
    );
    const inv = invoices.data.filter((r) => r.period_from.slice(0, 7) === m);
    const halves = new Set(inv.map((r) => (r.period_from.slice(8, 10) <= "15" ? 1 : 2)));
    const dates = inv.flatMap((r) =>
      (r.fuel_invoice_parts ?? []).flatMap((p) => {
        const st = p.fuel_statements;
        return (Array.isArray(st) ? st : st ? [st] : []).map((x) => x.invoice_date);
      }),
    ).filter((d): d is string => !!d);
    months.push({
      month: m,
      closed: marks.lastCloseOrReopen?.kind === "closed",
      hasBothInvoices: halves.size === 2,
      deadline: dates.length ? addDays(dates.reduce((x, y) => (x > y ? x : y)), 30) : null,
      hasData: inv.length > 0 || (txs[i].data?.length ?? 0) > 0,
    });
  });
  return { months, reconcile };
}

/** Строка ленты: одна на компанию, ведёт на экран аудита. */
export function fuelMonthReminders(input: FuelBellInput | null, today: string): Reminder[] {
  if (!input) return [];
  const line = fuelBellLine(input.months, today, input.reconcile);
  if (!line) return [];
  return [{
    key: "fuel-audit-months",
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
  }];
}
