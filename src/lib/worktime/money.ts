/**
 * Деньги месяца (§ 6.4 спека): минимум к оплате и вердикт. Чистый модуль: без I/O.
 *
 * Центы для показа округляются `Math.round(минуты × ставка / 60)`, но вердикт «прошли / нет»
 * никогда не опирается на округлённое: сравниваются точные дроби (оклад × 60 против
 * минуты × ставка), чтобы округление не играло на пользу работодателя.
 *
 * Из `checks.ts` берётся только тип Finding (обратного импорта быть не должно: цикл).
 */
import type { Finding } from "./checks";
import type { PayTerm, WageRate } from "./rates";

export interface MoneyInput {
  /** Чистые отработанные минуты месяца. */
  workedMinutes: number;
  /** Оплачиваемые минуты отсутствия (отпуск, больничный по договору); null — часов по договору нет. */
  absenceMinutes: number | null;
  rate: WageRate | null;
  term: PayTerm | null;
  /** Брутто месяца; 0 — это данные, null — «не внесено». */
  grossCents: number | null;
  /**
   * Почему absenceMinutes null: нет часов по договору (по умолчанию) или у дня SU не указаны
   * часы отсутствия — тогда «не указаны часы по договору» было бы неправдой.
   */
  absenceUnknown?: "no_contract_hours" | "absence_hours_missing";
}

export interface MoneyResult {
  /** За отработанное. null — нет ставки на месяц. */
  minimumCents: number | null;
  /** За оплачиваемое отсутствие. null — нет ставки или нет часов по договору. */
  absenceMinimumCents: number | null;
  verdict: "pass" | "fail" | "rate_ok_hours_unknown" | "rate_low" | "none";
  /** Сколько не хватает до минимума, только при `fail`. */
  shortfallCents: number | null;
  basis: "gross" | "monthly" | "hourly" | "none";
  reason: "no_rate" | "no_contract_hours" | "absence_hours_missing" | null;
}

/** Показываемые центы за минуты по ставке. */
function cents(minutes: number, wageCents: number): number {
  return Math.round((minutes * wageCents) / 60);
}

export function money(input: MoneyInput): MoneyResult {
  const { workedMinutes, absenceMinutes, rate, term, grossCents } = input;

  if (!rate) {
    return {
      minimumCents: null,
      absenceMinimumCents: null,
      verdict: "none",
      shortfallCents: null,
      basis: "none",
      reason: "no_rate",
    };
  }

  const wage = rate.wageCents;
  const reason = absenceMinutes === null ? (input.absenceUnknown ?? "no_contract_hours") : null;
  const result: MoneyResult = {
    minimumCents: cents(workedMinutes, wage),
    absenceMinimumCents: absenceMinutes === null ? null : cents(absenceMinutes, wage),
    verdict: "none",
    shortfallCents: null,
    basis: "none",
    reason,
  };

  const minutes = workedMinutes + (absenceMinutes ?? 0);

  // Оклад или брутто: платёж ÷ часы ≥ ставка ⇔ платёж × 60 ≥ минуты × ставка (точно, в целых).
  const verdictFor = (paidCents: number, basis: "gross" | "monthly"): MoneyResult => {
    if (paidCents * 60 >= minutes * wage) {
      // absenceMinutes === null: оплачиваемые дни отсутствия есть, а часов по ним нет. Проверка
      // только по отработанному завышает почасовую оплату и может ложно «пройти» — вердикта нет.
      // Провал же остаётся провалом: больше часов оплату только снижают (недостача — нижняя оценка).
      if (absenceMinutes === null) return { ...result, verdict: "none", basis };
      return { ...result, verdict: "pass", basis };
    }
    // ceil: при провале недостача всегда ≥ 1 цента, округление ей не вредит
    const required = Math.ceil((minutes * wage) / 60);
    return { ...result, verdict: "fail", basis, shortfallCents: required - paidCents };
  };

  if (grossCents !== null) return verdictFor(grossCents, "gross");
  if (term?.kind === "monthly") return verdictFor(term.amountCents, "monthly");
  if (term?.kind === "hourly") {
    // Ставка в порядке — не значит, что оплачены все часы; это видно только по брутто.
    return { ...result, basis: "hourly", verdict: term.amountCents >= wage ? "rate_ok_hours_unknown" : "rate_low" };
  }
  return result;
}

/**
 * Мини-джоб: заработок выше границы месяца. Заработок — внесённый (брутто), иначе
 * отработанное × минималка. Только для `mini_job`; нет ставки — молчим.
 */
export function minijobFinding(input: {
  employmentType: string;
  earningsCents: number | null;
  workedMinutes: number;
  rate: WageRate | null;
}): Finding | null {
  if (input.employmentType !== "mini_job" || !input.rate) return null;
  const limit = input.rate.minijobLimitCents;
  const { earningsCents, workedMinutes } = input;
  const over =
    earningsCents !== null
      ? earningsCents > limit
      : workedMinutes * input.rate.wageCents > limit * 60; // точное сравнение, без округления
  if (!over) return null;
  const earnings = earningsCents ?? cents(workedMinutes, input.rate.wageCents);
  return { code: "M-MINIJOB", severity: "W", params: { earningsCents: earnings, limitCents: limit } };
}
