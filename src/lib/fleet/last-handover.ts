// src/lib/fleet/last-handover.ts — акт, которым машину выдали, к моменту её
// возврата.
//
// Принимая машину назад, человек первым делом сверяется с тем, в каком виде её
// отдавали: тот же пробег, те же царапины, та же заметка. Без этого возврат
// превращается в спор по памяти.
//
// Выбор акта — чистая функция: её проверяет тест, а не глаз на живых данных.
import { createClient } from "@/lib/supabase/server";
import { loadActOdometerFixes } from "@/lib/fleet/act-odometer";

type ActRow = {
  id: string;
  submitted_at: string | null;
  to_employee_id: string | null;
  status: string;
};

/**
 * Какой акт показывать при возврате: последний, которым машину ВЫДАЛИ именно
 * этому водителю. Акты возврата (to_employee_id пуст) пропускаем — там он
 * сдавал, а не получал. Черновики тоже: под ними никто не расписался.
 */
export function pickIssueAct<T extends ActRow>(rows: T[], employeeId: string): T | null {
  const mine = rows.filter(
    (r) => r.status === "submitted" && r.to_employee_id === employeeId && r.submitted_at,
  );
  if (!mine.length) return null;
  return mine.reduce((a, b) => (a.submitted_at! > b.submitted_at! ? a : b));
}

export interface IssueActSummary {
  handoverId: string;
  /** YYYY-MM-DD */
  issuedOn: string;
  odometerKm: number;
  /** Верный пробег, если пробег акта исправлен (221); акт при этом не меняется. */
  correctedKm: number | null;
  note: string | null;
  signerNames: string[];
  /** Ссылка на просмотр акта внутри приложения. */
  reportUrl: string;
}

/**
 * Акт выдачи для пары «машина + водитель». Ничего не находим — значит машину
 * выдавали до появления актов; это нормальная история, а не ошибка.
 */
export async function getIssueActForReturn(
  orgId: string,
  vehicleId: string,
  employeeId: string,
): Promise<IssueActSummary | null> {
  const supabase = await createClient();
  const { data: rows } = await supabase
    .from("vehicle_handovers")
    .select("id, submitted_at, to_employee_id, status, odometer_km, note")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .order("submitted_at", { ascending: false })
    .limit(50);

  const act = pickIssueAct(rows ?? [], employeeId);
  if (!act) return null;

  const [{ data: signatures }, fixes] = await Promise.all([
    supabase
      .from("vehicle_handover_signatures")
      .select("signer_name")
      .eq("organization_id", orgId)
      .eq("handover_id", act.id),
    loadActOdometerFixes(supabase, orgId, [act.id]),
  ]);

  return {
    handoverId: act.id,
    issuedOn: (act.submitted_at ?? "").slice(0, 10),
    odometerKm: (act as unknown as { odometer_km: number }).odometer_km,
    correctedKm: fixes.get(act.id)?.correctKm ?? null,
    note: (act as unknown as { note: string | null }).note,
    signerNames: (signatures ?? []).map((s) => s.signer_name).filter(Boolean),
    // Ведём на свой маршрут просмотра, а не на подписанную ссылку в бакет: там
    // уже стоит проверка прав, и ссылка не протухает через час.
    reportUrl: `/fleet/${vehicleId}/handover-report/${act.id}`,
  };
}

/**
 * То же самое сразу для нескольких пар «машина + водитель» — мастеру возврата
 * нужен акт для каждого водителя в списке, а не для одного выбранного.
 * Два запроса на весь список вместо двух на каждого.
 */
export async function getIssueActsForPairs(
  orgId: string,
  pairs: { vehicleId: string; employeeId: string }[],
): Promise<Map<string, IssueActSummary>> {
  const out = new Map<string, IssueActSummary>();
  if (!pairs.length) return out;
  const supabase = await createClient();

  const { data: rows } = await supabase
    .from("vehicle_handovers")
    .select("id, submitted_at, to_employee_id, status, odometer_km, note, vehicle_id")
    .eq("organization_id", orgId)
    .in(
      "vehicle_id",
      pairs.map((p) => p.vehicleId),
    )
    .eq("status", "submitted")
    .order("submitted_at", { ascending: false })
    .limit(500);

  const byVehicle = new Map<string, typeof rows>();
  for (const r of rows ?? []) {
    const list = byVehicle.get(r.vehicle_id) ?? [];
    list.push(r);
    byVehicle.set(r.vehicle_id, list);
  }

  const picked: { pair: (typeof pairs)[number]; act: NonNullable<typeof rows>[number] }[] = [];
  for (const pair of pairs) {
    const act = pickIssueAct(byVehicle.get(pair.vehicleId) ?? [], pair.employeeId);
    if (act) picked.push({ pair, act });
  }
  if (!picked.length) return out;

  const [{ data: signatures }, fixes] = await Promise.all([
    supabase
      .from("vehicle_handover_signatures")
      .select("handover_id, signer_name")
      .eq("organization_id", orgId)
      .in(
        "handover_id",
        picked.map((p) => p.act.id),
      ),
    loadActOdometerFixes(
      supabase,
      orgId,
      picked.map((p) => p.act.id),
    ),
  ]);
  const namesByAct = new Map<string, string[]>();
  for (const sig of signatures ?? []) {
    const list = namesByAct.get(sig.handover_id) ?? [];
    if (sig.signer_name) list.push(sig.signer_name);
    namesByAct.set(sig.handover_id, list);
  }

  for (const { pair, act } of picked) {
    out.set(pair.employeeId, {
      handoverId: act.id,
      issuedOn: (act.submitted_at ?? "").slice(0, 10),
      odometerKm: act.odometer_km,
      correctedKm: fixes.get(act.id)?.correctKm ?? null,
      note: act.note,
      signerNames: namesByAct.get(act.id) ?? [],
      reportUrl: `/fleet/${pair.vehicleId}/handover-report/${act.id}`,
    });
  }
  return out;
}
