// src/lib/fuel-audit/company-check.ts — номер топливной карты, уже живой в другой локации компании.
//
// Карты остаются в локациях (их выдают в депо, подпись — там же), а топливо с 230 одно на
// фирму: резолвер узнаёт карту по номеру во всей компании. Поэтому второй живой номер в
// соседней локации — не «своё дело депо», а кража заправок у первой карты.
//
// Здесь же до 230 жила сверка «эта выписка уже загружена в другой локации»
// (`fuel_company_statement_check`, 201). Она снята: выписки, счета и заправки лежат только в
// голове, и повторную загрузку ловят уникальность файла, номера счёта и `tx_key` там же —
// проверки `alreadyLoaded` / `invoiceNoLoaded` в действиях загрузки. Функция базы оставлена
// с ответом «нигде» только ради старого кода до его обновления; звать её незачем.
import { loadCompanyCards } from "./query";

/**
 * Живая карта с этим номером уже есть в ДРУГОЙ локации компании (201, ревью S6). Своя
 * локация ловится уникальным индексом; соседняя — нет, а резолвер узнаёт карту по номеру
 * во всей компании: вторая живая карта с тем же номером забрала бы заправки первой (при
 * пересчёте из её локации побеждает «своя»). Правило то же, что у переноса карты (198,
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
