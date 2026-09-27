// src/lib/fuel-audit/company-overview.ts — где компания грузит выписки и когда обнуляли топливо.
//
// Выписку Hoyer получает ФИРМА, топливо по депо не делится (решение владельца 28.09): все
// заправки лежат в локации, куда грузят выписки. В депо «Заправки» поэтому пусты — и без
// объяснения это читается как «ещё не грузили» или «программа потеряла данные». То же после
// обнуления топлива поддержкой в головной: событие лежит в её журнале, депо его не видит.
//
// Читаем функцией 201 `fuel_company_overview`: право «Топливо» здесь, ответ — только имена
// локаций, момент последней загрузки и последнего обнуления. Ни строк, ни сумм.
import { createClient } from "@/lib/supabase/server";

export type CompanyStatementPlace = { location: string; self: boolean; last_at: string | null };
export type CompanyFuelReset = { at: string; location: string; self: boolean };
export type CompanyFuelOverview = { statements: CompanyStatementPlace[]; reset: CompanyFuelReset | null };

const EMPTY: CompanyFuelOverview = { statements: [], reset: null };

/** Ответ функции → вид. Не тот вид — пусто: это подсказка к экрану, а не данные. */
export function parseCompanyOverview(raw: unknown): CompanyFuelOverview {
  const obj = raw as { statements?: unknown; reset?: unknown } | null;
  if (!obj || typeof obj !== "object") return EMPTY;
  const statements = Array.isArray(obj.statements)
    ? (obj.statements as CompanyStatementPlace[]).filter((s) => s && typeof s.location === "string")
    : [];
  const r = obj.reset as CompanyFuelReset | null | undefined;
  const reset = r && typeof r.at === "string" ? { at: r.at, location: String(r.location ?? ""), self: Boolean(r.self) } : null;
  return { statements, reset };
}

/**
 * Куда компания грузит выписки, если СЮДА — нет: имя локации с самой свежей загрузкой.
 * `null` — выписки есть здесь (объяснять нечего) или их нет нигде (обычное «загрузи первую»).
 */
export function statementsElsewhere(o: CompanyFuelOverview): string | null {
  if (o.statements.some((s) => s.self)) return null;
  const other = [...o.statements].sort((a, b) => (b.last_at ?? "").localeCompare(a.last_at ?? ""))[0];
  return other ? other.location : null;
}

/** Выписки есть хоть где-то в компании — у карты без заправок это «в выписках её нет». */
export function companyHasStatements(o: CompanyFuelOverview): boolean {
  return o.statements.length > 0;
}

/** Обзор компании. Не прочитали — пусто и след в логе: экран покажет обычное пустое состояние. */
export async function getCompanyFuelOverview(orgId: string): Promise<CompanyFuelOverview> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fuel_company_overview", { p_org: orgId });
  if (error) {
    console.error("[fuel-audit] company overview:", error.message);
    return EMPTY;
  }
  return parseCompanyOverview(data);
}
