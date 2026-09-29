// GET /api/fleet/reminders — ежедневный push о сроке проверки огнетушителя (211).
// Vercel Cron в двух расписаниях UTC (05:00 и 06:00, каждый день) — работает только
// тот прогон, на который приходится 07 ч по Берлину: час не сдвигается летом и
// зимой. `?force=1` — ручной запуск вне часа (тоже только с CRON_SECRET). Прогон —
// своей строкой в «Здоровье».
import { recordCronRun } from "@/lib/activity/track-server";
import { FX_REMINDERS_CRON_JOB, isFxSendHour, runFxReminders } from "@/lib/inspection/fx-reminders-server";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  const now = new Date();
  const force = new URL(req.url).searchParams.get("force") === "1";
  if (!force && !isFxSendHour(now)) return Response.json({ ok: true, skipped: "not_send_hour" });
  const startedAt = Date.now();
  try {
    const stats = await runFxReminders(now);
    const ok = stats.failedLocations === 0;
    await recordCronRun(ok, Date.now() - startedAt, { job: FX_REMINDERS_CRON_JOB, ...stats, failed: stats.failedLocations });
    return Response.json({ ok, ...stats }, { status: ok ? 200 : 500 });
  } catch (e) {
    console.error("[fleet/reminders] run failed:", e instanceof Error ? e.message : e);
    await recordCronRun(false, Date.now() - startedAt, { job: FX_REMINDERS_CRON_JOB, error: "failed" });
    return Response.json({ ok: false, error: "failed" }, { status: 500 });
  }
}
