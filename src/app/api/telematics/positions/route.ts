// Синк точек для карты KEPgeo — крон Vercel раз в минуту (vercel.json; чаще
// крон не бывает). Шаг фирмы решает `runPositionsSweep`: пока кто-то фирмы в
// KEPgeo — два синка за вызов (в начале и через 30 с), никого — раз в 5 минут
// (`positions-cadence.ts`). Поэтому вызов со зрителями длится ~30–35 с —
// под `maxDuration` с запасом. Защита: CRON_SECRET, как у остальных кронов.
//
// Журнал здоровья (131, «Нагрузка → Здоровье»): минутный крон пишет туда
// только СБОИ и не чаще раза в 15 минут (`positionsCronRecord`) — иначе
// 1440 строк в сутки и «последний прогон» ночного крона тонул бы в минутных
// успехах. Отдельного вида строки для минутного крона в схеме нет (check
// `kind in ('db_roundtrip','cron')`); строка отличается `detail.job`.
import { recordCronRun } from "@/lib/activity/track-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { POSITIONS_CRON_JOB, POSITIONS_CRON_RECORD_EVERY_MS, positionsCronFailed } from "@/lib/telematics/positions-cron";
import { runPositionsSweep } from "@/lib/telematics/positions-sync";

export const maxDuration = 55;

/** Сбой минутного крона — в журнал здоровья, если за 15 минут такой строки ещё не было. */
async function recordFailure(durationMs: number, detail: Record<string, unknown>): Promise<void> {
  try {
    const since = new Date(Date.now() - POSITIONS_CRON_RECORD_EVERY_MS).toISOString();
    const { data } = await createAdminClient()
      .from("health_samples")
      .select("id")
      .eq("kind", "cron")
      .eq("detail->>job", POSITIONS_CRON_JOB)
      .gte("created_at", since)
      .limit(1);
    if ((data?.length ?? 0) > 0) return;
  } catch {
    // Не прочитали — пишем: лишняя строка лучше пропущенного сбоя.
  }
  await recordCronRun(false, durationMs, { job: POSITIONS_CRON_JOB, ...detail });
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    const result = await runPositionsSweep();
    if (positionsCronFailed(result)) await recordFailure(Date.now() - startedAt, result);
    return Response.json({ ok: true, ...result });
  } catch (e) {
    console.error("[telematics/positions] failed:", e);
    await recordFailure(Date.now() - startedAt, { error: "failed" });
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
