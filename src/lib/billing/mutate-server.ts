// Центральная мутация подписки (service role, обходит RLS). ПЕРЕИСПОЛЬЗУЕТСЯ платформенными
// actions и будущим webhook — это и есть чистый шов провайдера. Каждая мутация:
//   load-or-create строку → применить patch → записать append-only subscription_events →
//   revalidatePath (обновить баннер). Вызывать ТОЛЬКО из server actions / route handlers
//   (createAdminClient + revalidatePath — не импортировать в клиентские компоненты).
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Subscription, SubscriptionEvent } from "@/types/database";

export type SubscriptionPatch = Partial<
  Omit<Subscription, "id" | "organization_id" | "created_at" | "updated_at">
>;

export interface MutateCtx {
  source: SubscriptionEvent["source"]; // 'platform' | 'cron' | 'webhook' | 'system'
  actorUserId?: string | null;
  eventType?: string; // по умолчанию 'created' | 'status_changed'
  metadata?: Record<string, unknown>;
}

export async function setSubscriptionState(
  orgId: string,
  patch: SubscriptionPatch,
  ctx: MutateCtx,
): Promise<Subscription> {
  const admin = createAdminClient();

  const { data: existing, error: readErr } = await admin
    .from("subscriptions")
    .select("*")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readErr) throw new Error(`subscriptions read failed: ${readErr.message}`);

  const fromStatus = (existing?.status as string | undefined) ?? null;

  let saved: Subscription;
  if (existing) {
    const { data, error } = await admin
      .from("subscriptions")
      .update(patch)
      .eq("organization_id", orgId)
      .select("*")
      .single();
    if (error) throw new Error(`subscription update failed: ${error.message}`);
    saved = data as Subscription;
  } else {
    const { data, error } = await admin
      .from("subscriptions")
      .insert({ organization_id: orgId, ...patch })
      .select("*")
      .single();
    if (error) throw new Error(`subscription insert failed: ${error.message}`);
    saved = data as Subscription;
  }

  await admin.from("subscription_events").insert({
    organization_id: orgId,
    subscription_id: saved.id,
    event_type: ctx.eventType ?? (existing ? "status_changed" : "created"),
    from_status: fromStatus,
    to_status: saved.status,
    actor_user_id: ctx.actorUserId ?? null,
    source: ctx.source,
    metadata: ctx.metadata ?? {},
  });

  // Обновляем layout, чтобы баннер/гейт пересчитались у клиента.
  revalidatePath("/", "layout");
  return saved;
}
