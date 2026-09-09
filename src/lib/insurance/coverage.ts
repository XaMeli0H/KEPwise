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
}

/**
 * Свой полис машины важнее флотского: отдельный заводят как раз тогда, когда
 * машина выбивается из общего договора. Расторгнутые и истёкшие не покрывают
 * ничего — показывать их как защиту было бы обманом.
 */
export function coverageForVehicle<T extends PolicyLite>(
  policies: T[],
  vehicleId: string,
): T | null {
  const live = policies.filter((p) => p.status === "active");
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
