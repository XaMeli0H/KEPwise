import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { traceSource, type TraceSource } from "@/lib/telematics/odometer-prefill";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { verifySnapshot } from "@/lib/telematics/odometer-snapshot";
import type { VehicleOdometerTrace } from "@/lib/fleet/odometer-trace-match";

export type TraceProcess =
  | "handover"
  | "inspection"
  | "repair_open"
  | "repair_finish"
  | "service_point"
  | "monthly_round"
  | "manual";

/** Машина принадлежит компании организации orgId (любая её локация). */
async function vehicleInOrgCompany(orgId: string, vehicleId: string): Promise<boolean> {
  const db = createAdminClient();
  const { data: v } = await db.from("vehicles").select("organization_id").eq("id", vehicleId).maybeSingle();
  const vehicleOrg = (v as { organization_id: string } | null)?.organization_id;
  if (!vehicleOrg) return false;
  if (vehicleOrg === orgId) return true;
  const { data: orgs } = await db.from("organizations").select("id, parent_id").in("id", [orgId, vehicleOrg]);
  const root = (id: string) => {
    const o = ((orgs ?? []) as { id: string; parent_id: string | null }[]).find((x) => x.id === id);
    return o ? (o.parent_id ?? o.id) : null;
  };
  const a = root(orgId);
  return a !== null && a === root(vehicleOrg);
}

/**
 * Пишет след источника показания. Сбой — только console.error: процесс уже
 * сохранён, след — дополнение. Организация берётся от вызывающего (сессия), а
 * принадлежность машины ей проверяется здесь: служебный ключ обходит RLS.
 * Возвращает записанный источник (для пометки в отчёте) или null, если след не записан.
 */
export async function writeOdometerTrace(p: {
  orgId: string;
  vehicleId: string;
  process: TraceProcess;
  recordId: string;
  odometer: number;
  token?: string | null;
  filled?: boolean;
  recordedBy: string | null;
}): Promise<TraceSource | null> {
  try {
    if (!(await vehicleInOrgCompany(p.orgId, p.vehicleId))) {
      console.error("writeOdometerTrace: vehicle outside organization", p.vehicleId);
      return null;
    }
    const verified = verifySnapshot(p.token, p.vehicleId);
    const snapshot = verified && verified.km > 0 ? verified : null;
    const odometer = Math.round(p.odometer);
    const src = traceSource(odometer, snapshot, p.filled ?? false);
    const { error } = await createAdminClient().from("odometer_reading_traces").insert({
      organization_id: p.orgId,
      vehicle_id: p.vehicleId,
      process: p.process,
      record_id: p.recordId,
      odometer,
      source: src.source,
      telematics_km: src.telematicsKm,
      telematics_at: src.telematicsAt,
      recorded_by: p.recordedBy,
    });
    if (error) {
      console.error("writeOdometerTrace failed", error.message);
      return null;
    }
    return src;
  } catch (e) {
    console.error("writeOdometerTrace failed", e);
    return null;
  }
}

/** Следы по процессу(ам) и записям; ключ `${process}:${recordId}`. */
export async function loadOdometerTraces(
  org: { id: string; parent_id?: string | null },
  process: TraceProcess | TraceProcess[],
  recordIds: string[],
): Promise<Map<string, TraceSource>> {
  const out = new Map<string, TraceSource>();
  const processes = Array.isArray(process) ? process : [process];
  if (!recordIds.length || !processes.length) return out;
  try {
    const orgIds = await companyOrgIdsOf(org);
    const db = createAdminClient();
    type TraceRow = {
      process: string;
      record_id: string;
      source: "telematics" | "manual";
      telematics_km: number | null;
      telematics_at: string | null;
    };
    const data: TraceRow[] = [];
    for (let i = 0; i < recordIds.length; i += 200) {
      const ids = recordIds.slice(i, i + 200);
      const res = await readAll<TraceRow>((from, to) =>
        db
          .from("odometer_reading_traces")
          .select("process, record_id, source, telematics_km, telematics_at")
          .in("organization_id", orgIds)
          .in("process", processes)
          .in("record_id", ids)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      );
      if (res.error) throw new Error(res.error.message);
      data.push(...res.data);
    }
    for (const r of data) {
      out.set(`${r.process}:${r.record_id}`, {
        source: r.source,
        telematicsKm: r.telematics_km,
        telematicsAt: r.telematics_at,
      });
    }
  } catch (e) {
    console.error("loadOdometerTraces failed", e);
  }
  return out;
}

/**
 * Все следы одной машины — для общей ленты истории, где точки журнала сопоставляются со
 * следами Check-up и ремонта (`findPointTrace`). Индекс `(organization_id, vehicle_id,
 * created_at)`; растёт по строке на процесс — читаем страницами. Сбой — пустой список:
 * пометка в ленте — дополнение, а не сама лента.
 */
export async function loadVehicleOdometerTraces(
  org: { id: string; parent_id?: string | null },
  vehicleId: string,
): Promise<VehicleOdometerTrace[]> {
  try {
    const orgIds = await companyOrgIdsOf(org);
    type Row = {
      process: TraceProcess;
      record_id: string;
      odometer: number;
      recorded_by: string | null;
      created_at: string;
      source: "telematics" | "manual";
      telematics_km: number | null;
      telematics_at: string | null;
    };
    const res = await readAll<Row>((from, to) =>
      createAdminClient()
        .from("odometer_reading_traces")
        .select("process, record_id, odometer, recorded_by, created_at, source, telematics_km, telematics_at")
        .in("organization_id", orgIds)
        .eq("vehicle_id", vehicleId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    );
    if (res.error) throw new Error(res.error.message);
    return res.data.map((r) => ({
      process: r.process,
      recordId: r.record_id,
      odometer: r.odometer,
      recordedBy: r.recorded_by,
      createdAt: r.created_at,
      source: r.source,
      telematicsKm: r.telematics_km,
      telematicsAt: r.telematics_at,
    }));
  } catch (e) {
    console.error("loadVehicleOdometerTraces failed", e);
    return [];
  }
}
