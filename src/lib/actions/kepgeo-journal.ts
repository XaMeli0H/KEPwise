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
    .match(one ? { external_id: one } : {})
    .order("requested_at", { ascending: false })
    .limit(JOURNAL_LIMIT);
  if (error) {
    console.error("[kepgeo journal]", error.message);
    throw new ActionError("error");
  }
  return (data ?? []) as JournalRow[];
}
