// Права, от которых зависит состав досье машины (решение владельца 28.09): ДТП и
// штрафы машины — только при праве «ДТП и штрафы». Правило то же, что у досье
// сотрудника (`dossierRightsOfMembership`), и считается так же — в локации САМОЙ
// машины, а не в активной: у запрашивающего в каждом депо свои права, а данные
// читаются сервисным ключом, RLS их не поправит.
//
// Сервисным ключом и только после гарда `canExportReports` (export-server.ts).
import type { SessionContext } from "@/types/database";
import { findDossierMembership } from "@/lib/reports/employee/collect-server";
import { dossierRightsOfMembership } from "@/lib/reports/employee/rights";
import { findDossierVehicleOrg, type AdminDb } from "./collect-server";
import type { VehicleDossierRights } from "./params";

export async function vehicleDossierRights(
  db: AdminDb,
  session: SessionContext,
  vehicleId: string,
  orgIds: string[],
): Promise<VehicleDossierRights> {
  const org = await findDossierVehicleOrg(db, vehicleId, orgIds);
  // Машины в границе нет — сборщик ответит 404; прав здесь не даём (fail-closed).
  if (!org) return { incidents: false };
  const membership = session.isPlatformAdmin ? null : await findDossierMembership(db, session.userId, org);
  return { incidents: dossierRightsOfMembership(membership, { isPlatformAdmin: Boolean(session.isPlatformAdmin) }).incidents };
}

/**
 * Права досье по каждой локации из границы — для ЭКРАНА (R5, /qa 28.09). Экран
 * раньше брал право активной локации, а файл — локации машины: головной кадровик
 * без «ДТП и штрафов» в депо видел разделы включёнными и получал «нет права» в
 * файле, и наоборот. Теперь форма берёт права локации выбранной машины — той же,
 * что спросит выгрузка. Одним запросом по всем локациям; сбой — прав нет.
 */
export async function vehicleDossierRightsByOrg(
  db: AdminDb,
  session: SessionContext,
  orgIds: string[],
): Promise<Record<string, VehicleDossierRights>> {
  const out: Record<string, VehicleDossierRights> = {};
  for (const id of orgIds) out[id] = { incidents: Boolean(session.isPlatformAdmin) };
  if (session.isPlatformAdmin || orgIds.length === 0) return out;
  const { data, error } = await db
    .from("organization_members")
    .select("organization_id, is_owner, is_active, module_access")
    .eq("user_id", session.userId)
    .in("organization_id", orgIds);
  if (error) {
    console.error("[dossier] rights by org:", error.message);
    return out;
  }
  for (const m of (data ?? []) as { organization_id: string; is_owner: boolean | null; is_active: boolean | null; module_access: Record<string, unknown> | null }[]) {
    out[m.organization_id] = {
      incidents: dossierRightsOfMembership(
        { is_owner: Boolean(m.is_owner), is_active: Boolean(m.is_active), module_access: m.module_access ?? null },
        { isPlatformAdmin: false },
      ).incidents,
    };
  }
  return out;
}
