// src/lib/import/fines-server.ts — контекст листа «Bußgelder» из базы.
//
// Один контекст на предпросмотр и на запись; решение по строке принимает
// fines-rows.ts. Машины и люди — через incidentsLookup (служебный клиент: роль с
// одним правом «ДТП и штрафы» обычным клиентом не видит ни машин, ни сотрудников,
// и план привязал бы всех «текстом»). Периоды работы — оттуда же, по той же причине.
// Существующие штрафы читает пользовательский клиент под RLS модуля incidents.
// Ошибка чтения — исключение: план по неполному списку дел завёл бы дубли.
import type { OrgSessionContext } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale } from "@/lib/i18n/locales";
import { incidentsEmploymentPeriods, incidentsLookup } from "@/lib/incidents/lookup-server";
import type { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { normRef } from "./duplicates";
import { fineFallbackKey, type FineRowContext } from "./fines-rows";

type Db = Awaited<ReturnType<typeof createClient>>;

export async function loadFinesContext(supabase: Db, session: OrgSessionContext): Promise<FineRowContext> {
  const org = session.organization;
  const tz = org.timezone || "Europe/Berlin";
  const [lookup, periods, fines] = await Promise.all([
    incidentsLookup(session),
    incidentsEmploymentPeriods(session),
    readAll<{
      case_number: string;
      occurred_at: string;
      plate_text: string;
      vehicle_id: string | null;
      amount: number | null;
    }>((from, to) =>
      supabase
        .from("fines")
        .select("case_number, occurred_at, plate_text, vehicle_id, amount")
        .eq("organization_id", org.id)
        .is("voided_at", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (fines.error) throw new Error(`fines import existing: ${fines.error.message}`);

  const plateById = new Map(lookup.vehicles.map((v) => [v.id, v.plate_number]));
  const existingCaseKeys = new Set<string>();
  const existingFallbackKeys = new Set<string>();
  for (const f of fines.data) {
    const key = normRef(f.case_number ?? "");
    if (key) existingCaseKeys.add(key);
    const plate = (f.vehicle_id ? plateById.get(f.vehicle_id) : null) ?? f.plate_text ?? "";
    const amount = f.amount === null ? null : Number(f.amount);
    existingFallbackKeys.add(fineFallbackKey(todayIn(tz, new Date(f.occurred_at)), plate, amount));
  }

  // Головной организации в сессии нет — берём только название своей.
  return {
    organizationId: org.id,
    orgNames: [org.name],
    vehicles: lookup.vehicles,
    people: lookup.people,
    periods,
    existingCaseKeys,
    existingFallbackKeys,
    importDay: todayIn(tz),
    tz,
    locale: resolveLocale(session.profile?.locale),
  };
}
