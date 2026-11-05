// Область «Телефон держателя сменился» (283): активная организация плюс локации, где у
// человека право правки автопарка. Одна функция для действия и для текста подтверждения
// на /fleet/dfz — иначе экран пообещал бы одно, а RPC сделал бы другое.
import type { SessionContext } from "@/types/database";

export function fleetEditOrgIds(session: SessionContext): string[] {
  const orgId = session.organization!.id;
  const ids = new Set<string>([orgId]);
  for (const d of session.depots) {
    if (d.id === orgId) continue;
    const a = session.companyAccess?.[d.id];
    if (!a) continue;
    const m = a.module_access ?? {};
    if (a.is_owner || m.admin === "edit" || m.fleet === "edit") ids.add(d.id);
  }
  return [...ids];
}
