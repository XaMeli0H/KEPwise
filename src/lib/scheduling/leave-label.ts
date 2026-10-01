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
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function leaveEmployeeVacation(
  cur: VacationYearBalance | null,
  next: VacationYearBalance | null,
): LeaveEmployeeVacation {
  return {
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
): { key: "vacationLeft" | "leaveRemainingWithCarry" | "leaveRemainingCarryUnknown"; params: Record<string, number> } | null {
  if (v.remaining == null) return null;
  if (v.carryUnknown && v.carryFrom != null) {
    return { key: "leaveRemainingCarryUnknown", params: { days: v.remaining, year: v.carryFrom } };
  }
  if (v.carryLeft != null && v.carryFrom != null) {
    return { key: "leaveRemainingWithCarry", params: { days: v.remaining, carry: v.carryLeft, year: v.carryFrom } };
  }
  return { key: "vacationLeft", params: { days: v.remaining } };
}
