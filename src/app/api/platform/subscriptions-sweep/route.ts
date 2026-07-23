// Vercel Cron (ежедневно 03:00 UTC): продвигает подписки по датам
// (trial→past_due→read_only). Защита: CRON_SECRET (Vercel подставляет в Authorization).
import { sweepSubscriptions } from "@/lib/billing/sweep-server";

export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  try {
    const result = await sweepSubscriptions();
    return Response.json({ ok: true, ...result });
  } catch (e) {
    console.error("[platform/subscriptions-sweep] failed:", e);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
