// src/lib/fuel-audit/company-check.ts — «эта выписка уже лежит в другой локации компании».
//
// Выписку и счёт Hoyer получает ФИРМА, топливо по депо не делится (решение владельца 28.09).
// Уникальность выписки (отпечаток файла, 151), номера счёта (168) и строки (tx_key) держится
// на organization_id: та же выписка, загруженная второй раз в депо, проходила как новая, и
// заправки вместе с лимитом карт задваивались — строки резолвер 201 привязывает к картам
// всей компании. Проверяем по компании функцией `fuel_company_statement_check`: право записи
// «Топливо» здесь; ответ — только имя локации и число строк, сами строки чужой локации не
// приходят.
import { createClient } from "@/lib/supabase/server";
import { loadCompanyCards } from "./query";

export type CompanyDuplicate = { error: "fuelStatementInOtherLocation"; location: string };

type CheckRaw = {
  file_location?: string | null;
  invoice_location?: string | null;
  rows_elsewhere?: number | null;
  rows_location?: string | null;
};

/**
 * Ответ функции → отказ или `null`. Любое совпадение — отказ целиком, а не «пропустить
 * знакомые строки»: половина выписки в одной локации, половина в другой — ровно то
 * расщепление топлива по депо, которого владелец не хочет. Человеку называем локацию,
 * где выписка уже есть: грузить её надо туда.
 */
export function companyDuplicateFrom(raw: unknown): CompanyDuplicate | null {
  const r = (raw ?? {}) as CheckRaw;
  const location = r.file_location || r.invoice_location || ((r.rows_elsewhere ?? 0) > 0 ? r.rows_location : null);
  if (!location) return null;
  return { error: "fuelStatementInOtherLocation", location };
}

/**
 * Проверка по компании. `undefined` — прочитать не удалось: вызывающий отказывает «Ошибкой»,
 * а не грузит вслепую (неполная проверка = задвоенные заправки).
 */
export async function companyDuplicate(
  orgId: string,
  input: { sha: string; invoiceNo?: string; keys: readonly string[] },
): Promise<CompanyDuplicate | null | undefined> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fuel_company_statement_check", {
    p_org: orgId,
    p_sha: input.sha,
    p_invoice_no: input.invoiceNo ?? "",
    p_keys: [...new Set(input.keys)],
  });
  if (error) {
    console.error("[fuel-audit] company duplicate check:", error.message);
    return undefined;
  }
  return companyDuplicateFrom(data);
}

/**
 * Живая карта с этим номером уже есть в ДРУГОЙ локации компании (201, ревью S6). Своя
 * локация ловится уникальным индексом; соседняя — нет, а резолвер узнаёт карту по номеру
 * во всей компании: вторая живая карта с тем же номером забрала бы заправки первой (при
 * загрузке в её локацию побеждает «своя»). Правило то же, что у переноса карты (198,
 * `card_number_taken`) и у резолвера (`pickCard`): провайдер без учёта регистра, номер без
 * пробелов по краям, архивные не в счёт.
 */
export function cardNumberElsewhere(
  cards: readonly { organization_id?: string; provider: string; card_number: string; status: string }[],
  orgId: string,
  provider: string,
  number: string,
): boolean {
  const p = provider.trim().toLowerCase();
  const n = number.trim();
  return cards.some(
    (c) =>
      c.organization_id !== undefined && c.organization_id !== orgId && c.status !== "archived" &&
      c.provider.trim().toLowerCase() === p && c.card_number.trim() === n,
  );
}

/**
 * Та же проверка с чтением карт компании — для путей, где номер карты становится «живым»
 * не заведением: правка номера (`updateCard`), возврат из архива (`setCardStatus`), откат
 * импорта со старым номером из снимка. `undefined` — прочитать не удалось: вызывающий
 * отказывает «Ошибкой», а не пишет вслепую (дубль номера тихо переписал бы привязку заправок).
 */
export async function companyCardNumberTaken(
  orgId: string,
  provider: string,
  number: string,
): Promise<boolean | undefined> {
  try {
    return cardNumberElsewhere(await loadCompanyCards(orgId), orgId, provider.trim() || "Hoyer", number);
  } catch (e) {
    console.error("[fuel-audit] company card number check:", e);
    return undefined;
  }
}
