// Vercel Cron (ежедневно 03:00 UTC): продвигает подписки по датам
// (trialing/active с истёкшей датой → read_only). Защита: CRON_SECRET.
// Сюда же прицеплен ночной синк телематики: на Vercel Hobby всего 2 крон-слота
// и оба заняты, а падение телематики не должно трогать биллинг (свой catch).
import { sweepSubscriptions } from "@/lib/billing/sweep-server";
import { runTelematicsSweep } from "@/lib/telematics/sync-server";

export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  let telematics: Awaited<ReturnType<typeof runTelematicsSweep>> | { error: string };
  try {
    telematics = await runTelematicsSweep();
  } catch (e) {
    console.error("[platform/subscriptions-sweep] telematics failed:", e);
    telematics = { error: "failed" };
  }
  try {
    const result = await sweepSubscriptions();
    return Response.json({ ok: true, ...result, telematics });
  } catch (e) {
    console.error("[platform/subscriptions-sweep] failed:", e);
    return Response.json({ error: "failed", telematics }, { status: 500 });
  }
}
