// src/lib/fuel-audit/company-overview.ts — есть ли у фирмы выписки и когда обнуляли топливо.
//
// С 230 топливо одно на фирму и лежит в голове: «выписки загружены в другой локации» больше
// не бывает — из любой локации видны одни и те же заправки. Обзор нужен для двух вопросов:
// карточке карты без заправок — «выписки у фирмы есть, этой карты в них нет» (а не «загрузи
// выписку»), и пустому разделу после обнуления поддержкой — «данные обнулены», а не поломка.
// Обнуление тоже уровня компании (событие `fuel_reset` пишется в журнал головы).
//
// Читаем функцией 201/230 `fuel_company_overview`: право «Топливо» в компании, ответ —
// только имена локаций, момент последней загрузки и последнего обнуления. Ни строк, ни сумм.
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

/** У фирмы есть выписки — у карты без заправок это «в выписках её нет». */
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
