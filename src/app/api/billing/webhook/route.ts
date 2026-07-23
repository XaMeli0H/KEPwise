// Webhook платёжного провайдера (ЗАГЛУШКА). Пока провайдер не подключён,
// StubProvider.verifySignature всегда false → 401 (ничего не принимаем). Реальный
// Paddle/Stripe реализует BillingProvider (verifySignature HMAC + parseEvent) —
// и этот роут через общий setSubscriptionState продвинет статус подписки.
import { getBillingProvider, eventToStatus } from "@/lib/billing/provider";
import { setSubscriptionState } from "@/lib/billing/mutate-server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(req: Request) {
  const rawBody = await req.text();
  const headers: Record<string, string> = {};
  req.headers.forEach((v, k) => {
    headers[k] = v;
  });

  const provider = getBillingProvider();
  if (!provider.verifySignature(rawBody, headers)) {
    return Response.json({ error: "invalid_signature" }, { status: 401 });
  }

  const event = provider.parseEvent(rawBody);
  if (!event) return Response.json({ ok: true, ignored: true });

  const status = eventToStatus(event.type);
  if (!status) return Response.json({ ok: true, ignored: true });

  // Успешный платёж → запись в историю списаний (provider_charge_id для дедупа).
  if (event.type === "payment_succeeded") {
    const amount = Number((event.metadata as { amountCents?: number } | undefined)?.amountCents ?? 0);
    const admin = createAdminClient();
    await admin.from("subscription_charges").insert({
      organization_id: event.organizationId,
      amount_cents: Math.max(0, Math.round(amount)),
      status: "paid",
      method: provider.name === "stub" ? null : provider.name,
      provider_charge_id: event.eventId ?? null,
    });
  }

  // TODO: идемпотентность — дедуп по event.eventId (таблица processed_webhook_events).
  await setSubscriptionState(
    event.organizationId,
    {
      status,
      provider: provider.name === "stub" ? null : provider.name,
      provider_subscription_id: event.providerSubscriptionId ?? null,
      provider_customer_id: event.providerCustomerId ?? null,
    },
    {
      source: "webhook",
      eventType: "provider_webhook",
      metadata: { type: event.type, eventId: event.eventId ?? null },
    },
  );

  return Response.json({ ok: true });
}
