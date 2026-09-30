"use server";

// Журнал команд KEPgeo для вкладки шторки (27.09): раньше его рисовала своя
// страница /kepgeo/journal на сервере, теперь вкладка грузит его сама, когда
// её открыли — карта не платит этот запрос при каждом автообновлении.
//
// Гард — прежний, как был у страницы: право «KEPgeo» (просмотр) и флаг
// платформы (180). Читает обычный клиент под RLS: политика 183 пускает select
// держателю права в его организации — сервисный ключ не нужен. Строки не
// меняются (append-only); последние 100 строк активной организации.
import { ActionError } from "@/lib/actions/action-error";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import type { KepgeoCommand, KepgeoCommandOutcome } from "@/types/database";

const JOURNAL_LIMIT = 100;

export interface JournalRow {
  id: string;
  requested_at: string;
  plate: string;
  external_id: string;
  command: KepgeoCommand;
  outcome: KepgeoCommandOutcome;
  actor_name: string;
  message: string;
}

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * Фильтр «Действий» одной машины (QA 30.09). В адресе — `external_id` трекера,
 * но трекер переставляют: по нему в «Действиях» машины оказывались команды
 * прежней машины с этим трекером, а свои до перестановки пропадали. Машина
 * парка — по `vehicle_id` KEPwise, найденному по точке активной организации
 * (RLS 180: читает держатель права «KEPgeo»); точка не из парка — по трекеру.
 */
async function journalFilter(supabase: Client, orgId: string, externalId: string): Promise<Record<string, string>> {
  const { data } = await supabase
    .from("vehicle_positions")
    .select("vehicle_id")
    .eq("organization_id", orgId)
    .eq("external_id", externalId)
    .maybeSingle();
  const vehicleId = (data as { vehicle_id: string | null } | null)?.vehicle_id ?? null;
  return vehicleId ? { vehicle_id: vehicleId } : { external_id: externalId };
}

/** `vehicle` — «Действия» одной машины из её меню ⋯ (30.09); без него — вся организация. */
export async function listCommandJournal(vehicle: string | null = null): Promise<JournalRow[]> {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "kepgeo")) throw new ActionError("Forbidden");
  const orgId = session.organization.id;
  const connOrgId = session.company?.id ?? orgId;
  if (!(await kepgeoEnabledFor(connOrgId))) throw new ActionError("Forbidden");

  const supabase = await createClient();
  const one = typeof vehicle === "string" && vehicle && vehicle.length <= 64 ? vehicle : null;
  const { data, error } = await supabase
    .from("kepgeo_command_log")
    .select("id, requested_at, plate, external_id, command, outcome, actor_name, message")
    .eq("organization_id", orgId)
    .match(one ? await journalFilter(supabase, orgId, one) : {})
    .order("requested_at", { ascending: false })
    .limit(JOURNAL_LIMIT);
  if (error) {
    console.error("[kepgeo journal]", error.message);
    throw new ActionError("error");
  }
  return (data ?? []) as JournalRow[];
}
