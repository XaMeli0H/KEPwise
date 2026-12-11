// Еженедельный AI-отчёт владельца платформы: admin client собирает компактные
// агрегаты по КАЖДОЙ организации → один вызов модели → markdown на русском →
// upsert в platform_reports. Ключ — платформенный (aiPlatformKey), НЕ ключи
// организаций; в квоты организаций не считается (расход владельца).
import type Anthropic from "@anthropic-ai/sdk";
import { aiConfigured, aiModelId, aiOrgEnabled, noThinking, aiPlatformKey, createPlatformAiClient } from "@/lib/ai/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { getFeatureModel } from "@/lib/ai/feature-models";
import { logAiUsage } from "@/lib/ai/usage-log";
import { DEFAULT_TIMEZONE } from "@/lib/i18n/datetime";
import { complaintsBreakdown } from "@/lib/assistant/aggregates";
import { prevMonth, type VehicleDay, type VehicleDayEvent } from "@/lib/billing/vehicle-days";
import { billingOverview, showPrevious, type MonthBillState, type MonthView } from "@/lib/billing/month-bill";
import type { Subscription } from "@/types/database";

/** Следующий день `YYYY-MM-DD`. */
function nextDay(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Первое число месяца, следующего за `YYYY-MM`. */
function nextMonthStart(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

export interface OrgWeekSummary {
  name: string;
  fleet: { total: number; inRepair: number };
  /** Площадки компании с числом машин; пусто — локаций нет (127). */
  locations: { name: string; vehicles: number }[];
  complaintsWeek: number;
  complaintTop: { key: string; count: number; sharePct: number }[];
  leavesNow: number;
  newRepairs: number;
  /** Счёт по факту автопарка (01.10): прошлый месяц — итог, текущий — пока. */
  billing: { previous: BillLine | null; current: BillLine } | null;
}

export interface BillLine {
  month: string;
  state: MonthBillState;
  vehicles: number;
  netCents: number | null;
}

function billLine(v: MonthView): BillLine {
  return { month: v.month, state: v.bill.state, vehicles: v.bill.vehicles, netCents: v.bill.price?.netCents ?? null };
}

function billText(b: BillLine): string {
  if (b.state === "prepaid") return "оплачено за год";
  if (b.state === "free") return "бесплатно (пробный период)";
  if (b.state === "noData") return "нет данных для счёта";
  return `${b.vehicles} машин, ${((b.netCents ?? 0) / 100).toFixed(2).replace(".", ",")} €`;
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

/**
 * Названия фирм и локаций в модель не уходят (02.10, «чтобы клиенты не
 * переживали»): вместо них «Фирма 1», «Локация 1.2», а в готовый текст
 * настоящие названия возвращаются здесь же. Чистая — тестируется.
 */
export function pseudonymizeSummaries(orgs: OrgWeekSummary[]): {
  masked: OrgWeekSummary[];
  restore: (text: string) => string;
} {
  const pairs: [string, string][] = [];
  const masked = orgs.map((o, i) => {
    const alias = `Фирма ${i + 1}`;
    pairs.push([alias, o.name]);
    const locations = o.locations.map((l, j) => {
      const locAlias = `Локация ${i + 1}.${j + 1}`;
      pairs.push([locAlias, l.name]);
      return { ...l, name: locAlias };
    });
    return { ...o, name: alias, locations };
  });
  // Длинные псевдонимы первыми: «Фирма 12» не должна стать «<Фирма 1>2».
  const ordered = [...pairs].sort((a, b) => b[0].length - a[0].length);
  const restore = (text: string) =>
    ordered.reduce((acc, [alias, real]) => acc.split(alias).join(real), text);
  return { masked, restore };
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
      // Локации — строкой внутри компании, а не отдельной «фирмой»: до 14.09
      // отчёт шёл по всем организациям подряд, и депо выглядело своей фирмой.
      if (o.locations.length) {
        lines.push(
          `Локации: ${o.locations.map((l) => `${l.name} — ${l.vehicles}`).join(", ")}`,
        );
      }
      // Счёт по факту (01.10): итог прошлого месяца виден и в первую неделю нового.
      if (o.billing) {
        const { previous, current } = o.billing;
        lines.push(
          previous
            ? `Подписка: счёт за ${previous.month} — ${billText(previous)}; ${current.month} пока — ${billText(current)}.`
            : `Подписка: ${current.month} пока — ${billText(current)}.`,
        );
      }
      return lines.join("\n");
    })
    .join("\n\n");
}

const SYSTEM = `Ты — аналитик курьерского автопарка. По сводке недели по нескольким фирмам напиши
короткий отчёт руководителю НА РУССКОМ, markdown. Формат: по фирме — 2-4 пункта фактов с числами
и 1-3 риска/рекомендации. Пиши только то, что следует из данных; не выдумывай. Без воды и вступлений.

Строка «Локации» — это площадки ОДНОЙ фирмы, а не разные фирмы: их не сравнивают как конкурентов,
но перекос между ними (весь парк на одной, ремонты на другой) стоит назвать.
Строка «Подписка» — счёт против факта: если машин по факту больше, чем в тарифе, это первое, что
надо вынести в рекомендации; если замеров ещё нет, про подписку не пиши вовсе.
Фирмы и локации названы «Фирма N» и «Локация N.M» — пиши эти названия ДОСЛОВНО, без склонений и
кавычек: настоящие имена подставятся после.`;

interface Company {
  id: string;
  name: string;
  /** Головная плюс все её локации: цифры компании — сумма по дереву (127). */
  orgIds: string[];
  locations: { id: string; name: string }[];
}

async function collectOrgWeek(
  admin: ReturnType<typeof createAdminClient>,
  org: Company,
  start: string,
  end: string,
  month: string,
): Promise<OrgWeekSummary> {
  const [
    { data: vehicles },
    { data: complaints },
    { data: tours },
    { count: leavesCount },
    { count: repairsCount },
  ] = await Promise.all([
    admin
      .from("vehicles")
      .select("id, status, organization_id")
      .in("organization_id", org.orgIds)
      .eq("is_archived", false),
    // Разрез по турам — счёт: жалобы недели читаем целиком, страницами.
    readAll((f, t) =>
      admin
        .from("complaints")
        .select("driver_id, client_tour_no")
        .in("organization_id", org.orgIds)
        .gte("occurred_on", start)
        .lte("occurred_on", end)
        .order("occurred_on")
        .order("id")
        .range(f, t),
    ),
    admin
      .from("tours")
      .select("tour_number, assigned_employee_id")
      .in("organization_id", org.orgIds),
    // Отпуска и ремонты недели нужны только числом — счётчик без строк, без
    // потолка в тысячу.
    admin
      .from("leaves")
      .select("id", { count: "exact", head: true })
      .in("organization_id", org.orgIds)
      .lte("starts_on", end)
      .gte("ends_on", start),
    admin
      .from("repairs")
      .select("id", { count: "exact", head: true })
      .in("organization_id", org.orgIds)
      // Отменённый ремонт — не ремонт недели (247): работа не делалась.
      .neq("status", "cancelled")
      .gte("occurred_on", start)
      .lte("occurred_on", end),
  ]);

  const tourOfDriver = new Map(
    (tours ?? [])
      .filter((t) => t.assigned_employee_id)
      .map((t) => [t.assigned_employee_id as string, t.tour_number]),
  );
  const complaintRows = (complaints ?? []).map((c) => {
    const viaDriver = c.driver_id ? tourOfDriver.get(c.driver_id) : undefined;
    // Номер тура с бумаги — точнее текущего тура водителя.
    let key = c.client_tour_no || viaDriver || "—";
    if (key !== "—" && !key.toLowerCase().startsWith("tour")) key = `Tour ${key}`;
    return { key, month: "w" }; // динамика внутри недели не нужна
  });

  // Счёт по факту (01.10). Fail-soft: отчёт из-за подписки не должен падать.
  // «Сегодня» для счёта — день после конца недели: строка замера описывает
  // вчерашний день (213), и воскресенье недели должно войти в месяц.
  let billing: OrgWeekSummary["billing"] = null;
  try {
    const from = `${prevMonth(month)}-01`;
    const [{ data: sub }, { data: days }, { data: events }] = await Promise.all([
      admin.from("subscriptions").select("*").eq("organization_id", org.id).maybeSingle(),
      readAll<VehicleDay>((f, t) =>
        admin
          .from("organization_vehicle_days")
          .select("day, live_count, recent_archived_count, counted, billable")
          .eq("organization_id", org.id)
          .gte("day", from)
          .lt("day", nextMonthStart(month))
          .order("day")
          .range(f, t),
      ),
      readAll<VehicleDayEvent>((f, t) =>
        admin
          .from("organization_vehicle_day_events")
          .select("day, action, reason, created_at")
          .eq("organization_id", org.id)
          .gte("day", from)
          .order("created_at")
          .range(f, t),
      ),
    ]);
    if (sub) {
      const s = sub as Subscription;
      const coupon = s.coupon_id
        ? ((await admin.from("coupons").select("kind, value, applies_to").eq("id", s.coupon_id).maybeSingle()).data ?? null)
        : null;
      // Одна мера на весь проект: `billingOverview`, тот же, что в кабинете и у клиента.
      const o = billingOverview({
        sub: s,
        days: (days ?? []) as VehicleDay[],
        events: (events ?? []) as VehicleDayEvent[],
        coupon,
        today: nextDay(end),
        now: new Date(`${end}T23:59:59Z`),
        // Отчёт и так считает недели по поясу платформы (компании — Германия).
        tz: DEFAULT_TIMEZONE,
      });
      // Прошлый месяц — по тому же правилу, что экраны: фирмы тогда не было — не пишем.
      billing = { previous: showPrevious(o.previous) ? billLine(o.previous) : null, current: billLine(o.current) };
    }
  } catch (e) {
    console.error("[platform/weekly-report] billing skipped:", org.id, e);
  }

  const vehiclesByOrg = new Map<string, number>();
  for (const v of vehicles ?? []) {
    const id = v.organization_id as string;
    vehiclesByOrg.set(id, (vehiclesByOrg.get(id) ?? 0) + 1);
  }

  return {
    name: org.name,
    fleet: {
      total: (vehicles ?? []).length,
      inRepair: (vehicles ?? []).filter((v) => v.status === "in_maintenance").length,
    },
    locations: org.locations.map((l) => ({ name: l.name, vehicles: vehiclesByOrg.get(l.id) ?? 0 })),
    billing,
    complaintsWeek: complaintRows.length,
    complaintTop: complaintsBreakdown(complaintRows)
      .slice(0, 3)
      .map(({ key, count, sharePct }) => ({ key, count, sharePct })),
    leavesNow: leavesCount ?? 0,
    newRepairs: repairsCount ?? 0,
  };
}

export async function generateWeeklyReport(period?: {
  start: string;
  end: string;
}): Promise<{ id: string }> {
  const apiKey = await aiPlatformKey();
  if (!aiConfigured(apiKey)) throw new Error("platform ANTHROPIC_API_KEY is not configured");
  const admin = createAdminClient();

  const hasReport = async (periodStart: string) => {
    const { data, error } = await admin.from("platform_reports").select("id").eq("period_start", periodStart).maybeSingle();
    // Ошибка чтения ≠ «отчёта нет»: иначе отчёт за неделю генерировался и оплачивался
    // дважды (17.11.2026). Падаем — крон отчитается об ошибке, как при остальных сбоях.
    if (error) throw new Error(`platform_reports read failed: ${error.message}`);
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

  const { data: orgs, error } = await admin
    .from("organizations")
    .select("id, name, parent_id, is_demo")
    .order("name");
  if (error) throw new Error(`organizations read failed: ${error.message}`);

  // Отчёт идёт по КОМПАНИЯМ, а не по организациям: локация (127) — это тоже
  // строка в organizations, и до 14.09 депо попадало в отчёт отдельной фирмой
  // со своим парком. Теперь локации — строка внутри своей компании.
  // Публичное демо (212) — не клиент: в отчёт владельцу не попадает.
  const all = ((orgs ?? []) as { id: string; name: string; parent_id: string | null; is_demo?: boolean }[]).filter(
    (o) => !o.is_demo,
  );
  const companies: Company[] = all
    .filter((o) => !o.parent_id)
    .map((head) => {
      const locations = all.filter((o) => o.parent_id === head.id).map((o) => ({ id: o.id, name: o.name }));
      return { id: head.id, name: head.name, orgIds: [head.id, ...locations.map((l) => l.id)], locations };
    });

  // Фирма выключила ИИ (216) — её данные модели не уходят и в отчёт владельца.
  const enabled = await Promise.all(companies.map((c) => aiOrgEnabled(c.id)));
  const aiCompanies = companies.filter((_, i) => enabled[i]);

  // Месяц, за который считаем замер парка: месяц конца недели.
  const month = end.slice(0, 7);
  const summaries: OrgWeekSummary[] = [];
  for (const company of aiCompanies) {
    summaries.push(await collectOrgWeek(admin, company, start, end, month));
  }

  const { masked, restore } = pseudonymizeSummaries(summaries);
  const model = await getFeatureModel("report");
  const client = await createPlatformAiClient();
  const msg = await client.messages.create({
    model: aiModelId(model),
    max_tokens: 4000,
    ...noThinking(model),
    system: SYSTEM,
    messages: [
      { role: "user", content: `Неделя ${start} — ${end}.\n\n${buildReportInput(masked)}` },
    ],
  });
  const content = restore(
    msg.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim(),
  );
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
