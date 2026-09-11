// Еженедельный AI-отчёт владельца платформы: admin client собирает компактные
// агрегаты по КАЖДОЙ организации → один вызов модели → markdown на русском →
// upsert в platform_reports. Ключ — платформенный (getSecret), НЕ ключи
// организаций; в квоты организаций не считается (расход владельца).
import Anthropic from "@anthropic-ai/sdk";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSecret } from "@/lib/platform/secrets";
import { getFeatureModel } from "@/lib/ai/feature-models";
import { logAiUsage } from "@/lib/ai/usage-log";
import { computeRows } from "@/lib/fuel/query";
import { complaintsBreakdown, fuelTrend } from "@/lib/assistant/aggregates";

export interface OrgWeekSummary {
  name: string;
  fleet: { total: number; inRepair: number };
  complaintsWeek: number;
  complaintTop: { key: string; count: number; sharePct: number }[];
  fuelRisers: { vehicle: string; lastDelta: number; streak: number }[];
  leavesNow: number;
  newRepairs: number;
}

/** Прошлая завершённая ISO-неделя (пн–вс) в UTC. Чистая — тестируется. */
export function lastCompletedWeek(now: Date): { start: string; end: string } {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = (d.getUTCDay() + 6) % 7; // пн=0
  d.setUTCDate(d.getUTCDate() - dow - 7);
  const start = d.toISOString().slice(0, 10);
  d.setUTCDate(d.getUTCDate() + 6);
  return { start, end: d.toISOString().slice(0, 10) };
}

/** Чистый рендер входа для модели: компактно, только сигнал. */
export function buildReportInput(orgs: OrgWeekSummary[]): string {
  return orgs
    .map((o) => {
      const lines = [
        `## ${o.name}`,
        `Парк: ${o.fleet.total} авто, в ремонте ${o.fleet.inRepair}. ` +
          `Новых ремонтов за неделю: ${o.newRepairs}. В отпуске сейчас: ${o.leavesNow}.`,
        `Жалоб за неделю: ${o.complaintsWeek}` +
          (o.complaintTop.length
            ? `; топ: ${o.complaintTop.map((t) => `${t.key} — ${t.count} (${t.sharePct}%)`).join(", ")}`
            : ""),
      ];
      if (o.fuelRisers.length) {
        lines.push(
          `Расход растёт: ${o.fuelRisers
            .map((f) => `${f.vehicle} +${f.lastDelta}% (${f.streak} мес. подряд)`)
            .join(", ")}`,
        );
      }
      return lines.join("\n");
    })
    .join("\n\n");
}

const SYSTEM = `Ты — аналитик курьерского автопарка. По сводке недели по нескольким фирмам напиши
короткий отчёт руководителю НА РУССКОМ, markdown. Формат: по фирме — 2-4 пункта фактов с числами
и 1-3 риска/рекомендации. Пиши только то, что следует из данных; не выдумывай. Без воды и вступлений.`;

async function collectOrgWeek(
  admin: ReturnType<typeof createAdminClient>,
  org: { id: string; name: string },
  start: string,
  end: string,
): Promise<OrgWeekSummary> {
  // Топливо помесячное: 5 месяцев назад — первый месяц уходит под baseline
  // (км считаются от предыдущего одометра), остаются 3 дельты для серий роста.
  const fuelSince = new Date(`${start}T00:00:00Z`);
  fuelSince.setUTCDate(1);
  fuelSince.setUTCMonth(fuelSince.getUTCMonth() - 5);
  const [
    { data: vehicles },
    { data: complaints },
    { data: tours },
    { data: leaves },
    { data: repairs },
    { data: fuel },
  ] = await Promise.all([
    admin
      .from("vehicles")
      .select("id, fleet_number, status, avg_fuel_consumption")
      .eq("organization_id", org.id)
      .eq("is_archived", false),
    admin
      .from("complaints")
      .select("driver_id, comment")
      .eq("organization_id", org.id)
      .gte("occurred_on", start)
      .lte("occurred_on", end),
    admin
      .from("tours")
      .select("tour_number, assigned_employee_id")
      .eq("organization_id", org.id),
    admin
      .from("leaves")
      .select("id")
      .eq("organization_id", org.id)
      .lte("starts_on", end)
      .gte("ends_on", start),
    admin
      .from("repairs")
      .select("id")
      .eq("organization_id", org.id)
      .gte("occurred_on", start)
      .lte("occurred_on", end),
    admin
      .from("fuel_entries")
      .select("id, vehicle_id, period_month, odometer, liters, comment, recorded_by")
      .eq("organization_id", org.id)
      .gte("period_month", fuelSince.toISOString().slice(0, 10))
      .order("period_month", { ascending: true }),
  ]);

  const tourOfDriver = new Map(
    (tours ?? [])
      .filter((t) => t.assigned_employee_id)
      .map((t) => [t.assigned_employee_id as string, t.tour_number]),
  );
  const complaintRows = (complaints ?? []).map((c) => {
    const viaDriver = c.driver_id ? tourOfDriver.get(c.driver_id) : undefined;
    const viaComment = /tour\s+(\S+)/i.exec(c.comment ?? "")?.[1];
    let key = viaDriver ?? viaComment ?? "—";
    if (key !== "—" && !key.toLowerCase().startsWith("tour")) key = `Tour ${key}`;
    return { key, month: "w" }; // динамика внутри недели не нужна
  });

  const byVehicle = new Map<string, NonNullable<typeof fuel>>();
  for (const e of fuel ?? []) {
    const list = byVehicle.get(e.vehicle_id) ?? [];
    list.push(e);
    byVehicle.set(e.vehicle_id, list);
  }
  const fuelRisers = [...byVehicle.entries()]
    .map(([vid, list]) => {
      const v = (vehicles ?? []).find((x) => x.id === vid);
      const rows = computeRows({ avg_fuel_consumption: v?.avg_fuel_consumption ?? null }, list);
      const t = fuelTrend(
        v?.fleet_number ?? "?",
        rows
          .filter((r) => !r.isBaseline)
          .map((r) => ({
            periodMonth: r.periodMonth.slice(0, 7),
            liters: r.liters,
            km: r.km,
            lPer100: r.lPer100,
          })),
      );
      const lastDelta = t.months.at(-1)?.deltaPct ?? null;
      return { vehicle: t.vehicle, lastDelta, streak: t.risingStreak };
    })
    .filter(
      (f): f is { vehicle: string; lastDelta: number; streak: number } =>
        f.lastDelta != null && f.streak >= 2,
    )
    .sort((a, b) => b.streak - a.streak)
    .slice(0, 5);

  return {
    name: org.name,
    fleet: {
      total: (vehicles ?? []).length,
      inRepair: (vehicles ?? []).filter((v) => v.status === "in_maintenance").length,
    },
    complaintsWeek: complaintRows.length,
    complaintTop: complaintsBreakdown(complaintRows)
      .slice(0, 3)
      .map(({ key, count, sharePct }) => ({ key, count, sharePct })),
    fuelRisers,
    leavesNow: (leaves ?? []).length,
    newRepairs: (repairs ?? []).length,
  };
}

