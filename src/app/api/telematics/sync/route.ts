// Синк пробегов телематики (ежедневно ночью). Отдельный роут для внешнего
// триггера (pg_cron / GitHub Actions): родные крон-слоты Vercel Hobby заняты,
// поэтому ночной запуск также встроен в /api/platform/subscriptions-sweep.
// Защита: CRON_SECRET.
import { TELEMATICS_SWEEP_BUDGET_MS, deadlineIn } from "@/lib/telematics/budget";
import { runTelematicsSweep } from "@/lib/telematics/sync-server";

export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  try {
    // Бюджет меньше maxDuration: медленный провайдер не убивает роут на полпути.
    const result = await runTelematicsSweep({ deadline: deadlineIn(TELEMATICS_SWEEP_BUDGET_MS) });
    return Response.json({ ok: true, ...result });
  } catch (e) {
    console.error("[telematics/sync] failed:", e);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
