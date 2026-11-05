import type { DfzState } from "@/types/database";
import type { DfzCopy } from "./copies";

// Правила переходов DFZ (спек §5, §8): что можно записать в журнал при данном состоянии.
// Возвращают null — можно, или ключ ошибки словаря. Никакого I/O: действие
// src/lib/actions/dfz.ts читает журнал и зовёт эти функции до записи.

export type DfzRefusal =
  | "errDfzNotActive"
  | "errDfzCopyExists"
  | "errDfzNoCopy"
  | "errDfzBeforeLast"
  | "errDfzEmployeeArchived"
  | "errDfzAlreadyActive"
  | "errDfzNeedNewQr"
  | "errDfzNoQr"
  | "errDfzReliefBeforeIssue"
  | "errDfzDriverWaived"
  | "errDfzVoidCopiesFirst";

function copyOf(copies: readonly DfzCopy[], employeeId: string): DfzCopy | undefined {
  return copies.find((c) => c.employeeId === employeeId);
}

/** Копия «на руках» — ждёт подтверждения или подтверждена (не «без приложения»). */
function inHand(c: DfzCopy | undefined): boolean {
  return c?.status === "pending" || c?.status === "confirmed";
}

/** Дата не раньше последнего неотменённого события (по оригиналу или по паре). */
export function notBefore(on: string, last: string | null): DfzRefusal | null {
  return last && on < last ? "errDfzBeforeLast" : null;
}

/**
 * Выдать копию: оригинал в приложении, сотрудник не в архиве, копии у него ещё нет,
 * дата не раньше последней записи ПО ЭТОЙ ПАРЕ (копии независимы по людям — ввод задним
 * числом за подменного проходит) и не раньше последнего события оригинала: копия раньше
 * активации — копия с оригинала, которого ещё не было. `lastPairDate` =
 * lastDateForPair(events, employeeId), `lastOriginalDate` = lastOriginalDate(events).
 */
export function canIssue(i: {
  state: DfzState;
  copies: readonly DfzCopy[];
  employeeId: string;
  employeeArchived: boolean;
  on: string;
  lastPairDate: string | null;
  lastOriginalDate: string | null;
}): DfzRefusal | null {
  if (i.state !== "active") return "errDfzNotActive";
  if (i.employeeArchived) return "errDfzEmployeeArchived";
  if (inHand(copyOf(i.copies, i.employeeId))) return "errDfzCopyExists";
  return notBefore(i.on, i.lastPairDate) ?? notBefore(i.on, i.lastOriginalDate);
}

/** Отозвать — только копию на руках. */
export function canRevoke(copies: readonly DfzCopy[], employeeId: string): DfzRefusal | null {
  return inHand(copyOf(copies, employeeId)) ? null : "errDfzNoCopy";
}

/** «Водитель получил» — только у копии, ждущей подтверждения. */
export function canConfirm(copies: readonly DfzCopy[], employeeId: string): DfzRefusal | null {
  return copyOf(copies, employeeId)?.status === "pending" ? null : "errDfzNoCopy";
}

/** «Без приложения» — пока копии на руках нет. Повтор отметки действие гасит само. */
export function canWaive(copies: readonly DfzCopy[], employeeId: string): DfzRefusal | null {
  return inHand(copyOf(copies, employeeId)) ? "errDfzCopyExists" : null;
}

/** «QR-код получен»: из none / invalid / qr_issued (новый QR взамен просроченного). */
export function canMarkQr(state: DfzState): DfzRefusal | null {
  return state === "active" ? "errDfzAlreadyActive" : null;
}

/** «Отсканирован» / «Уже в приложении»: из none и qr_issued; из invalid — только через новый QR. */
export function canActivate(state: DfzState): DfzRefusal | null {
  if (state === "active") return "errDfzAlreadyActive";
  if (state === "invalid") return "errDfzNeedNewQr";
  return null;
}

/** «QR не использован»: qr_issued → none. */
export function canDiscardQr(state: DfzState): DfzRefusal | null {
  return state === "qr_issued" ? null : "errDfzNoQr";
}

/** «Оригинал удалён / недействителен» — у оригинала в приложении. */
export function canInvalidate(state: DfzState): DfzRefusal | null {
  return state === "active" ? null : "errDfzNotActive";
}

/** «Подмена до»: пусто — можно; иначе ISO-дата не раньше дня выдачи. */
export function reliefUntilError(reliefUntil: string | null | undefined, on: string): DfzRefusal | null {
  if (!reliefUntil) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reliefUntil) || reliefUntil < on) return "errDfzReliefBeforeIssue";
  return null;
}
