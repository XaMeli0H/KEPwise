// Места локации (спек 5.1, 8): добавить, переименовать, в архив. В архив — только
// пустое место; удалить — только место, на которое никто не ссылается
// (заведено по ошибке). Без правки — только список.
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { loadPlaces, placeViews } from "@/lib/inventory/query";
import { PlacesManager } from "@/components/inventory/places-manager";

export default async function InventoryPlacesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "inventory");
  // Дерево мест — Task 6; пока плоский список в порядке дерева с полной подписью.
  const places = placeViews(await loadPlaces(session as OrgSessionContext));

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "invPlaces")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "invPlacesSubtitle")}</p>
      </div>
      <PlacesManager places={places} canEdit={canEdit} />
    </div>
  );
}
