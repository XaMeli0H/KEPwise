// Разбор формы карточки сотрудника — то, что раньше жило в server action
// страницы (employees/[id]/page.tsx). Без I/O: проверяется тестом.
import { parseNumber } from "@/lib/import/values";
import {
  anchorForShown,
  balanceEditable,
  leavingYear,
  yearMode,
  type VacationLedgerInput,
} from "@/lib/scheduling/vacation-ledger";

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

export type VacationYearPatch = {
  anchor?: { balance_days: number; balance_as_of: string };
  carryover_override?: number | null;
  /** Снять якорь года: balance_days/balance_as_of → null. */
  anchorReset?: true;
};

/** Человек что-то поменял в отпуске (патч не пуст). */
export function patchTouchesVacation(p: VacationYearPatch): boolean {
  return p.anchor !== undefined || p.carryover_override !== undefined || p.anchorReset === true;
}

/**
 * Форму открыли в одном году, а сохранили уже в другом (полночь 31.12): поля
 * отпуска показывали год формы, а запись пошла бы в год сервера — остаток
 * прошлого года стал бы якорем нового. Тогда отпуск не пишем, остальное
 * сохраняем и говорим об этом. Пустой/кривой год формы (старая вкладка до
 * выпуска) — не сверяем.
 */
export function vacationYearStale(postedYearRaw: string, serverYear: number, patch: VacationYearPatch): boolean {
  if (!/^\d{4}$/.test(postedYearRaw.trim())) return false;
  return Number(postedYearRaw) !== serverYear && patchTouchesVacation(patch);
}

/**
 * Что записать в строку года `employee_vacation_years` из формы карточки.
 *
 * Оба поля («осталось сегодня» и «Resturlaub aus Y−1») предзаполнены расчётом;
 * пишем ТОЛЬКО то, что человек изменил. Пустое поле или то же число — ничего:
 * иначе любое сохранение карточки (телефон, адрес) «замораживало» бы расчёт
 * (ночной аудит 27.09, S1-H1; регрессия f389f76e).
 *
 *   - «Berechnung übernehmen» у года с якорем (anchorReset) → якорь снимается,
 *     год снова считается сам; галочка сильнее числа в поле (оно предзаполнено
 *     тем же якорем);
 *   - изменён остаток → якорь на сегодня; он покрывает всё, поэтому ручной
 *     перенос в том же сохранении не пишется;
 *   - «Berechnung übernehmen» (carryReset) → ручной перенос снимается;
 *   - изменён перенос → ручной перенос (≥ 0);
 *   - в году с якорем или legacy-поправкой перенос не участвует в расчёте и не
 *     пишется вовсе — ни ввод, ни сброс (форма его там не показывает);
 *   - договор с будущего года или стажёр без договора — вписывать нечего;
 *   - ушёл (дата ухода позади) — тоже: у года после ухода баланса нет, а в
 *     год ухода число уже «offen bei Austritt».
 * Ввод округляется до половины дня.
 */
export function vacationYearPatch(args: {
  balanceRaw: string;
  balanceShownRaw: string;
  carryRaw: string;
  carryShownRaw: string;
  carryReset: boolean;
  /** «Berechnung übernehmen» у вписанного остатка (год с якорем). */
  anchorReset?: boolean;
  ledger: VacationLedgerInput;
  year: number;
  /** Сегодня по поясу фирмы (todayIn) — дата якоря, внутри `year`. */
  today: string;
}): VacationYearPatch {
  const { ledger, year } = args;
  if (!balanceEditable(ledger.baseYear, year)) return {};
  const ly = leavingYear(ledger);
  if (ly != null && ly < year) return {};
  // Ушёл (дата ухода позади) — остаток «на сегодня» уже «offen bei Austritt»,
  // форма полей не показывает; запрос мимо формы тоже ничего не пишет.
  const until = ledger.opts.employedUntil;
  if (until && /^\d{4}-\d{2}-\d{2}$/.test(until) && until < args.today) return {};

  if (args.anchorReset && yearMode(ledger.rows, year) === "anchor") return { anchorReset: true };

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

export type VacationYearBefore = {
  balance_days: number | null;
  balance_as_of: string | null;
  carryover_override: number | null;
} | null;

export interface VacationYearWritePlan {
  fields: Record<string, unknown>;
  action: "vacation_anchor_set" | "vacation_anchor_cleared" | "vacation_carry_set";
  before: unknown;
  after: unknown;
  /** Снять якорь у существующей строки (update), а не upsert. */
  anchorClear: boolean;
}

/**
 * Что записать в строку года и что — в журнал (спек 01.10, «Хранение»). null —
 * писать нечего. `balanceShownRaw` — остаток, который форма показывала: у
 * ПЕРВОГО якоря года «до» — это посчитанное число, а не null, иначе журнал не
 * отвечает на вопрос «сколько было до правки кадровика» (/qa 01.10).
 */
export function vacationYearWritePlan(
  write: VacationYearPatch,
  before: VacationYearBefore,
  balanceShownRaw: string,
): VacationYearWritePlan | null {
  const anchorBefore =
    before?.balance_days != null
      ? { balance_days: Number(before.balance_days), balance_as_of: before.balance_as_of }
      : null;
  if (write.anchorReset) {
    // Якоря нет (соседняя вкладка уже сняла) — снимать нечего.
    if (!anchorBefore) return null;
    return {
      fields: { balance_days: null, balance_as_of: null },
      action: "vacation_anchor_cleared",
      before: anchorBefore,
      after: null,
      anchorClear: true,
    };
  }
  if (write.anchor) {
    const shown = parseFormNumber(balanceShownRaw);
    return {
      fields: write.anchor,
      action: "vacation_anchor_set",
      before: anchorBefore ?? (shown == null ? null : { computed_remaining: roundDays(shown) }),
      after: write.anchor,
      anchorClear: false,
    };
  }
  if (write.carryover_override !== undefined) {
    const carryBefore = before?.carryover_override == null ? null : Number(before.carryover_override);
    // «Berechnung übernehmen» там, где ручного переноса и не было, — строку не заводим.
    if (write.carryover_override === null && carryBefore === null) return null;
    return {
      fields: { carryover_override: write.carryover_override },
      action: "vacation_carry_set",
      before: carryBefore,
      after: write.carryover_override,
      anchorClear: false,
    };
  }
  return null;
}
