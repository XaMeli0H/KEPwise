// Сотрудники для экрана сборки досье — зеркало vehicles-server.ts. Сервисный ключ,
// ПОСЛЕ гарда canExportReports: у человека с одним правом «Отчёты» обычный клиент
// сотрудников не видит. Граница — только фильтры здесь: запрос ограничен разрешёнными
// локациями (reportOrgIdsForUser — право в каждой локации). Ничего из адреса страницы
// в выборку не попадает.
import { readAll } from "@/lib/supabase/paged";
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";
import type { AdminDb } from "./collect-server";

export type ReportEmployeeOption = {
  id: string;
  organizationId: string;
  /** «ФИО · № табельный» — как подзаголовок экрана. */
  label: string;
  search: string;
  archived: boolean;
  archivedAt: string | null;
};

type EmployeeRow = {
  id: string;
  organization_id: string;
  full_name: string;
  employee_code: string | null;
  archived_at: string | null;
  archive_reason: string | null;
  is_active: boolean | null;
};

/** Сотрудники разрешённых локаций: работающие сверху, архивные ниже. */
export async function loadReportEmployees(db: AdminDb, orgIds: string[]): Promise<ReportEmployeeOption[]> {
  // Пустой `in.()` PostgREST не разберёт — и искать нечего.
  if (!orgIds.length) return [];
  const { data, error } = await readAll<EmployeeRow>((f, t) =>
    db
      .from("employees")
      .select("id, organization_id, full_name, employee_code, archived_at, archive_reason, is_active")
      .in("organization_id", orgIds)
      .order("full_name")
      .order("id")
      .range(f, t),
  );
  if (error) throw new Error(`report employees: ${error.message}`);

  const options = data
    // Удалённый по ст. 17 в списке не нужен: его досье — это лист прочерков.
    .filter((e) => e.archive_reason !== DSGVO_DELETED_REASON)
    .map((e) => {
      const archived = Boolean(e.archived_at) || e.is_active === false;
      return {
        id: e.id,
        organizationId: e.organization_id,
        label: [e.full_name, e.employee_code ? `№ ${e.employee_code}` : null].filter(Boolean).join(" · "),
        search: `${e.full_name} ${e.employee_code ?? ""}`.toLowerCase(),
        archived,
        archivedAt: e.archived_at,
      };
    });
  // Сортировка устойчива: внутри групп остаётся порядок по имени.
  return options.sort((a, b) => Number(a.archived) - Number(b.archived));
}
