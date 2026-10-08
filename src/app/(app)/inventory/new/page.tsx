// Новая вещь (спек 6.1, «вручную»): вид — первым, номер по желанию (пусто →
// INV-…), место выбирается или заводится прямо в форме.
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { inventoryOrgId } from "@/lib/inventory/org";
import { loadPlaces, placeViews } from "@/lib/inventory/query";
import { FocusScreen } from "@/components/ui/focus-screen";
import { ItemForm } from "@/components/inventory/item-form";

export default async function NewInventoryItemPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  // Просмотр без правки — в реестр: формы, которая откажет на «Сохранить», не показываем.
  if (!canEditModule(session, "inventory")) redirect("/inventory");
  const locale = resolveLocale(session.profile?.locale);
  const org = session as OrgSessionContext;
  const places = placeViews(await loadPlaces(org));

  return (
    <FocusScreen title={t(locale, "invAddItem")}>
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <ItemForm
          orgId={inventoryOrgId(org)}
          places={places.filter((p) => !p.archived_at).map((p) => ({ id: p.id, name: p.name }))}
        />
      </div>
    </FocusScreen>
  );
}
