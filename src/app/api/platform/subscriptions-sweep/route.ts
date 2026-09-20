// Vercel Cron (ежедневно 03:00 UTC): продвигает подписки по датам
// (trialing/active с истёкшей датой → read_only). Защита: CRON_SECRET.
// Сюда же прицеплены ночной синк телематики, чистка исходников импорта по
// сроку хранения и уборка выгрузок досье старше суток: на Vercel Hobby всего
// 2 крон-слота и оба заняты. У каждого прицепа свой catch — их падение не
// должно трогать биллинг.
import { sweepSubscriptions } from "@/lib/billing/sweep-server";
import { runTelematicsSweep } from "@/lib/telematics/sync-server";
import { sweepImportFiles } from "@/lib/import/retention-server";
import { sweepActivity } from "@/lib/activity/sweep";
import { sweepVehicleDays } from "@/lib/billing/vehicle-days-server";
import { recordCronRun } from "@/lib/activity/track-server";
import { sweepReportExports } from "@/lib/reports/export-storage-server";
import { sweepScheduledDismissals } from "@/lib/personnel/dismissal-sweep";
import { createAdminClient } from "@/lib/supabase/admin";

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
  // Замер парка компаний (142): основание для счёта. Своя обёртка — падение
  // замера не должно ронять биллинг.
  let vehicleDays: Awaited<ReturnType<typeof sweepVehicleDays>> | { error: string };
  try {
    vehicleDays = await sweepVehicleDays();
  } catch (e) {
    console.error("[platform/subscriptions-sweep] vehicle days failed:", e);
    vehicleDays = { error: "failed" };
  }
  // Увольнения с будущей датой (20.09): человек работает до последнего дня, и
  // в архив его убирает этот проход. Своя обёртка — падение не должно ронять
  // биллинг, но и молчать нельзя: пока проход не сработал, уволенный остаётся
  // в списке и в расчётах.
  let dismissals: Awaited<ReturnType<typeof sweepScheduledDismissals>> | { error: string };
  try {
    dismissals = await sweepScheduledDismissals();
  } catch (e) {
    console.error("[platform/subscriptions-sweep] dismissals failed:", e);
    dismissals = { error: "failed" };
  }
  // Выгрузки досье старше суток (150): при выгрузке убирается только своя организация,
  // а у той, что перестала выгружать, файлы лежали бы бессрочно. Наилучшее усилие.
  let reportExports: Awaited<ReturnType<typeof sweepReportExports>> | { error: string };
  try {
    reportExports = await sweepReportExports(createAdminClient());
  } catch (e) {
    console.error("[platform/subscriptions-sweep] report exports failed:", e);
    reportExports = { error: "failed" };
  }
  // «Здоровье» на экране «Нагрузка» должно краснеть и когда упал прицеп: иначе
  // учёт стоит месяцами при зелёном прогоне (случай 065 из AGENTS.md).
  const trailersOk = ![telematics, imports, activity, vehicleDays, reportExports, dismissals].some(
    (r) => r != null && "error" in r,
  );
  try {
    const result = await sweepSubscriptions();
    // Экран «Нагрузка → Здоровье» показывает последний прогон (131).
    await recordCronRun(trailersOk, Date.now() - startedAt, {
      ...result,
      telematics,
      imports,
      activity,
      vehicleDays,
      reportExports,
      dismissals,
    });
    return Response.json({
      ok: trailersOk,
      ...result,
      telematics,
      imports,
      activity,
      vehicleDays,
      reportExports,
      dismissals,
    });
  } catch (e) {
    console.error("[platform/subscriptions-sweep] failed:", e);
    await recordCronRun(false, Date.now() - startedAt, {
      telematics,
      imports,
      activity,
      vehicleDays,
      reportExports,
      dismissals,
      error: "failed",
    });
    return Response.json(
      { error: "failed", telematics, imports, activity, vehicleDays, reportExports, dismissals },
      { status: 500 },
    );
  }
}
