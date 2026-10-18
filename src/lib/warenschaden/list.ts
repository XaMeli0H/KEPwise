import type { WarenschadenStatus } from "@/types/database";
import { isWarenschadenClosed } from "./status";

export type WarenschadenView = "expected" | "open" | "closed";
export const WARENSCHADEN_VIEWS: readonly WarenschadenView[] = ["expected", "open", "closed"];

export function parseWarenschadenView(v?: string): WarenschadenView {
  return WARENSCHADEN_VIEWS.find((x) => x === v) ?? "open";
}

export function warenschadenView(status: WarenschadenStatus): WarenschadenView {
  if (status === "expected") return "expected";
  return isWarenschadenClosed(status) ? "closed" : "open";
}

type Sortable = {
  id: string;
  status: WarenschadenStatus;
  search_due_at: string | null;
  created_at: string;
  closed_at: string | null;
  status_changed_at: string;
};

/** `open` — горящие сверху; без срока (не бывает, но на всякий случай) — в конец. */
export function sortWarenschaden<T extends Sortable>(rows: T[], view: WarenschadenView): T[] {
  const out = [...rows];
  if (view === "open") {
    return out.sort((a, b) => {
      const x = a.search_due_at ?? "9999";
      const y = b.search_due_at ?? "9999";
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }
  const key = (r: T) => (view === "expected" ? r.created_at : (r.closed_at ?? r.status_changed_at));
  return out.sort((a, b) => (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : 0));
}

/**
 * Порядок для ассистента (срез MAX_ROWS): сначала `open` по сроку поиска (горящие сверху),
 * затем `expected` (свежие первыми), затем закрытые — свежие первыми. Иначе срез по дате
 * поступления отрезал бы горящее требование прошлого месяца ради вчерашних закрытых.
 */
export function sortForAssistant<T extends Sortable>(rows: T[]): T[] {
  const by = (v: WarenschadenView) => sortWarenschaden(rows.filter((r) => warenschadenView(r.status) === v), v);
  return [...by("open"), ...by("expected"), ...by("closed")];
}

/**
 * Сколько дней осталось до закрытия «ohne Folgen» (не меньше 0). `createdOn` — день
 * создания по календарю фирмы (`dateIn(created_at, tz)`), а не ISO-метка: в UTC ночью
 * по Берлину это ещё вчера, и счётчик врал бы на день.
 */
export function expectedDaysLeft(createdOn: string, expectDays: number, today: string): number {
  const t = (x: string) => {
    const [y, m, d] = x.slice(0, 10).split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.max(0, Math.round((t(createdOn) + expectDays * 86_400_000 - t(today)) / 86_400_000));
}
