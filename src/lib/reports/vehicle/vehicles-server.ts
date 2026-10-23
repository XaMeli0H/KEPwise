// Машины для экрана сборки досье (спек § 5.1, § 8). Сервисный ключ, ПОСЛЕ гарда
// canExportReports: у человека с одним правом «Отчёты» обычный клиент машин не видит.
// Граница — только фильтры здесь: каждый запрос ограничен разрешёнными локациями
// (reportOrgIdsForUser — право в каждой локации). Ничего из адреса страницы в выборку не попадает.
import { comparePlates } from "@/lib/fleet/sort";
import { readAll } from "@/lib/supabase/paged";
import type { AdminDb } from "./collect-server";

export type ReportVehicleOption = {
  id: string;
  organizationId: string;
  /** «марка модель · госномер» — как подзаголовок экрана; номер парка не показываем (23.10). */
  label: string;
  search: string;
  archived: boolean;
  archivedAt: string | null;
  /** Архивирована откатом импорта: иначе двойник с тем же госномером не отличить. */
  importRolledBack: boolean;
};

type VehicleRow = {
  id: string;
  organization_id: string;
  plate_number: string;
  make: string | null;
  model: string | null;
  is_archived: boolean | null;
  archived_at: string | null;
};

/** Кусок списка id в `in.(…)`: адрес запроса PostgREST не резиновый. */
const ID_CHUNK = 200;

function chunks<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/** Машины разрешённых локаций: активные сверху, архивные ниже; откат импорта помечен. */
export async function loadReportVehicles(db: AdminDb, orgIds: string[]): Promise<ReportVehicleOption[]> {
  // Пустой `in.()` PostgREST не разберёт — и искать нечего.
  if (!orgIds.length) return [];
  const { data: vehicles, error } = await readAll<VehicleRow>((f, t) =>
    db
      .from("vehicles")
      .select("id, organization_id, plate_number, make, model, is_archived, archived_at")
      .in("organization_id", orgIds)
      .order("plate_number")
      .order("id")
      .range(f, t),
  );
  if (error) throw new Error(`report vehicles: ${error.message}`);
  // Порядок показа — по цифрам госномера (23.10), как в списке «Автопарк»; `.order` выше — только для страниц.
  vehicles.sort((a, b) => comparePlates(a.plate_number, b.plate_number));

  const isArchived = (v: VehicleRow) => Boolean(v.is_archived || v.archived_at);
  const archivedIds = vehicles.filter(isArchived).map((v) => v.id);
  const rolledBack = new Set<string>();

  if (archivedIds.length) {
    // Снимок `before is null` — строку создал импорт (106). Откат такого импорта
    // архивирует машину; сам факт отката — только `import_runs.rolled_back_at`.
    const snaps: { record_id: string; run_id: string }[] = [];
    for (const ids of chunks(archivedIds, ID_CHUNK)) {
      const res = await readAll<{ record_id: string; run_id: string }>((f, t) =>
        db
          .from("import_row_snapshots")
          .select("record_id, run_id")
          .in("organization_id", orgIds)
          .eq("table_name", "vehicles")
          .is("before", null)
          .in("record_id", ids)
          .order("id")
          .range(f, t),
      );
      if (res.error) throw new Error(`report vehicles: snapshots: ${res.error.message}`);
      snaps.push(...res.data);
    }
    const runIds = [...new Set(snaps.map((s) => s.run_id))];
    const rolledRuns = new Set<string>();
    for (const ids of chunks(runIds, ID_CHUNK)) {
      const res = await readAll<{ id: string }>((f, t) =>
        db
          .from("import_runs")
          .select("id")
          .in("organization_id", orgIds)
          .in("id", ids)
          .not("rolled_back_at", "is", null)
          .order("id")
          .range(f, t),
      );
      if (res.error) throw new Error(`report vehicles: runs: ${res.error.message}`);
      for (const r of res.data) rolledRuns.add(r.id);
    }
    for (const s of snaps) if (rolledRuns.has(s.run_id)) rolledBack.add(s.record_id);
  }

  const options = vehicles.map((v) => {
    const makeModel = [v.make, v.model].filter(Boolean).join(" ");
    return {
      id: v.id,
      organizationId: v.organization_id,
      label: [makeModel, v.plate_number].filter(Boolean).join(" · "),
      search: `${v.plate_number} ${v.make ?? ""} ${v.model ?? ""}`.toLowerCase(),
      archived: isArchived(v),
      archivedAt: v.archived_at,
      importRolledBack: rolledBack.has(v.id),
    };
  });
  // Сортировка устойчива: внутри групп остаётся порядок по госномеру.
  return options.sort((a, b) => Number(a.archived) - Number(b.archived));
}
