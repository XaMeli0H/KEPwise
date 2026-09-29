// GET /api/platform/demo-reset — ночной сброс публичного демо (212).
// Vercel Cron в 01:00 и 02:00 UTC: работает прогон, на который приходится 02–05 ч по
// Берлину, и только если прошлый сброс старше 20 ч — второй крон служит повтором, а не
// вторым сбросом за ночь. `?force=1` — ручной запуск вне часа (тоже только с CRON_SECRET).
// Прогон — своей строкой в «Здоровье» платформы (job "demo-reset").
import { recordCronRun } from "@/lib/activity/track-server";
import { DEMO_RESET_CRON_JOB, resetDemo } from "@/lib/demo/reset-server";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  const force = new URL(req.url).searchParams.get("force") === "1";
  const result = await resetDemo({ force });
  if (result.skipped) return Response.json({ ok: true, skipped: result.skipped });
  await recordCronRun(result.ok, result.durationMs, {
    job: DEMO_RESET_CRON_JOB,
    orgId: result.orgId ?? null,
    removedOrgs: result.removedOrgs ?? 0,
    removedFiles: result.removedFiles ?? 0,
    warnings: result.warnings?.length ?? 0,
    ...(result.error ? { error: result.error.slice(0, 300) } : {}),
  });
  if (!result.ok) console.error("[demo-reset] failed:", result.error);
  if (result.warnings?.length) console.error("[demo-reset] warnings:", result.warnings);
  return Response.json(
    { ok: result.ok, orgId: result.orgId ?? null, durationMs: result.durationMs, warnings: result.warnings?.length ?? 0 },
    { status: result.ok ? 200 : 500 },
  );
}
