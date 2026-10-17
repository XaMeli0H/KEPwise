// Причина ремонта (263, решение владельца 16.10): четыре значения, обязательна при
// заведении. breakdown исторически «поломка» — теперь подписан «Ремонт»; accident —
// «Авария» (было «ДТП»). Старые ремонты свои значения сохраняют. Модуль без "use client":
// список и подписи нужны и серверным страницам, и формам.
import type { RepairCause } from "@/types/database";

/** Порядок — как в выпадающем списке формы. */
export const REPAIR_CAUSES: readonly RepairCause[] = ["breakdown", "maintenance", "wear", "accident"];

export const REPAIR_CAUSE_KEY: Record<RepairCause, string> = {
  breakdown: "repairCauseBreakdown",
  maintenance: "repairCauseMaintenance",
  wear: "repairCauseWear",
  accident: "repairCauseAccident",
};

export function isRepairCause(v: unknown): v is RepairCause {
  return typeof v === "string" && (REPAIR_CAUSES as readonly string[]).includes(v);
}

/** Ключ подписи; незнакомое значение (данные новее кода) — «Ремонт», а не сырой код. */
export function repairCauseKey(cause: string | null | undefined): string {
  return isRepairCause(cause) ? REPAIR_CAUSE_KEY[cause] : REPAIR_CAUSE_KEY.breakdown;
}
