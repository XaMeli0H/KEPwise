// src/lib/insurance/coverage.ts — чем застрахована машина и сколько это стоит.
//
// Полис на машину бывает свой, а бывает один на весь парк. Карточка машины
// показывает подходящий, чтобы человек не гадал: «своё, а если нет — флотское».
// Без I/O: то же правило нужно и на странице машины, и в разделе страховок.
import type { InsuranceScope } from "./kinds";

export interface PolicyLite {
  id: string;
  scope: InsuranceScope;
  vehicle_id: string | null;
  kind: string;
  status: "active" | "cancelled" | "expired";
  /** null — бессрочный: такие бывают у договоров с автопродлением. */
  expires_on?: string | null;
}

/**
 * Свой полис машины важнее флотского: отдельный заводят как раз тогда, когда
 * машина выбивается из общего договора. Расторгнутые и истёкшие не покрывают
 * ничего — показывать их как защиту было бы обманом.
 *
 * Дату окончания проверяем сами, а не полагаемся на статус: он меняется руками
 * (или не меняется), и полис, истёкший вчера, ещё неделю числится «активным».
 * Карточка машины при этом уверенно показывала бы защиту, которой уже нет.
 *
 * Полисов на машину бывает два — старый и продлённый. Берём тот, что действует
 * дольше: у продлённого дата дальше, и именно он настоящий.
 */
/**
 * Статус для показа: истёкший полис не «активен», сколько бы ни лежало в
 * колонке. Статус ведётся руками, и полис, кончившийся вчера, ещё неделю
 * числится активным — реестр рисовал зелёное «Aktiv», пока карточка той же
 * машины в ту же минуту писала «страховки нет» (находка 14.09). Правило здесь
 * ровно то же, по которому живёт `coverageForVehicle`.
 *
 * Данные не трогаем: это только показ. Запись менять фоном нельзя — человек
 * мог продлить полис и не успеть вписать новую дату.
 */
export function displayStatus(
  policy: { status: "active" | "cancelled" | "expired"; expires_on?: string | null },
  today: string,
): "active" | "cancelled" | "expired" {
  if (policy.status !== "active") return policy.status;
  return policy.expires_on && policy.expires_on < today ? "expired" : "active";
}

export function coverageForVehicle<T extends PolicyLite>(
  policies: T[],
  vehicleId: string,
  /** «Сегодня» фирмы (`todayIn(tz)`), не UTC: ночью по Берлину UTC-дата — вчерашняя. */
  today: string,
): T | null {
  const live = policies
    .filter((p) => p.status === "active")
    .filter((p) => !p.expires_on || p.expires_on >= today)
    // Позже кончается — раньше в списке. Бессрочный уходит в конец: дату не
    // указали, и считать её «бесконечной» — додумывать за человека.
    .sort((a, b) => (b.expires_on ?? "0000-00-00").localeCompare(a.expires_on ?? "0000-00-00"));
  return (
    live.find((p) => p.scope === "vehicle" && p.vehicle_id === vehicleId) ??
    live.find((p) => p.scope === "fleet") ??
    null
  );
}

export interface PremiumLite {
  valid_from: string;
  amount: number;
  period: "month" | "quarter" | "half_year" | "year";
}

/**
 * Действующий взнос — самый поздний по дате начала, а не последний внесённый:
 * строки добавляют задним числом, восстанавливая историю.
 */
export function currentPremium<T extends PremiumLite>(rows: T[]): T | null {
  if (!rows.length) return null;
  return rows.reduce((a, b) => (a.valid_from >= b.valid_from ? a : b));
}

const PER_YEAR = { month: 12, quarter: 4, half_year: 2, year: 1 } as const;

/** Годовая величина взноса — чтобы сравнивать полисы с разной периодичностью. */
export function premiumPerYear(p: { amount: number; period: PremiumLite["period"] }): number {
  return p.amount * PER_YEAR[p.period];
}
