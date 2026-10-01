// src/lib/scheduling/leave-label.ts
// Остаток отпуска для списка сотрудников в «Отсутствиях» и подсказки
// оплачиваемых дней (спек 01.10, «/scheduling» и «Подсказка оплачиваемого»).
// Чистая логика: в клиент уходят только эти числа — ни отпуска, ни строки лет.
import type { VacationYearBalance } from "./vacation-ledger";

export interface LeaveEmployeeVacation {
  /** Год остатка (по поясу фирмы); null — гроссбуха нет. */
  year: number | null;
  /** Остаток текущего года (с переносом); null — права нет и якоря нет. */
  remaining: number | null;
  /** Остаток следующего года — для заявки через Новый год. */
  remainingNext: number | null;
  /**
   * Перенос в следующий год считается сам из остатка этого: оплаченные в этом
   * году дни заявки его уменьшат. Ручной, неизвестный перенос или год с
   * якорем/поправкой — не связан.
   */
  nextCarryLinked: boolean;
  /** Год, из которого перенос (текущий − 1); null — года нет. */
  carryFrom: number | null;
  /** Сколько переноса ещё не израсходовано; null — показывать нечего. */
  carryLeft: number | null;
  carryUnknown: boolean;
  /** Дата якоря текущего года: отпуск до неё уже учтён во вписанной цифре. */
  anchorDate: string | null;
  /**
   * Права в этом году нет и быть не может: стажёр без договора или договор с
   * будущего года (balanceEditable). «noch 0 Tage» читалось бы как «всё
   * отгулял» — показываем «ab Vertrag» (/qa 01.10).
   */
  notYet?: boolean;
  /** Ушёл (дата ухода позади): остаток — «bei Austritt offen», а не «noch». */
  exited?: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function leaveEmployeeVacation(
  cur: VacationYearBalance | null,
  next: VacationYearBalance | null,
  opts: { notYet?: boolean; exited?: boolean } = {},
): LeaveEmployeeVacation {
  return {
    notYet: Boolean(opts.notYet),
    exited: Boolean(opts.exited),
    year: cur ? cur.year : null,
    remaining: cur ? round2(cur.remaining) : null,
    remainingNext: cur && next ? round2(next.remaining) : null,
    nextCarryLinked: next != null && next.mode === "computed" && !next.carryIsManual && !next.carryUnknown,
    carryFrom: cur ? cur.year - 1 : null,
    carryLeft: cur && cur.mode === "computed" && cur.carryLeft > 0 ? round2(cur.carryLeft) : null,
    carryUnknown: cur?.mode === "computed" && cur.carryUnknown,
    anchorDate: cur?.mode === "anchor" ? (cur.anchor?.date ?? null) : null,
  };
}

/** Подпись остатка к имени: «noch 20 Tage (4 aus 2026)» / «(Rest 2026 ?)». */
export function remainingLabel(
  v: LeaveEmployeeVacation,
): {
  key: "vacationLeft" | "leaveRemainingWithCarry" | "leaveRemainingCarryUnknown" | "vacationNotYet" | "leaveRemainingAtExit";
  params: Record<string, number>;
} | null {
  if (v.notYet) return { key: "vacationNotYet", params: {} };
  if (v.remaining == null) return null;
  if (v.exited) return { key: "leaveRemainingAtExit", params: { days: v.remaining } };
  if (v.carryUnknown && v.carryFrom != null) {
    return { key: "leaveRemainingCarryUnknown", params: { days: v.remaining, year: v.carryFrom } };
  }
  if (v.carryLeft != null && v.carryFrom != null) {
    return { key: "leaveRemainingWithCarry", params: { days: v.remaining, carry: v.carryLeft, year: v.carryFrom } };
  }
  return { key: "vacationLeft", params: { days: v.remaining } };
}

/**
 * Текст предупреждения под формой отпуска (LeaveSplitHint): какие дни
 * оплачиваемые, какие — за свой счёт. null — предупреждать не о чем.
 *   notYet           — права ещё нет (стажёр/договор с будущего года): «erst ab
 *                      Vertrag», а не «0 bezahlt, N unbezahlt» (/qa 01.10);
 *   carryUnknownYear — перенос неизвестен: остаток занижен, говорим об этом.
 */
export function splitHintMessage(
  split: { paid: number; unpaid: number } | null,
  b: { notYet?: boolean; carryUnknownYear?: number | null },
): { key: "leaveSplitNotYet" | "leaveSplitCarryUnknown" | "leaveSplitWarning"; params: Record<string, number> } | null {
  if (!split || split.unpaid <= 0) return null;
  if (b.notYet) return { key: "leaveSplitNotYet", params: { unpaid: split.unpaid } };
  if (b.carryUnknownYear != null) {
    return { key: "leaveSplitCarryUnknown", params: { year: b.carryUnknownYear, paid: split.paid, unpaid: split.unpaid } };
  }
  return { key: "leaveSplitWarning", params: { paid: split.paid, unpaid: split.unpaid } };
}
