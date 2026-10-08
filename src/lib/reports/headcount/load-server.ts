// src/lib/reports/headcount/load-server.ts — сотрудники для «Численности по месяцам».
//
// Область — список депо, который дал гард (решение владельца 6, 07.10): любая
// локация, включая «Основную», считает только себя; итог фирмы — только во «Все
// локации», где список — scopeOrgIds по праву выгрузки (`start.orgIds`). Прежнее
// «из головной — вся фирма» убрано: одно правило везде, без двух «итогов фирмы».
//
// Читает СЕРВИСНЫЙ клиент, и вызывать его можно только после `beginReportExport` или
// гарда экрана (`chooseExportReader` + `exportOrgIds`): «hr или Отчёты». Наружу уходят
// только ЧИСЛА по месяцам, ни одного имени; колонки — только нужные для счёта (никаких
// кадровых номеров, IBAN и адресов). Список депо — только из сессии, не из ввода.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { dateIn } from "@/lib/i18n/datetime";
import type { HeadcountEmployee } from "./model";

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

export async function loadHeadcountEmployees(orgIds: string[], timezone: string): Promise<HeadcountEmployee[]> {
  if (!orgIds.length) return [];
  const db = createAdminClient();

  const res = await readAll<EmployeeRow>((f, t) =>
    db
      .from("employees")
      .select("id, employment_type, job_role, employed_since, employed_until, archived_at, internship_started_on, job_role_since")
      .in("organization_id", orgIds)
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
        .in("organization_id", orgIds)
        .eq("table_name", "employees")
        .is("before", null)
        .in("record_id", ids)
        .order("id")
        .range(f, t),
    );
    if (snaps.error) throw new Error(`headcount: import snapshots: ${snaps.error.message}`);
    for (const s of snaps.data) imported.add(s.record_id);
  }

  return rows.map((r) => ({
    employment_type: r.employment_type,
    job_role: r.job_role,
    employed_since: r.employed_since,
    employed_until: r.employed_until,
    // Момент архива → дата в поясе фирмы: в UTC ночная архивация по Берлину — вчера.
    archived_on: r.archived_at ? dateIn(r.archived_at, timezone) : null,
    internship_started_on: r.internship_started_on,
    job_role_since: r.job_role_since,
    imported_default_role: imported.has(r.id),
  }));
}

/**
 * Первая дата начала (контракт или практика) в области — для экрана выбора: с какого
 * года предлагать годы и есть ли что считать вообще. Две точечные выборки по одной
 * строке; вызывать только после гарда экрана (тот же, что у маршрута).
 */
export async function headcountFirstStart(orgIds: string[]): Promise<string | null> {
  if (!orgIds.length) return null;
  const db = createAdminClient();
  const earliest = async (column: "employed_since" | "internship_started_on"): Promise<string | null> => {
    const { data, error } = await db
      .from("employees")
      .select(column)
      .in("organization_id", orgIds)
      .not(column, "is", null)
      .order(column, { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`headcount: first ${column}: ${error.message}`);
    return ((data as Record<string, string | null> | null)?.[column] ?? null) as string | null;
  };
  const [a, b] = await Promise.all([earliest("employed_since"), earliest("internship_started_on")]);
  return a && b ? (a < b ? a : b) : (a ?? b);
}

/**
 * Есть ли в области хоть один сотрудник (и архивный тоже) — одна строка (/qa 08.10,
 * E4): без дат «внеси даты в карточке», без людей — «пока нет сотрудников». Тот же
 * гард, что у headcountFirstStart.
 */
export async function headcountHasEmployees(orgIds: string[]): Promise<boolean> {
  if (!orgIds.length) return false;
  const { data, error } = await createAdminClient()
    .from("employees")
    .select("id")
    .in("organization_id", orgIds)
    .limit(1);
  if (error) throw new Error(`headcount: any employee: ${error.message}`);
  return (data ?? []).length > 0;
}
