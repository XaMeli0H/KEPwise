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

/** `expected` без бумаги не двигается руками: его рождает жалоба, закрывает срок или бумага. */
export function allowedWarenschadenActions(s: WarenschadenStatus): WarenschadenAction[] {
  if (s === "open") return ["found", "lost", "rejected"];
  if (s === "expected") return [];
  return ["reopen"];
}
