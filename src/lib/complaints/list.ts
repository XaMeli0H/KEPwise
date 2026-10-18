// src/lib/complaints/list.ts — вкладки списка жалоб и порядок строк (спек «Экраны → Список»).
import type { ComplaintDriverSource, ComplaintStatus } from "@/types/database";
import { isClosed } from "./status";

export type ComplaintView = "active" | "waiting" | "closed";

export const COMPLAINT_VIEWS: readonly ComplaintView[] = ["active", "waiting", "closed"];

export function parseComplaintView(v: string | undefined): ComplaintView {
  return v === "waiting" || v === "closed" ? v : "active";
}

/** Вкладка жалобы: открытая — «Активные», ответ дан — «Ждут Auftraggeber», остальное — «Закрытые». */
export function complaintView(status: ComplaintStatus): ComplaintView {
  if (status === "open") return "active";
  if (status === "waiting_client") return "waiting";
  return isClosed(status) ? "closed" : "active";
}

type Sortable = {
  id: string;
  status: ComplaintStatus;
  due_at: string | null;
  due_legacy: boolean;
  kind: string;
  occurred_on: string;
  closed_at: string | null;
  updated_at: string;
};

/** Есть ли у строки срок, по которому её можно поставить в очередь. */
function hasDue(c: Sortable): boolean {
  return c.status === "open" && c.kind !== "information" && !c.due_legacy && Boolean(c.due_at);
}

const desc = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);

/**
 * Порядок строк вкладки. Активные — по сроку (ближний сверху, просроченные первыми),
 * бессрочные (Information, старые без срока) — в конце, свежие из них выше.
 * «Ждут Auftraggeber» — по последнему изменению. Закрытые — по дате закрытия.
 */
export function sortForView<T extends Sortable>(rows: T[], view: ComplaintView): T[] {
  const out = [...rows];
  if (view === "active") {
    out.sort((a, b) => {
      const da = hasDue(a);
      const db = hasDue(b);
      if (da !== db) return da ? -1 : 1;
      if (da && db && a.due_at !== b.due_at) return a.due_at! < b.due_at! ? -1 : 1;
      return desc(a.occurred_on, b.occurred_on) || (a.id < b.id ? -1 : 1);
    });
  } else if (view === "waiting") {
    out.sort((a, b) => desc(a.updated_at, b.updated_at) || (a.id < b.id ? -1 : 1));
  } else {
    out.sort(
      (a, b) =>
        desc(a.closed_at ?? a.updated_at, b.closed_at ?? b.updated_at) || (a.id < b.id ? -1 : 1),
    );
  }
  return out;
}

/**
 * Водителя надо перепроверить: он взят из текущего закрепления тура (журнала нет)
 * или найден по дате поступления, потому что даты доставки не было.
 */
export function driverNeedsCheck(c: {
  driver_id: string | null;
  driver_source: ComplaintDriverSource | null;
  driver_by_received_date: boolean;
}): boolean {
  if (!c.driver_id || c.driver_source === "manual") return false;
  return c.driver_source === "regular_current" || c.driver_by_received_date;
}
