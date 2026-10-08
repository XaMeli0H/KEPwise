// Правка описания вещи (спек 8): без вида, количества и места — у них свои
// действия на карточке. Списанную не правят: сначала «Восстановить».
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { canEditInventory, inventoryOrgId } from "@/lib/inventory/org";
import { loadItem } from "@/lib/inventory/query";
import { FocusScreen } from "@/components/ui/focus-screen";
import { ItemForm } from "@/components/inventory/item-form";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EditInventoryItemPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  if (!canEditInventory(session)) redirect(`/inventory/${id}`);
  const locale = resolveLocale(session.profile?.locale);

  const org = session as OrgSessionContext;
  const view = await loadItem(org, id);
  if (!view) notFound();
  if (view.item.status === "disposed") redirect(`/inventory/${id}`);

  return (
    <FocusScreen title={t(locale, "invEditTitle")} subtitle={`${view.item.inventory_number} · ${view.item.name}`}>
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <ItemForm orgId={inventoryOrgId(org)} item={view.item} />
      </div>
    </FocusScreen>
  );
}
