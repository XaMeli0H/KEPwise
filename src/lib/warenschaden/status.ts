import type {
  WarenschadenFault,
  WarenschadenFileKind,
  WarenschadenKind,
  WarenschadenStatus,
} from "@/types/database";

export type WarenschadenAction = "found" | "lost" | "rejected" | "reopen";

export const WARENSCHADEN_STATUSES: readonly WarenschadenStatus[] = [
  "expected", "open", "found", "lost", "rejected", "no_consequence",
];
export const WARENSCHADEN_KINDS: readonly WarenschadenKind[] = ["lost", "damaged"];
export const WARENSCHADEN_FAULTS: readonly WarenschadenFault[] = ["light", "medium", "gross", "intent"];
export const WARENSCHADEN_FILE_KINDS: readonly WarenschadenFileKind[] = [
  "uhb", "paketdaten", "task_report", "invoice", "rve", "other",
];

export function isWarenschadenClosed(s: WarenschadenStatus): boolean {
  return s === "found" || s === "lost" || s === "rejected" || s === "no_consequence";
}

/**
 * `expected` без бумаги не двигается руками: его рождает жалоба, закрывает срок или бумага.
 * «Без последствий» без бумаги (`received_on` пуст — закрыто кроном из `expected`) в поиск
 * не возвращается: искать нечего, в `open` его переводит только пришедшая бумага.
 * `hasPaper` обязателен — экран и действие решают по одному правилу.
 */
export function allowedWarenschadenActions(s: WarenschadenStatus, opts: { hasPaper: boolean }): WarenschadenAction[] {
  if (s === "open") return ["found", "lost", "rejected"];
  if (s === "expected") return [];
  if (s === "no_consequence" && !opts.hasPaper) return [];
  return ["reopen"];
}
