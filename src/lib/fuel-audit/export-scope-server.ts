// src/lib/fuel-audit/export-scope-server.ts — граница чтения данных ЛОКАЦИЙ в выгрузках топлива.
//
// Топливо одно на фирму (230): заправки, находки и настройки лежат в голове и читаются
// клиентом выгрузки (`beginReportExport`) под `fuelHeadOf`. Машины, одометр, закрепления и
// водители живут в депо — RLS человеку другой локации их не отдаёт, а расход по группам
// без них пуст. Поэтому данные локаций выгрузка читает служебным клиентом, и граница
// задаётся здесь, по читателю, которого уже выбрал гард выгрузки:
//   • «user» — право «Топливо» (или админ): вся компания, через `companyScope` (тот же гард
//     «Топливо» первой строкой и локации компании текущей сессии), как у экрана «Аналитика»;
//   • «service» — только право «Отчёты»: локации, где человек состоит (`allowedReportOrgIds`),
//     как у любой выгрузки модуля по этому праву. Шире право «Отчёты» не открывает.
import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { allowedReportOrgIds } from "@/lib/auth/report-access";
import type { SessionContext } from "@/types/database";
import { readAll } from "@/lib/supabase/paged";
import { companyScope } from "./finding-details-server";
export { inScope } from "./export-scope";

export type FuelExportScope = {
  /** Служебный клиент — только с фильтром `orgIds`. */
  db: ReturnType<typeof createAdminClient>;
  orgIds: string[];
};

/** Звать ТОЛЬКО после успешного `beginReportExport` — `reader` берётся из его ответа. */
export async function fuelExportScope(session: SessionContext, reader: "user" | "service"): Promise<FuelExportScope> {
  if (reader === "user") {
    const scope = await companyScope(session);
    return { db: scope.db, orgIds: scope.orgIds };
  }
  const orgIds = allowedReportOrgIds(session);
  if (!session.organization || !orgIds.includes(session.organization.id)) throw new ActionError("Forbidden");
  return { db: createAdminClient(), orgIds };
}

/**
 * Машины и карты локаций читателя — граница строк для выгрузки по праву «Отчёты».
 * Заправки и находки лежат в голове (230) и сами локации не несут: строка относится к
 * локациям читателя, если её машина или карта числится в них. Строка без машины и без
 * карты (незнакомая карта) такому читателю не достаётся — отнести её к его локации нечем.
 */
export async function scopeSubjects(scope: FuelExportScope): Promise<{ vehicles: Set<string>; cards: Set<string> }> {
  const [vehicles, cards] = await Promise.all([
    readAll<{ id: string }>((from, to) =>
      scope.db.from("vehicles").select("id").in("organization_id", scope.orgIds).order("id").range(from, to)),
    readAll<{ id: string }>((from, to) =>
      scope.db.from("fuel_cards").select("id").in("organization_id", scope.orgIds).order("id").range(from, to)),
  ]);
  if (vehicles.error) throw new Error(`fuel export scope vehicles: ${vehicles.error.message}`);
  if (cards.error) throw new Error(`fuel export scope cards: ${cards.error.message}`);
  return {
    vehicles: new Set((vehicles.data ?? []).map((v) => v.id as string)),
    cards: new Set((cards.data ?? []).map((c) => c.id as string)),
  };
}
