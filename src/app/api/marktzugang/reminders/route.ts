// GET /api/marktzugang/reminders — ежедневная рассылка напоминаний Marktzugang
// (этап 6, спек § 13.7). Vercel Cron в двух расписаниях UTC (05:00 и 06:00,
// пн–пт) — работает только тот прогон, на который приходится 07 ч по Берлину:
// так час не сдвигается летом и зимой. `?force=1` — ручной запуск вне часа
// (тоже только с CRON_SECRET). Прогон — своей строкой в «Здоровье».
import { recordCronRun } from "@/lib/activity/track-server";
import { isSendHour } from "@/lib/marktzugang/reminder-plan";
import { MA_REMINDERS_CRON_JOB, runMaReminders } from "@/lib/marktzugang/reminders-server";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  const now = new Date();
  const force = new URL(req.url).searchParams.get("force") === "1";
  if (!force && !isSendHour(now)) return Response.json({ ok: true, skipped: "not_send_hour" });
  const startedAt = Date.now();
  try {
    const stats = await runMaReminders(now);
    // Красный и при «ничего не доставлено»: нет ключа Resend, нет подписок —
    // рассылка стоит, а сбоев вроде бы нет (класс 065, QA этапа 6).
    const ok = stats.failedCompanies === 0 && !(stats.sent === 0 && stats.undelivered > 0);
    await recordCronRun(ok, Date.now() - startedAt, { job: MA_REMINDERS_CRON_JOB, ...stats, failed: stats.failedCompanies });
    return Response.json({ ok, ...stats }, { status: ok ? 200 : 500 });
  } catch (e) {
    console.error("[marktzugang/reminders] run failed:", e instanceof Error ? e.message : e);
    await recordCronRun(false, Date.now() - startedAt, { job: MA_REMINDERS_CRON_JOB, error: "failed" });
    return Response.json({ ok: false, error: "failed" }, { status: 500 });
  }
}
