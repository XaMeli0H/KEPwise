// Места фирмы деревом (спек 2026-10-08 § 4): места-локации с комнатами и общие места.
// Добавить, переименовать, в архив, «Изменить, где место». В архив — только пустое
// место; удалить — только место, на которое никто не ссылается (заведено по ошибке).
// Без правки — только список.
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { canEditInventory } from "@/lib/inventory/org";
import { loadPlaces } from "@/lib/inventory/query";
import { PlacesManager } from "@/components/inventory/places-manager";

export default async function InventoryPlacesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditInventory(session);
  const { tree, counts, locationPlaces } = await loadPlaces(session as OrgSessionContext);

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "invPlaces")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(locale, tree.multiLocation ? "invPlacesSubtitleCompany" : "invPlacesSubtitle")}
        </p>
      </div>
      <PlacesManager tree={tree} counts={Object.fromEntries(counts)} locationPlaces={locationPlaces} canEdit={canEdit} />
    </div>
  );
}
