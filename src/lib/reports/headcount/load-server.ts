// src/lib/reports/headcount/load-server.ts — сотрудники для «Численности по месяцам».
//
// Область (решение после прогулки, п. 1): из головной компании — вся фирма (головная и
// все депо, как `ma_headcount` через `company_org_ids`), из депо — только депо.
//
// Читает СЕРВИСНЫЙ клиент, и вызывать его можно только после `beginReportExport`
// (гард «hr или Отчёты» + журнал) — как `ma_headcount`, который security definer. Почему
// не клиент человека: право hr в головной не даёт RLS-доступа к сотрудникам депо, где
// человек не состоит, и итог фирмы молча оказался бы итогом головной. Наружу уходят
// только ЧИСЛА по месяцам, ни одного имени; колонки — только нужные для счёта (никаких
// кадровых номеров, IBAN и адресов).
//
// Список локаций строится из `organizations` по id активной организации, проверенной
// гардом, а не из ввода.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { dateIn } from "@/lib/i18n/datetime";
import type { HeadcountEmployee } from "./model";

type Db = ReturnType<typeof createAdminClient>;

type EmployeeRow = {
  id: string;
  employment_type: string | null;
  job_role: string | null;
  employed_since: string | null;
  employed_until: string | null;
  archived_at: string | null;
  internship_started_on: string | null;
  job_role_since: string | null;
};

const ID_CHUNK = 200;

function chunks<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/** Локации области: головная → она и её депо; депо → только оно. */
async function scopeOrgIds(db: Db, orgId: string): Promise<{ ids: string[]; depot: boolean }> {
  const { data: self, error } = await db.from("organizations").select("id, parent_id").eq("id", orgId).maybeSingle();
  if (error) throw new Error(`headcount: organization: ${error.message}`);
  if (!self || self.parent_id) return { ids: [orgId], depot: Boolean(self?.parent_id) };
  const { data: depots, error: listErr } = await db.from("organizations").select("id").eq("parent_id", orgId).order("id").limit(500);
  if (listErr) throw new Error(`headcount: depots: ${listErr.message}`);
  return { ids: [orgId, ...((depots ?? []) as { id: string }[]).map((d) => d.id)], depot: false };
}

export async function loadHeadcountEmployees(
  orgId: string,
  timezone: string,
): Promise<{ employees: HeadcountEmployee[]; depot: boolean }> {
  const db = createAdminClient();
  const scope = await scopeOrgIds(db, orgId);

  const res = await readAll<EmployeeRow>((f, t) =>
    db
      .from("employees")
      .select("id, employment_type, job_role, employed_since, employed_until, archived_at, internship_started_on, job_role_since")
      .in("organization_id", scope.ids)
      .order("id")
      .range(f, t),
  );
  if (res.error) throw new Error(`headcount: employees: ${res.error.message}`);
  const rows = res.data;

  // «Водитель по умолчанию»: job_role по умолчанию в базе — driver (086). Человек, которого
  // создал импорт (снимок без `before`) и которому должность с тех пор не меняли
  // (`job_role_since` пуст), мог прийти из файла без колонки должности. Это подозрение,
  // а не факт, — поэтому только примечание «prüfen».
  const suspects = rows.filter((r) => r.job_role === "driver" && !r.job_role_since).map((r) => r.id);
  const imported = new Set<string>();
  for (const ids of chunks(suspects, ID_CHUNK)) {
    const snaps = await readAll<{ id: string; record_id: string }>((f, t) =>
      db
        .from("import_row_snapshots")
        .select("id, record_id")
        .in("organization_id", scope.ids)
        .eq("table_name", "employees")
        .is("before", null)
        .in("record_id", ids)
        .order("id")
        .range(f, t),
    );
    if (snaps.error) throw new Error(`headcount: import snapshots: ${snaps.error.message}`);
    for (const s of snaps.data) imported.add(s.record_id);
  }

  return {
    depot: scope.depot,
    employees: rows.map((r) => ({
      employment_type: r.employment_type,
      job_role: r.job_role,
      employed_since: r.employed_since,
      employed_until: r.employed_until,
      // Момент архива → дата в поясе фирмы: в UTC ночная архивация по Берлину — вчера.
      archived_on: r.archived_at ? dateIn(r.archived_at, timezone) : null,
      internship_started_on: r.internship_started_on,
      job_role_since: r.job_role_since,
      imported_default_role: imported.has(r.id),
    })),
  };
}

/**
 * Первая дата начала (контракт или практика) в области — для экрана выбора: с какого
 * года предлагать годы и есть ли что считать вообще. Две точечные выборки по одной
 * строке; вызывать только после гарда экрана (тот же, что у маршрута).
 */
export async function headcountFirstStart(orgId: string): Promise<{ firstStart: string | null; depot: boolean }> {
  const db = createAdminClient();
  const scope = await scopeOrgIds(db, orgId);
  const earliest = async (column: "employed_since" | "internship_started_on"): Promise<string | null> => {
    const { data, error } = await db
      .from("employees")
      .select(column)
      .in("organization_id", scope.ids)
      .not(column, "is", null)
      .order(column, { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`headcount: first ${column}: ${error.message}`);
    return ((data as Record<string, string | null> | null)?.[column] ?? null) as string | null;
  };
  const [a, b] = await Promise.all([earliest("employed_since"), earliest("internship_started_on")]);
  const firstStart = a && b ? (a < b ? a : b) : (a ?? b);
  return { firstStart, depot: scope.depot };
}
