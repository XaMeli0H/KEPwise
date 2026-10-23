// src/lib/fleet/handover-history.ts — история передач для карточек машины и
// сотрудника.
//
// Акт нужен не только в момент подписания: через полгода спрашивают «когда эту
// машину вообще отдали» и «на каком пробеге он её сдал». Один загрузчик на обе
// карточки, чтобы список выглядел одинаково с любой стороны.
import { createClient } from "@/lib/supabase/server";
import { dateIn } from "@/lib/i18n/datetime";
import { loadActOdometerState } from "@/lib/fleet/act-odometer";
import { authorNames } from "@/lib/auth/authors";
import { loadOdometerTraces } from "@/lib/fleet/odometer-trace-server";
import type { TraceSource } from "@/lib/telematics/odometer-prefill";

export interface HandoverHistoryRow {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** Выдана водителю или возвращена на базу. */
  direction: "issued" | "returned";
  vehicleId: string;
  vehicleLabel: string;
  employeeName: string | null;
  /** Число, вписанное в акт и подписанное, — как есть, даже если оно ошибочное. */
  odometerKm: number;
  /**
   * Исправление пробега акта (221): верное число и причина. Сам акт не меняется —
   * экран показывает «~~неверное~~ → верное» рядом с ним.
   */
  odometerFix: { correctKm: number | null; reason: string } | null;
  /** У акта есть живая точка в журнале пробега — его можно исправить (221). */
  odometerCorrectable: boolean;
  /** Откуда пробег: «с трекера» или вручную; нет следа (старый акт) — undefined. */
  odometerTrace?: TraceSource;
  /** Ответственный — тот, кто оформил акт (решение владельца 05.10); пусто — запись удалена. */
  responsibleName: string | null;
  reportUrl: string;
}

type Scope = { vehicleId: string } | { employeeId: string };

/** Свежие сверху. Лимит небольшой: карточка — не журнал, полный список в отчётах. */
export async function getHandoverHistory(
  /**
   * Организация — или список локаций (карточка сотрудника): акты едут вместе с
   * МАШИНОЙ, и после переезда человека или машины акт лежит в другой локации
   * компании (ночной аудит 27.09, S3-M5). Чтение — пользовательским клиентом,
   * RLS отдаёт только локации, где у человека есть право.
   */
  orgId: string | string[],
  scope: Scope,
  limit = 10,
  /** Организация сессии: по ней читаются следы пробега (в пределах компании). */
  org: { id: string; parent_id?: string | null },
): Promise<HandoverHistoryRow[]> {
  const supabase = await createClient();
  const orgIds = Array.isArray(orgId) ? orgId : [orgId];
  let query = supabase
    .from("vehicle_handovers")
    .select(
      "id, vehicle_id, from_employee_id, to_employee_id, odometer_km, submitted_at, created_at, status, created_by",
    )
    .in("organization_id", orgIds)
    .eq("status", "submitted")
    // Порядок и граница — в самой цепочке: фильтр стороны ниже добавляется
    // к тому же запросу, а сторож растущих таблиц видит границу сразу.
    .order("submitted_at", { ascending: false })
    .limit(limit);

  if ("vehicleId" in scope) {
    query = query.eq("vehicle_id", scope.vehicleId);
  } else {
    // Человек мог и получать, и сдавать — обе стороны его истории.
    query = query.or(`from_employee_id.eq.${scope.employeeId},to_employee_id.eq.${scope.employeeId}`);
  }

  const { data: rows } = await query;
  if (!rows?.length) return [];

  const employeeIds = [
    ...new Set(rows.flatMap((r) => [r.from_employee_id, r.to_employee_id]).filter(Boolean)),
  ] as string[];
  const vehicleIds = [...new Set(rows.map((r) => r.vehicle_id))];

  const [{ data: employees }, { data: vehicles }, odo, authors, traces] = await Promise.all([
    employeeIds.length
      ? supabase
          .from("employees")
          .select("id, full_name")
          .in("organization_id", orgIds)
          .in("id", employeeIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
    supabase
      .from("vehicles")
      .select("id, plate_number")
      .in("organization_id", orgIds)
      .in("id", vehicleIds),
    loadActOdometerState(supabase, orgIds, rows.map((r) => r.id)),
    authorNames(supabase, rows.map((r) => r.created_by as string | null)),
    loadOdometerTraces(
      org,
      "handover",
      rows.map((r) => r.id),
    ),
  ]);
  const nameById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));
  // Машина — госномером: внутренний номер парка в передачах не показываем (23.10).
  const labelById = new Map((vehicles ?? []).map((v) => [v.id, v.plate_number]));

  return rows.map((r) => {
    const issued = Boolean(r.to_employee_id);
    return {
      id: r.id,
      // День передачи — не UTC-срез (L1, 27.09): в 00:30 по Берлину он показывал
      // вчерашнюю дату. Пояс по умолчанию — берлинский, как у всех форматтеров дат.
      date: (r.submitted_at ?? r.created_at) ? dateIn((r.submitted_at ?? r.created_at) as string) : "",
      direction: issued ? ("issued" as const) : ("returned" as const),
      vehicleId: r.vehicle_id,
      vehicleLabel: labelById.get(r.vehicle_id) ?? "",
      employeeName: nameById.get((r.to_employee_id ?? r.from_employee_id) as string) ?? null,
      odometerKm: r.odometer_km,
      odometerFix: (() => {
        const fix = odo.fixes.get(r.id);
        return fix ? { correctKm: fix.correctKm, reason: fix.reason } : null;
      })(),
      odometerCorrectable: odo.correctable.has(r.id),
      odometerTrace: traces.get(`handover:${r.id}`),
      responsibleName: r.created_by ? (authors.get(r.created_by as string) ?? null) : null,
      reportUrl: `/fleet/${r.vehicle_id}/handover-report/${r.id}`,
    };
  });
}
