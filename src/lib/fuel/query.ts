// src/lib/fuel/query.ts
// Серверное чтение журнала пробега для раздела «Топливо». RLS ограничивает строки
// организацией зрителя.
//
// Здесь жил старый месячный «Учёт по машинам» (`fuel_entries`: список машин, история,
// выгрузка) — он убран вместе с экранами (спек 2026-10-11, § 5). Месячный расход теперь
// считает `src/lib/fuel-audit/monthly-fuel.ts` по заправкам; таблица `fuel_entries` осталась
// историей, её читают досье машины и ассистент.
import { createClient } from "@/lib/supabase/server";
import type { ReportDb } from "@/lib/reports/export-db-server";
import { authorNames } from "@/lib/auth/authors";
import { canVoidSource } from "@/lib/fuel-audit/odometer-journal";
import type { OdometerJournalEntry } from "@/lib/inspection/odometer";

/** Сколько ручных показаний показываем в журнале пробега машины: год с запасом. */
const MANUAL_POINTS_LIMIT = 15;

/**
 * Ручные показания пробега машины — для экрана месяца аудита, где их и аннулируют.
 *
 * Ночной аудит 27.09: неверную точку можно было аннулировать только на карточке обхода
 * (`/inspection/[id]`), куда роль «только Топливо» не пускают, и там видны лишь пять
 * последних точек — а телематика пишет по точке в сутки, так что точка прошлого месяца
 * туда не попадала. Здесь — только то, что вообще можно аннулировать (решение 31:
 * `manual` и исторический `monthly_round`), вместе с уже аннулированными: человек должен
 * видеть, что его отмена легла.
 */
export async function getManualOdometerPoints(
  orgId: string,
  vehicleId: string,
  /**
   * Служебный клиент `companyScope` — для машины другой локации: RLS журнала человеку
   * другой локации ничего не отдаст.
   */
  db?: ReportDb,
): Promise<OdometerJournalEntry[]> {
  const supabase = db ?? (await createClient());
  const { data, error } = await supabase
    .from("vehicle_odometer_entries")
    .select("id, odometer, recorded_at, recorded_by, source, voided_at, void_reason")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .in("source", ["manual", "monthly_round"])
    .order("recorded_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MANUAL_POINTS_LIMIT);
  if (error) {
    console.error("[fuel] manual odometer points read:", error.message);
    return [];
  }
  const rows = (data ?? []) as {
    id: string; odometer: number; recorded_at: string; recorded_by: string | null;
    source: string; voided_at: string | null; void_reason: string;
  }[];
  const authors = await authorNames(supabase, rows.map((r) => r.recorded_by));
  return rows.map((r) => ({
    id: r.id,
    odometer: Number(r.odometer),
    recordedAt: r.recorded_at,
    source: r.source,
    voidedAt: r.voided_at,
    voidReason: r.void_reason,
    authorName: r.recorded_by ? (authors.get(r.recorded_by) ?? null) : null,
    canVoid: canVoidSource(r.source) && !r.voided_at,
  }));
}
