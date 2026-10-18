// GET /api/warenschaden/sweep — ночной крон «ohne Folgen» (267): ожидаемые требования без
// бумаги, прождавшие срок головной организации, закрываются `no_consequence`. Vercel Cron
// раз в сутки (02:30 UTC); час не проверяется — прогон идемпотентен, повтор ничего не
// закроет дважды. Только с CRON_SECRET. Прогон — своей строкой в «Здоровье».
import { recordCronRun } from "@/lib/activity/track-server";
import { runWarenschadenSweep, WARENSCHADEN_SWEEP_CRON_JOB } from "@/lib/warenschaden/sweep-server";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    const stats = await runWarenschadenSweep(new Date());
    const ok = stats.failed === 0;
    await recordCronRun(ok, Date.now() - startedAt, { job: WARENSCHADEN_SWEEP_CRON_JOB, ...stats });
    return Response.json({ ok, ...stats }, { status: ok ? 200 : 500 });
  } catch (e) {
    console.error("[warenschaden/sweep] run failed:", e instanceof Error ? e.message : e);
    await recordCronRun(false, Date.now() - startedAt, { job: WARENSCHADEN_SWEEP_CRON_JOB, error: "failed" });
    return Response.json({ ok: false, error: "failed" }, { status: 500 });
  }
}
