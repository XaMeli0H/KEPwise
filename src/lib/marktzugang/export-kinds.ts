// src/lib/marktzugang/export-kinds.ts — кому подают снимок выгрузки, по его виду.
//
// Вид снимка начинается с получателя: `bnetza_*`, `pq_*`, `client_*` (с 270).
// Старые снимки `gls_*` — история: их подавали GLS, и отметка «подано» к ним
// предлагается с тем же получателем (спек Р.5). Незнакомый вид — «другое», не
// молчаливая подмена.
import type { MaExportRecipient } from "@/types/database";
import { legacyListCode } from "@/lib/org/client-legacy";

const RECIPIENT_OF_PREFIX: Readonly<Record<string, MaExportRecipient>> = {
  bnetza: "BNETZA",
  pq: "PQKEP",
  client: "AUFTRAGGEBER",
  gls: "GLS",
};

export function recipientOfSnapshotKind(kind: string): MaExportRecipient {
  const prefix = kind.split("_")[0];
  return Object.prototype.hasOwnProperty.call(RECIPIENT_OF_PREFIX, prefix) ? RECIPIENT_OF_PREFIX[prefix] : "OTHER";
}

/** Кому записывают НОВУЮ отметку «подано»: старое «GLS» — только история, новая пишет `AUFTRAGGEBER`. */
const SUBMISSION_RECIPIENTS: readonly MaExportRecipient[] = ["BNETZA", "PQKEP", "AUFTRAGGEBER", "OTHER"];

/**
 * Получатель новой отметки: из формы (открытая до выпуска вкладка ещё шлёт
 * «GLS» — это тот же заказчик) или по виду снимка. Чужое значение — null.
 */
export function submissionRecipient(value: string): MaExportRecipient | null {
  const v = legacyListCode(value);
  return (SUBMISSION_RECIPIENTS as readonly string[]).includes(v) ? (v as MaExportRecipient) : null;
}
