// Разбор формы карточки сотрудника — то, что раньше жило в server action
// страницы (employees/[id]/page.tsx). Без I/O: проверяется тестом.
import { parseNumber } from "@/lib/import/values";
import { anchorForShown, yearMode, type VacationLedgerInput } from "@/lib/scheduling/vacation-ledger";

/**
 * Число из поля `type="number"`: браузер присылает его каноном с точкой
 * («8.33»), а parseNumber читает «8.333» как восемь тысяч (точка перед тремя
 * цифрами — разделитель тысяч в выгрузках). Канон — через Number, всё прочее
 * (запрос мимо формы, «8,5») — через parseNumber.
 */
export function parseFormNumber(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^[-+]?\d+(\.\d+)?$/.test(s)) return Number(s);
  return parseNumber(s);
}

/** Остаток отпуска к показу и в поле формы: не больше двух знаков после запятой. */
export function roundDays(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Ввод дней отпуска — шагом в полдня (спек 01.10: «Ввод — шаг 0,5»). */
export function roundHalfDay(n: number): number {
  return Math.round(n * 2) / 2;
}

/** Пусто или то же число, что показывали, — человек поле не трогал. */
function changedValue(raw: string, shownRaw: string): number | null {
  const value = parseFormNumber(raw);
  if (value == null) return null;
  const shown = parseFormNumber(shownRaw);
  if (shown != null && Math.abs(value - shown) < 0.005) return null;
  return value;
}

/**
 * Что записать в строку года `employee_vacation_years` из формы карточки.
 *
 * Оба поля («осталось сегодня» и «Resturlaub aus Y−1») предзаполнены расчётом;
 * пишем ТОЛЬКО то, что человек изменил. Пустое поле или то же число — ничего:
 * иначе любое сохранение карточки (телефон, адрес) «замораживало» бы расчёт
 * (ночной аудит 27.09, S1-H1; регрессия f389f76e).
 *
 *   - изменён остаток → якорь на сегодня; он покрывает всё, поэтому ручной
 *     перенос в том же сохранении не пишется;
 *   - «Berechnung übernehmen» (carryReset) → ручной перенос снимается;
 *   - изменён перенос → ручной перенос (≥ 0);
 *   - в году с якорем или legacy-поправкой перенос не участвует в расчёте и не
 *     пишется вовсе — ни ввод, ни сброс (форма его там не показывает);
 *   - договор с будущего года или стажёр без договора — вписывать нечего.
 * Ввод округляется до половины дня.
 */
export function vacationYearPatch(args: {
  balanceRaw: string;
  balanceShownRaw: string;
  carryRaw: string;
  carryShownRaw: string;
  carryReset: boolean;
  ledger: VacationLedgerInput;
  year: number;
  /** Сегодня по поясу фирмы (todayIn) — дата якоря, внутри `year`. */
  today: string;
}): { anchor?: { balance_days: number; balance_as_of: string }; carryover_override?: number | null } {
  const { ledger, year } = args;
  const base = ledger.baseYear;
  if (base === "pending" || (typeof base === "number" && base > year)) return {};

  const balance = changedValue(args.balanceRaw, args.balanceShownRaw);
  if (balance != null) {
    return { anchor: anchorForShown(roundHalfDay(balance), ledger.leaves, args.today, ledger.opts) };
  }

  if (yearMode(ledger.rows, year) !== "computed") return {};
  if (args.carryReset) return { carryover_override: null };
  const carry = changedValue(args.carryRaw, args.carryShownRaw);
  if (carry != null) return { carryover_override: Math.max(0, roundHalfDay(carry)) };
  return {};
}
