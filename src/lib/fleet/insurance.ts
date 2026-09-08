// src/lib/fleet/insurance.ts — страховые поля документа авто: разбор сумм и
// правило «эти поля живут только у страховки».
//
// Без I/O: одну и ту же функцию зовут серверное действие карточки и разбор
// импорта, поэтому решение о том, что попадёт в базу, принимается в одном месте.
import { INSURANCE_KINDS, type InsuranceKind, type PremiumPeriod } from "@/types/database";

export interface InsuranceValues {
  insurance_kind: InsuranceKind | null;
  deductible: number | null;
  premium: number | null;
  premium_period: PremiumPeriod | null;
}

/**
 * Сумма из формы. Принимает и немецкую запись («1.234,56»), которую копируют из
 * письма страховщика, и обычную («1234.56»), и с валютой. Отрицательное и
 * нечисловое — null: в базе на это стоит check-constraint, лучше не доводить.
 */
export function parseAmount(raw: string | null | undefined): number | null {
  const s = String(raw ?? "").replace(/[\s€]/g, "");
  if (!s) return null;
  // Последний разделитель считаем десятичным: «1.234,56» и «1,234.56» оба живые.
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  let normalized = s;
  if (lastComma > lastDot) normalized = s.replace(/\./g, "").replace(",", ".");
  else if (lastDot > lastComma) normalized = s.replace(/,/g, "");
  else normalized = s.replace(",", ".");
  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function asKind(value: unknown): InsuranceKind | null {
  return typeof value === "string" && (INSURANCE_KINDS as string[]).includes(value)
    ? (value as InsuranceKind)
    : null;
}

/**
 * Страховые поля документа. У любого типа, кроме «страховки», они очищаются:
 * человек мог сменить тип уже заполненного документа, и суммы без владельца
 * остались бы в базе невидимым мусором.
 */
export function insuranceFields(
  docType: string,
  raw: {
    insurance_kind?: string | null;
    deductible?: string | null;
    premium?: string | null;
    premium_period?: string | null;
  },
): InsuranceValues {
  if (docType !== "insurance") {
    return { insurance_kind: null, deductible: null, premium: null, premium_period: null };
  }
  const premium = parseAmount(raw.premium);
  const period = raw.premium_period === "month" ? "month" : "year";
  return {
    insurance_kind: asKind(raw.insurance_kind),
    deductible: parseAmount(raw.deductible),
    premium,
    // Период без цены ничего не значит — не храним.
    premium_period: premium == null ? null : period,
  };
}