export async function generateWeeklyReport(period?: {
  start: string;
  end: string;
}): Promise<{ id: string }> {
  const apiKey = await getSecret("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("platform ANTHROPIC_API_KEY is not configured");
  const admin = createAdminClient();

  const hasReport = async (periodStart: string) => {
    const { data } = await admin.from("platform_reports").select("id").eq("period_start", periodStart).maybeSingle();
    return (data?.id as string | undefined) ?? null;
  };

  let start: string;
  let end: string;
  if (period) {
    ({ start, end } = period);
    // Идемпотентность до вызова модели: Vercel повторяет неуспешные запуски
    // крона, и второй прогон платил за модель второй раз, а upsert ниже это
    // скрывал. Отчёт за неделю уже есть — отдаём его.
    const existing = await hasReport(start);
    if (existing) return { id: existing };
  } else {
    // Без периода — самая свежая завершённая неделя БЕЗ отчёта, до четырёх
    // назад. Пропущенный понедельник (крон не отработал) раньше оставался дырой
    // навсегда: во вторник это была «та же неделя», через неделю — следующая.
    const now = Date.now();
    let picked: { start: string; end: string } | null = null;
    for (let back = 0; back < 4 && !picked; back += 1) {
      const wk = lastCompletedWeek(new Date(now - back * 7 * 86_400_000));
      if (!(await hasReport(wk.start))) picked = wk;
    }
    if (!picked) {
      const latest = lastCompletedWeek(new Date(now));
      return { id: (await hasReport(latest.start)) as string };
    }
    ({ start, end } = picked);
  }

  const { data: orgs, error } = await admin.from("organizations").select("id, name").order("name");
  if (error) throw new Error(`organizations read failed: ${error.message}`);

  const summaries: OrgWeekSummary[] = [];
  for (const org of orgs ?? []) {
    summaries.push(await collectOrgWeek(admin, org, start, end));
  }

  const model = await getFeatureModel("report");
  const client = new Anthropic({ apiKey });
  const msg = await client.messages.create({
    model,
    max_tokens: 4000,
    system: SYSTEM,
    messages: [
      { role: "user", content: `Неделя ${start} — ${end}.\n\n${buildReportInput(summaries)}` },
    ],
  });
  const content = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
  logAiUsage({
    feature: "report",
    model,
    inputTokens: msg.usage.input_tokens,
    outputTokens: msg.usage.output_tokens,
    cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
    cacheCreationTokens: msg.usage.cache_creation_input_tokens ?? 0,
  });

  const { data: row, error: upsertError } = await admin
    .from("platform_reports")
    .upsert(
      {
        period_start: start,
        period_end: end,
        content_md: content,
        model,
        input_tokens: msg.usage.input_tokens,
        output_tokens: msg.usage.output_tokens,
      },
      { onConflict: "period_start" },
    )
    .select("id")
    .single();
  if (upsertError) throw new Error(`platform_reports upsert failed: ${upsertError.message}`);
  return { id: row.id };
}
