// src/lib/fleet/insurance.ts — страховые поля документа авто: разбор сумм и
// правило «эти поля живут только у страховки».
//
// Без I/O: одну и ту же функцию зовут серверное действие карточки и разбор
// импорта, поэтому решение о том, что попадёт в базу, принимается в одном месте.
import { INSURANCE_KINDS, type InsuranceKind, type PremiumPeriod } from "@/types/database";
import { parseNumber } from "@/lib/import/values";

export interface InsuranceValues {
  insurance_kind: InsuranceKind | null;
  deductible: number | null;
  premium: number | null;
  premium_period: PremiumPeriod | null;
}

export function parseAmount(raw: string | null | undefined): number | null {
  // Числа разбирает тот же код, что и импорт: «1.234,56», «1,234.56», «89,90 €»
  // и километры с единицей измерения. Второй парсер в проекте рано или поздно
  // разошёлся бы с первым — а разошлись бы деньги.
  const n = parseNumber(String(raw ?? ""));
  if (n === null || n < 0) return null;
  return n === 0 ? 0 : n; // «-0» в базе выглядел бы дико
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

/**
 * Фильтр на границе server action. `addVehicleDocument` и
 * `updateVehicleDocument` экспортированы с `"use server"` — их зовут и мимо
 * формы. Раньше объект `insurance` расплющивался в insert ПОСЛЕ
 * `organization_id` и `vehicle_id`, то есть перекрывал ровно те поля, которые
 * проверил гард: документ можно было перевесить на чужую машину или подменить
 * путь к скану.
 *
 * Здесь остаются только четыре страховых поля, каждое — приведённое к своему
 * типу. Всё прочее до базы не доходит.
 */
export function pickInsurance(value: unknown): InsuranceValues {
  const src = (value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  const amount = (v: unknown): number | null => {
    if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
    if (typeof v === "string") return parseAmount(v);
    return null;
  };
  const premium = amount(src.premium);
  return {
    insurance_kind: asKind(src.insurance_kind),
    deductible: amount(src.deductible),
    premium,
    premium_period: premium == null ? null : src.premium_period === "month" ? "month" : "year",
  };
}
