// src/lib/briefings/employee-row.ts — как показать одну тему в карточке
// сотрудника. Чистая функция: те же слова и цвета, что у карты покрытия и
// групп (DT3, DT5), чтобы карточка не спорила с соседним экраном.
import type { EmployeeBriefingRow } from "./query";

export type EmployeeRowTone = "ok" | "soon" | "bad" | "calm";

export interface EmployeeRowView {
  /** Засчитана ли тема в «x/y»: действующая подпись под СВОИМ бланком. */
  counted: boolean;
  tone: EmployeeRowTone;
  /** Ключ словаря главной пометки. */
  labelKey: string;
  /** Какую дату показать рядом: подписи или «провести до». */
  date: string | null;
}

export function employeeRowView(row: Pick<EmployeeBriefingRow, "state" | "lastDate" | "dueOn" | "otherForm" | "firstDue">): EmployeeRowView {
  // Подписан бланк другой должности (DT3) — не «просрочен» и не «не проведён».
  if (row.otherForm) return { counted: false, tone: "bad", labelKey: "briefingOtherForm", date: row.lastDate };
  if (!row.lastDate) {
    // Тема 8 в первый год (DT5): серое «Провести до …» → жёлтое за 30 дней →
    // красное после срока.
    if (row.firstDue) return { counted: false, tone: "calm", labelKey: "briefingFirstDue", date: row.dueOn };
    if (row.state === "due_soon") return { counted: false, tone: "soon", labelKey: "briefingFirstDue", date: row.dueOn };
    return { counted: false, tone: "bad", labelKey: "empBriefingNotDone", date: null };
  }
  if (row.state === "overdue") return { counted: false, tone: "bad", labelKey: "empBriefingOverdue", date: row.lastDate };
  if (row.state === "due_soon") return { counted: true, tone: "soon", labelKey: "empBriefingDueSoon", date: row.lastDate };
  return { counted: true, tone: "ok", labelKey: "", date: row.lastDate };
}
