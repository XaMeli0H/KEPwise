"use server";

// QR-наклейка вещи (`/i/<id>`): «перейти в локацию вещи и открыть её».
//
// Куда переключать, решает база, а не клиент: id локации не принимаем, а
// спрашиваем у `inventory_resolve_item` (224) заново — подменённый запрос не
// уведёт cookie в локацию, где права на «Инвентарь» нет. Само переключение —
// `switchDepot` / `switchCompany` со своими гардами; они заканчиваются
// `redirect`, который здесь перехватывается и заменяется на карточку вещи
// (`stayPathAfterSwitch` отбрасывает путь с id, поэтому сам он туда не вернёт).
import { redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { resolveDecision, type ResolveResult } from "@/lib/inventory/resolve";
import { switchCompany, switchDepot } from "@/lib/actions/depots";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function openInventoryItemInItsLocation(itemId: string): Promise<void> {
  if (!UUID.test(itemId)) redirect("/tools");
  const session = await getSessionContext();
  if (!session?.organization) redirect(`/login?next=${encodeURIComponent(`/i/${itemId}`)}`);
  const page = `/i/${itemId}`;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("inventory_resolve_item", { p_item: itemId });
  if (error) redirect(page);
  const decision = resolveDecision((data ?? null) as ResolveResult | null, session.organization.id, itemId);
  // Уже в нужной локации (переключились в другой вкладке) или нечего открывать —
  // страница сама покажет исход.
  if (decision.kind !== "switch") redirect(page);

  const target = decision.orgId;
  try {
    if (session.depots.some((d) => d.id === target)) {
      await switchDepot(target);
    } else {
      // Локация другой фирмы: переключается фирма, головная — родитель локации.
      const { data: org } = await supabase
        .from("organizations")
        .select("id, parent_id")
        .eq("id", target)
        .maybeSingle();
      if (!org) redirect(page);
      await switchCompany(org.parent_id ?? org.id);
    }
  } catch (e) {
    // Успешное переключение кончается redirect — это не ошибка, а «готово».
    if (isRedirectError(e)) redirect(`/inventory/${itemId}`);
    redirect(page);
  }
  redirect(`/inventory/${itemId}`);
}
