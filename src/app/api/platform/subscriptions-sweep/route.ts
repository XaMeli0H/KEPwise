// Vercel Cron (ежедневно 03:00 UTC): продвигает подписки по датам
// (trialing/active с истёкшей датой → read_only). Защита: CRON_SECRET.
// Сюда же прицеплены ночной синк телематики и чистка исходников импорта по
// сроку хранения: на Vercel Hobby всего 2 крон-слота и оба заняты. У каждого
// прицепа свой catch — их падение не должно трогать биллинг.
import { sweepSubscriptions } from "@/lib/billing/sweep-server";
import { runTelematicsSweep } from "@/lib/telematics/sync-server";
import { sweepImportFiles } from "@/lib/import/retention-server";
import { sweepActivity } from "@/lib/activity/sweep";
import { recordCronRun } from "@/lib/activity/track-server";

export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  const startedAt = Date.now();
  let telematics: Awaited<ReturnType<typeof runTelematicsSweep>> | { error: string };
  try {
    telematics = await runTelematicsSweep();
  } catch (e) {
    console.error("[platform/subscriptions-sweep] telematics failed:", e);
    telematics = { error: "failed" };
  }
  let imports: Awaited<ReturnType<typeof sweepImportFiles>> | { error: string };
  try {
    imports = await sweepImportFiles();
  } catch (e) {
    console.error("[platform/subscriptions-sweep] import retention failed:", e);
    imports = { error: "failed" };
  }
  // Статистика активности: события 90 дней, присутствие 30 (спек 13.09).
  let activity: Awaited<ReturnType<typeof sweepActivity>> | { error: string };
  try {
    activity = await sweepActivity();
  } catch (e) {
    console.error("[platform/subscriptions-sweep] activity retention failed:", e);
    activity = { error: "failed" };
  }
  try {
    const result = await sweepSubscriptions();
    // Экран «Нагрузка → Здоровье» показывает последний прогон (131).
    await recordCronRun(true, Date.now() - startedAt, { ...result, telematics, imports, activity });
    return Response.json({ ok: true, ...result, telematics, imports, activity });
  } catch (e) {
    console.error("[platform/subscriptions-sweep] failed:", e);
    await recordCronRun(false, Date.now() - startedAt, { telematics, imports, activity, error: "failed" });
    return Response.json({ error: "failed", telematics, imports, activity }, { status: 500 });
  }
}
