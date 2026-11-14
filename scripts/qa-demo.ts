/**
 * npm run qa:demo — ночной сброс демо против ЛОКАЛЬНОГО стека и проверка результата.
 *
 * Зачем: засев демо (src/lib/demo/seed.ts) идёт в облаке каждую ночь в 03:00, и дрейф
 * схемы (новая колонка NOT NULL, новый сторож) иначе впервые проявился бы там — пустой
 * витриной. Здесь тот же `runDemoReset`, что у крона, и тот же движок напоминаний, что у
 * приложения (`getReminders` под сессией посетителя), без подстановок данных.
 *
 * Проверяет: новая демо-компания есть и записана в platform_secrets; старые демо и их
 * файлы удалены; ключевые таблицы не пусты; части «год работы» отработали; в ленте
 * посетителя красное и жёлтое есть, но меньшинством (с 10.11 демо показывает все статусы;
 * прежнее правило 29.09 «ни одной красной» владелец снял).
 *
 * .env.local читается принудительно (как seed-скрипты). Против облака не запускать.
 */
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { lastFinishedMonth } from "../src/lib/fuel-audit/seed-months";

function loadEnv() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}
loadEnv();

// Модули приложения тянут «server-only» и next/headers — подменяем только эти два пакета.
const STUBS: Record<string, string> = {
  "server-only": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/server-only.cjs")).href,
  "next/headers": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/next-headers.cjs")).href,
};
// registerHooks (Node ≥ 22.15) — синхронные хуки и для require, и для import; в @types/node 20 их ещё нет.
type ResolveResult = { url: string; shortCircuit?: boolean; format?: string };
type ResolveHook = (specifier: string, context: unknown, next: (s: string, c: unknown) => ResolveResult) => ResolveResult;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };
registerHooks({
  resolve(specifier, context, next) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, shortCircuit: true, format: "commonjs" };
    return next(specifier, context);
  },
});

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
if (!url || !serviceKey || !anonKey) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url)) {
  console.error(`qa:demo runs only against the local stack, not ${url}`);
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const failures: string[] = [];
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? "  ok " : "  FAIL"} ${msg}`);
  if (!ok) failures.push(msg);
};

async function count(table: string, orgId: string): Promise<number> {
  const { count: n, error } = await admin.from(table).select("*", { count: "exact", head: true }).eq("organization_id", orgId);
  if (error) throw new Error(`${table}: ${error.message}`);
  return n ?? 0;
}

async function storageFiles(orgId: string): Promise<number> {
  const { ORG_KEYED_BUCKETS } = await import("../src/lib/demo/storage-cleanup");
  let n = 0;
  for (const bucket of ORG_KEYED_BUCKETS) {
    const stack = [orgId];
    while (stack.length) {
      const folder = stack.pop() as string;
      const { data } = await admin.storage.from(bucket).list(folder, { limit: 1000 });
      for (const row of data ?? []) {
        if (row.id === null) stack.push(`${folder}/${row.name}`);
        else n++;
      }
    }
  }
  return n;
}

/** Потолки ленты напоминаний посетителя: «плохое» есть, но меньшинством (заказ владельца 10.11). */
// 11.11 потолки подняты (было 12 и 42): статусы получили ещё три раздела — топливные карты,
// страховки и Marktzugang, это +2 красных и +10 жёлтых. Запас в три-семь строк нужен, потому
// что счёт зависит от дня: срок «сегодня» жёлтый, завтра красный, и проверка на самой границе
// падала бы через ночь. Растёт дальше — не поднимать молча, а решать с владельцем: лента из
// сотни строк уже не «видно все статусы», а «никто не разбирает».
const RED_LIMIT = 15;
const YELLOW_LIMIT = 55;

async function main() {
  const { runDemoReset } = await import("../src/lib/demo/reset");
  const { DEMO_HIDDEN_DEPOT_NAME, DEMO_ORG_SECRET, DEMO_VISITOR_EMAIL } = await import("../src/lib/demo/constants");

  const { data: before } = await admin.from("organizations").select("id").eq("is_demo", true).limit(100);
  const oldIds = (before ?? []).map((o) => o.id as string);
  const oldFiles = await Promise.all(oldIds.map(storageFiles));

  console.log(`Demo reset (local) — old demo orgs: ${oldIds.length}, their files: ${oldFiles.reduce((a, b) => a + b, 0)}`);
  // Файлы демо (лица, фото вещей) — с диска: локально сайт может быть не запущен.
  const { fsDemoAssets } = await import("./showcase/assets");
  const result = await runDemoReset(admin, { force: true, asset: fsDemoAssets });
  console.log(`  reset: ok=${result.ok} in ${(result.durationMs / 1000).toFixed(1)} s, removed orgs ${result.removedOrgs ?? 0}, files ${result.removedFiles ?? 0}`);
  if (result.warnings?.length) console.log("  warnings:", result.warnings);
  if (!result.ok || !result.orgId) {
    console.error("  error:", result.error);
    process.exit(1);
  }
  const companyId = result.orgId;

  // ── Подмена ──
  const { data: secret } = await admin.from("platform_secrets").select("value").eq("name", DEMO_ORG_SECRET).maybeSingle();
  check(secret?.value === companyId, "platform_secrets.demo_org_id points to the new company");
  const { data: demoOrgs } = await admin.from("organizations").select("id, parent_id, name").eq("is_demo", true).limit(100);
  check(
    (demoOrgs ?? []).length === 3,
    `exactly 3 demo orgs live (company + Potsdam + ${DEMO_HIDDEN_DEPOT_NAME}), found ${(demoOrgs ?? []).length}`,
  );
  const depotId = (demoOrgs ?? []).find((o) => o.parent_id === companyId && o.name === "Potsdam")?.id as string;
  check(Boolean(depotId), "depot «Potsdam» belongs to the new company");
  const hiddenDepotId = (demoOrgs ?? []).find((o) => o.parent_id === companyId && o.name === DEMO_HIDDEN_DEPOT_NAME)?.id as string;
  check(Boolean(hiddenDepotId), `depot «${DEMO_HIDDEN_DEPOT_NAME}» (visitor not a member) belongs to the new company`);
  for (const [i, id] of oldIds.entries()) {
    const { count: left } = await admin.from("organizations").select("*", { count: "exact", head: true }).eq("id", id);
    check(!left, `old demo org ${id.slice(0, 8)} deleted`);
    const files = await storageFiles(id);
    check(files === 0, `old demo org ${id.slice(0, 8)}: storage files ${oldFiles[i]} → ${files}`);
  }
  // С 10.11 одна клетка недели намеренно открыта (DemoLive.openWeekday): демо показывает
  // дыру в плане и свободного FLEX рядом. Больше одной — уже сбой расстановки замен.
  check(result.seed?.openTourDays === 1, `exactly one tour day is left open on purpose, the rest is covered by FLEX (open tour days: ${result.seed?.openTourDays})`);

  // ── «Год работы» (10.11): люди с лицом и входом, объём и статусы по разделам ──
  console.log("  team:", JSON.stringify(result.team));
  check((result.team?.accounts ?? 0) >= 6, `team accounts linked to employee cards (${result.team?.accounts ?? 0})`);
  check((result.team?.photos ?? 0) >= 7, `team portraits uploaded (${result.team?.photos ?? 0})`);
  for (const [name, part] of Object.entries(result.year ?? {})) {
    const rows = Object.values(part.rows).reduce((a, b) => a + b, 0);
    console.log(`  year ${name}: rows ${rows}${part.statuses ? ` · statuses ${Object.keys(part.statuses).length}` : ""}`);
    for (const n of part.notes ?? []) console.log(`     · ${n}`);
    check(rows > 0, `year part «${name}» wrote rows`);
  }
  // Число частей — из самого списка: новая часть не должна требовать правки здесь (11.11 их стало 9).
  const { YEAR_PARTS } = await import("../src/lib/demo/year");
  const partNames = Object.keys(YEAR_PARTS);
  const ran = Object.keys(result.year ?? {});
  check(
    partNames.every((p) => ran.includes(p)),
    `all ${partNames.length} year parts ran (missing: ${partNames.filter((p) => !ran.includes(p)).join(", ") || "none"})`,
  );

  // ── Топливо: аудит «готов» и без открытых находок, привязка совпадает с пересчётом приложения ──
  const fuel = result.seed?.fuel;
  console.log("  fuel:", JSON.stringify(fuel));
  check(Boolean(fuel && fuel.transactions > 0), `fuel transactions seeded (${fuel?.transactions ?? 0})`);
  check(fuel?.unresolved === 0, `every refuel linked to card, holder and vehicle (unresolved: ${fuel?.unresolved})`);
  check((fuel?.warnings ?? []).length === 0, `fuel month-summary story planted without warnings${fuel?.warnings.length ? ` — ${fuel.warnings.join("; ")}` : ""}`);
  check(fuel?.recomputeChanged === 0, `app recompute changes nothing in seeded linkage/prices (changed: ${fuel?.recomputeChanged})`);
  {
    // С 10.11 демо показывает все статусы аудита (правило «ничего красного» снято владельцем):
    // решённые находки закрытых месяцев со всеми тремя вердиктами и небольшое число открытых —
    // только в последнем завершённом и идущем месяце. Открытая находка в закрытом месяце
    // превратила бы его в «открыт снова» (проверяет и статус месяца ниже).
    const berlinToday0 = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
    const keepFrom = lastFinishedMonth(berlinToday0);
    const { data: fRows } = await admin.from("fuel_audit_findings")
      .select("rule, status, period_from, note, severity").eq("organization_id", companyId).eq("resolved_gone", false).limit(1000);
    const all = (fRows ?? []) as Array<{ rule: string; status: string; period_from: string | null; note: string; severity: string }>;
    const open = all.filter((f) => f.status === "open");
    const resolved = all.filter((f) => f.status !== "open");
    // Верхняя граница поднята с 18 до 26 после истории ролей (12.11): у каждого из девяти закрытых
    // месяцев своя роль, и решённых находок стало больше. Смысл прежний — набор, а не стена.
    check(all.length >= 8 && all.length <= 26, `fuel audit: a believable set of findings (${all.length}: ${fuel?.findingRules.join(", ")})`);
    check(open.length >= 2 && open.length <= 4, `fuel audit: 2–4 open findings (open ${open.length})`);
    const openOld = open.filter((f) => (f.period_from ?? "9999").slice(0, 7) < keepFrom);
    check(openOld.length === 0, `fuel audit: open findings only in ${keepFrom} and later (in closed months: ${openOld.length})`);
    const verdicts = new Set(resolved.map((f) => f.status));
    check(["ok", "wrong_vehicle", "violation"].every((s) => verdicts.has(s)), `fuel audit: resolved findings carry every verdict (${[...verdicts].join(", ")})`);
    check(resolved.every((f) => f.note.trim() !== "") && resolved.length >= 6, `fuel audit: resolved findings have a note (${resolved.length} resolved)`);
  }
  {
    // Аудит по месяцам (250): начало аудита задано, прошлые месяцы закрыты, последний
    // завершённый месяц не закрыт — он «ждёт счёт» (у его первой половины счёта нет).
    // Проверяем не только журнал, но и ВЫЧИСЛЕННЫЙ статус — тем же загрузчиком, что у экрана:
    // журнал «closed» при хвостах экран показал бы «открыт снова».
    const { data: settings } = await admin.from("fuel_audit_settings")
      .select("audit_start_month").eq("organization_id", companyId).maybeSingle();
    check(Boolean(settings?.audit_start_month), `fuel audit start month set (${settings?.audit_start_month})`);
    check((fuel?.closedMonths.length ?? 0) > 0, `past fuel months closed in the month journal (${fuel?.closedMonths.length ?? 0})`);
    const { data: events } = await admin.from("fuel_audit_month_events").select("month, kind")
      .eq("organization_id", companyId).limit(200);
    const closedSeeded = new Set((events ?? []).filter((e) => e.kind === "closed").map((e) => (e.month as string).slice(0, 7)));
    check(closedSeeded.size === (fuel?.closedMonths.length ?? -1), `journal has one «closed» per past month (${closedSeeded.size})`);
    const berlinToday = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
    const lastFinished = lastFinishedMonth(berlinToday);
    check(!closedSeeded.has(lastFinished), `last finished month ${lastFinished} has no «closed» in the journal`);
    const { loadMonthViews } = await import("../src/lib/fuel-audit/month-server");
    const views = await loadMonthViews(companyId, "Europe/Berlin", [...closedSeeded, lastFinished]);
    const statusOf = (m: string) => views.find((v) => v.month === m)?.status ?? "missing";
    const notClosed = [...closedSeeded].filter((m) => statusOf(m) !== "closed").map((m) => `${m}: ${statusOf(m)}`);
    check(notClosed.length === 0, `closed months are «closed» by computed status${notClosed.length ? ` — ${notClosed.join(", ")}` : ` (${closedSeeded.size})`}`);
    check(statusOf(lastFinished) === "waiting_invoice", `last finished month ${lastFinished} is «waiting for invoice» (status: ${statusOf(lastFinished)})`);

    // Итог месяца (решение владельца 12.11, OPEN 36): у каждого закрытого месяца демо — снимок,
    // который экран читает как итог, а не «итог не собрался». Читаем тем же `snapshotState`.
    const { snapshotState } = await import("../src/lib/fuel-audit/month-summary");
    type Ev = { id: string; month: string; kind: string; actor_id: string | null; created_at: string; reason: string; details: unknown };
    const { data: journal } = await admin.from("fuel_audit_month_events")
      .select("id, month, kind, actor_id, created_at, reason, details")
      .eq("organization_id", companyId).in("kind", ["closed", "reopened"]).order("created_at").order("id").limit(500);
    const byMonth = new Map<string, Ev[]>();
    for (const e of (journal ?? []) as Ev[]) byMonth.set(e.month.slice(0, 7), [...(byMonth.get(e.month.slice(0, 7)) ?? []), e]);
    const snapshots = [...closedSeeded].sort().map((m) => ({ month: m, state: snapshotState((byMonth.get(m) ?? []) as unknown as Parameters<typeof snapshotState>[0]) }));
    const missing = snapshots.filter((s) => s.state.state !== "snapshot").map((s) => `${s.month}: ${s.state.state}`);
    check(missing.length === 0, `every closed month carries a month summary${missing.length ? ` — ${missing.join(", ")}` : ` (${snapshots.length}, seed reports ${fuel?.summarizedMonths})`}`);
    const people = snapshots.map((s) => (s.state.state === "snapshot" ? s.state.summary.people : []));
    const notes = snapshots.filter((s) => (byMonth.get(s.month) ?? []).some((e) => e.kind === "closed" && e.reason.trim()));
    console.log(`  month summaries: ${snapshots.map((s, i) => `${s.month} v${s.state.state === "snapshot" ? s.state.summary.counts.violations : "-"}${people[i].length ? ` streak ${Math.max(...people[i].map((p) => p.streak))}` : ""}`).join(", ")}; notes on ${notes.map((s) => s.month).join(", ") || "none"}`);
    // Главные блоки итога видны в демо (раунд 2 от 12.11, решение владельца 10.11 «все статусы»):
    // последний закрытый месяц — то, что посетитель откроет первым. В нём повтор «3-й месяц
    // подряд» и ещё один человек, деньги нарушений и оценка перерасхода; в трёх последних
    // закрытых — все три исхода аудита. Серия растёт по месяцам: 1, 2, 3.
    const lastThree = snapshots.slice(-3).map((s) => (s.state.state === "snapshot" ? s.state.summary : null));
    const latest = lastThree[lastThree.length - 1];
    const streaks = lastThree.map((x) => Math.max(0, ...(x?.people ?? []).map((p) => p.streak)));
    for (const x of lastThree) {
      if (!x) continue;
      console.log(`  summary ${x.month}: violations ${x.counts.violations}, people ${x.people.map((p) => `${p.kind}×${p.violations} streak ${p.streak} ${p.netEur} €`).join(" | ") || "—"}, violationNet ${x.money.violationNet} €, overNorm ${x.money.overNorm.liters} l / ${x.money.overNorm.estimateEur ?? "null"} €, outcome ok ${x.outcome.ok} / wrong ${x.outcome.wrongVehicle} / violation ${x.outcome.violation}`);
    }
    check(streaks.join(",") === "1,2,3", `the repeat grows over the last three closed months (max streak ${streaks.join(", ")})`);
    check((latest?.people ?? []).some((p) => p.streak >= 3) && (latest?.people.length ?? 0) >= 2,
      `latest closed month ${latest?.month}: a repeat offender (streak ≥ 3) and at least two people (${latest?.people.length ?? 0})`);
    check((latest?.money.violationNet ?? 0) > 0, `latest closed month: money spent on violations (${latest?.money.violationNet} €)`);
    check(latest?.money.overNorm.estimateEur != null && latest.money.overNorm.estimateEur > 0, `latest closed month: overspend estimate (${latest?.money.overNorm.estimateEur} €)`);
    const outcomes = lastThree.reduce((a, x) => ({ ok: a.ok + (x?.outcome.ok ?? 0), wrong: a.wrong + (x?.outcome.wrongVehicle ?? 0), violation: a.violation + (x?.outcome.violation ?? 0) }), { ok: 0, wrong: 0, violation: 0 });
    check(outcomes.ok > 0 && outcomes.wrong > 0 && outcomes.violation > 0, `last three closed months show all three audit outcomes (ok ${outcomes.ok}, wrong vehicle ${outcomes.wrong}, violation ${outcomes.violation})`);
    // Нарушения — только в месяцах, которым история их отводит (роли — src/lib/demo/summary-story.ts,
    // заказ владельца 12.11: посетитель листает ленту и видит РАЗНЫЕ итоги). До 12.11 правило было
    // «раньше трёх последних месяцев — чисто»; после него нарушения есть ещё у «только перерасход»
    // и у серии второго водителя, а чистыми обязаны оставаться остальные.
    const { demoStoryRoles } = await import("../src/lib/demo/summary-story");
    const storyRoles = demoStoryRoles(snapshots.map((s) => s.month));
    const MAY_VIOLATE = new Set(["streak3", "streak2", "streak1", "overspend", "otherStreak2", "otherStreak1"]);
    const stray = snapshots
      .filter((s) => s.state.state === "snapshot" && s.state.summary.counts.violations > 0 && !MAY_VIOLATE.has(storyRoles.get(s.month) ?? ""))
      .map((s) => `${s.month} (${storyRoles.get(s.month) ?? "вне истории"})`);
    check(stray.length === 0, `violations only in the months the story gives them to${stray.length ? ` — ${stray.join(", ")}` : ""}`);
  }
  {
    // Топливо одно на фирму (230): счёт, выписки и заправки — только в голове.
    // Все счета, по порядку: раньше брались любые десять без сортировки, и расхождение попадало
    // в выборку через раз. Сходиться обязан каждый счёт, кроме одного — история демо (12.11)
    // кладёт в месяц роли «otherStreak1» ПРИНЯТОЕ расхождение счёта: посетитель видит, как
    // выглядит половина, которую аудитор принял с разницей.
    const { data: inv } = await admin.from("fuel_invoices")
      .select("organization_id, statement_id, period_from, period_to, net_total, gross_total")
      .eq("organization_id", companyId).order("period_from", { ascending: false }).limit(100);
    check((inv ?? []).length > 0, `Hoyer invoice for the last closed half seeded (${(inv ?? []).length})`);
    const { storyRoleBack } = await import("../src/lib/demo/summary-story");
    const berlinMonth = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date()).slice(0, 7);
    const [by, bm] = berlinMonth.split("-").map(Number);
    const accepted = new Date(Date.UTC(by, bm - 1 - storyRoleBack("otherStreak1"), 1)).toISOString().slice(0, 7);
    const differing: string[] = [];
    for (const i of inv ?? []) {
      const { data: rows } = await admin.from("fuel_transactions").select("doc_net_amount, doc_gross_amount")
        .eq("organization_id", i.organization_id).eq("doc_statement_id", i.statement_id).limit(1000);
      const net = Math.round((rows ?? []).reduce((s, r) => s + Number(r.doc_net_amount) * 100, 0)) / 100;
      const gross = Math.round((rows ?? []).reduce((s, r) => s + Number(r.doc_gross_amount) * 100, 0)) / 100;
      const same = net === Number(i.net_total) && gross === Number(i.gross_total);
      if (!same && String(i.period_from).slice(0, 7) === accepted) {
        differing.push(`${i.period_from}–${i.period_to}`);
        console.log(`  note invoice ${i.period_from}–${i.period_to}: accepted difference planted by the story (net ${net} vs ${i.net_total})`);
        continue;
      }
      check(same, `invoice ${i.period_from}–${i.period_to} reconciles to 0.00 (net ${net} vs ${i.net_total}, gross ${gross} vs ${i.gross_total})`);
    }
    check(differing.length <= 1, `at most one invoice differs, and only in the story's month ${accepted} (${differing.join(", ") || "none"})`);
  }

  // ── Наполнение ──
  const TABLES = [
    "employees", "vehicles", "tours", "vehicle_documents", "employee_documents", "vehicle_odometer_entries",
    "vehicle_inspections", "vehicle_tasks", "complaints", "vehicle_damage_inspections",
    "vehicle_handovers", "fuel_cards",
    "insurance_policies", "leaves", "sick_leaves", "tour_plan_entries", "courier_day_entries", "staff_briefings",
    "staff_briefing_participants", "accidents", "fines", "ma_documents", "company_chat_messages", "org_responsibilities",
    // Топливо по Hoyer (seed-fuel.ts) и отметки «Использования машин» (217).
    "fuel_stations", "fuel_prices", "fuel_statements", "fuel_transactions", "fuel_invoices", "fuel_invoice_parts",
    "fuel_audit_month_events", "vehicle_day_marks",
    // «Инвентарь» (223, 240): реестр фирмы — всё на голове; принтер фирмы для ленты (235).
    "inventory_places", "inventory_items", "inventory_label_profiles",
    // «Рабочее время» (232): прошлый месяц водителей, ставки, журнал.
    "worktime_days", "worktime_events", "employee_pay_terms",
    // Warenschaden (267): «ожидается» и «в поиске».
    "warenschaden_claims",
  ];
  const counts: Record<string, number> = {};
  for (const t of TABLES) counts[t] = await count(t, companyId);
  // Мастерская (246): склад и оборудование лежат на фирме (company_id), organization_id там нет.
  // Ремонты демо вставлены напрямую служебным ключом (функции repair_* ему недоступны) —
  // см. шапку src/lib/workshop/demo-repair-rows.ts; считаем по company_id: машины депо тоже.
  for (const t of ["repairs", "repair_parts", "workshop_items", "workshop_movements", "workshop_equipment"]) {
    const { count: n, error } = await admin.from(t).select("*", { count: "exact", head: true }).eq("company_id", companyId);
    if (error) throw new Error(`${t}: ${error.message}`);
    counts[t] = n ?? 0;
  }
  for (const t of ["employees", "vehicles", "tours", "vehicle_inspections", "staff_briefings", "org_responsibilities", "fuel_cards", "vehicle_day_marks"]) {
    counts[`${t} (Potsdam)`] = await count(t, depotId);
  }
  // Инвентарь один на фирму (240): вещи Potsdam лежат на голове, в комнатах места-локации
  // Potsdam; общее место «Garage» и комната «Cottbus» — там же.
  const placesOf = async (filter: { location?: string; shared?: boolean }) => {
    let q = admin.from("inventory_places").select("id").eq("organization_id", companyId);
    q = filter.shared ? q.eq("kind", "shared") : q.eq("location_org_id", filter.location as string);
    const { data } = await q.limit(100);
    return (data ?? []).map((p) => p.id as string);
  };
  const itemsIn = async (placeIds: string[]) => {
    if (!placeIds.length) return 0;
    const { count: n } = await admin.from("inventory_items").select("id", { count: "exact", head: true })
      .eq("organization_id", companyId).in("place_id", placeIds);
    return n ?? 0;
  };
  const potsdamPlaces = await placesOf({ location: depotId });
  const hiddenPlaces = await placesOf({ location: hiddenDepotId });
  const sharedPlaceIds = await placesOf({ shared: true });
  counts["inventory_items (Potsdam rooms, at head)"] = await itemsIn(potsdamPlaces);
  counts[`inventory_items (${DEMO_HIDDEN_DEPOT_NAME}, at head)`] = await itemsIn(hiddenPlaces);
  counts["inventory_items (shared places)"] = await itemsIn(sharedPlaceIds);
  {
    const depotInventory: string[] = [];
    for (const orgId of [depotId, hiddenDepotId]) {
      for (const t of ["inventory_places", "inventory_items", "inventory_events"]) {
        if ((await count(t, orgId)) > 0) depotInventory.push(`${t}@${orgId.slice(0, 8)}`);
      }
    }
    check(depotInventory.length === 0, `inventory only at the head${depotInventory.length ? ` — depot has: ${depotInventory.join(", ")}` : ""}`);
  }
  // Заправки машин Potsdam лежат в голове (230), но ссылаются на машины депо: без них
  // аналитика и аудит депо были бы пусты.
  {
    const { data: depotVehicles } = await admin.from("vehicles").select("id").eq("organization_id", depotId).limit(200);
    const ids = (depotVehicles ?? []).map((v) => v.id as string);
    const { count: n } = ids.length
      ? await admin.from("fuel_transactions").select("id", { count: "exact", head: true })
          .eq("organization_id", companyId).in("vehicle_id", ids)
      : { count: 0 };
    counts["fuel_transactions (Potsdam vehicles, at head)"] = n ?? 0;
  }
  const empty = Object.entries(counts).filter(([, n]) => n === 0).map(([t]) => t);
  check(empty.length === 0, `key tables filled${empty.length ? ` — empty: ${empty.join(", ")}` : ""}`);
  // Данные топлива в депо — ошибка засева: база их отклоняет (`fuel_data_head_only`), а
  // экран их бы не показал.
  {
    const depotFuel: string[] = [];
    for (const t of ["fuel_stations", "fuel_prices", "fuel_statements", "fuel_transactions", "fuel_invoices", "fuel_invoice_parts", "fuel_audit_findings", "fuel_audit_settings"]) {
      if ((await count(t, depotId)) > 0) depotFuel.push(t);
    }
    check(depotFuel.length === 0, `fuel data only at the head${depotFuel.length ? ` — depot has: ${depotFuel.join(", ")}` : ""}`);
  }
  console.log("  counts:", Object.entries(counts).map(([t, n]) => `${t}=${n}`).join(", "));
  check((await storageFiles(companyId)) > 0, "signature files uploaded for the new company");

  // ── Лента напоминаний глазами посетителя: тот же движок, что у приложения ──
  const password = randomBytes(18).toString("base64url");
  const { data: users } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const visitor = users.users.find((u) => u.email === DEMO_VISITOR_EMAIL);
  if (!visitor) throw new Error("visitor account missing");
  await admin.auth.admin.updateUserById(visitor.id, { password });
  const jar = ((globalThis as { __qaCookies?: Map<string, string> }).__qaCookies ??= new Map());
  jar.clear();
  const userClient = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { error: signErr } = await userClient.auth.signInWithPassword({
    email: DEMO_VISITOR_EMAIL,
    password,
    // Локальный Supabase — тестовый секрет Turnstile (всегда проходит).
    options: { captchaToken: "XXXX.DUMMY.TOKEN.XXXX" },
  });
  if (signErr) throw new Error(`visitor sign-in: ${signErr.message}`);

  const sessionAlive = async (where: string) => {
    const { createClient: serverClient } = await import("../src/lib/supabase/server");
    const { data } = await (await serverClient()).auth.getUser();
    check(data.user?.id === visitor.id, `visitor session alive (${where})`);
  };
  await sessionAlive("before reminders");

  // ── Инвентарь глазами посетителя (240): свои локации и общее место видны, «Cottbus» — нет ──
  {
    const seen = async (placeIds: string[]) => {
      if (!placeIds.length) return 0;
      const { data, error } = await userClient.from("inventory_items").select("id").in("place_id", placeIds).limit(100);
      if (error) throw new Error(`visitor inventory read: ${error.message}`);
      return (data ?? []).length;
    };
    check((await seen(potsdamPlaces)) > 0, "visitor sees Potsdam inventory");
    check((await seen(sharedPlaceIds)) > 0, "visitor sees shared places (Garage)");
    check((await seen(hiddenPlaces)) === 0, `visitor does not see ${DEMO_HIDDEN_DEPOT_NAME} inventory (not a member)`);
    const { data: hiddenPlaceRows } = await userClient.from("inventory_places").select("id").in("id", hiddenPlaces).limit(10);
    check((hiddenPlaceRows ?? []).length === 0, `visitor does not see ${DEMO_HIDDEN_DEPOT_NAME} places`);
  }
  const { getReminders } = await import("../src/lib/reminders/query");
  for (const [label, orgId] of [
    ["KEPwise Demo", companyId],
    ["Potsdam", depotId],
  ] as const) {
    jar.set("kepwise-active-org", orgId);
    const feed = await getReminders(orgId, "Europe/Berlin", companyId);
    const red = feed.filter((r) => r.severity === "red");
    const yellow = feed.filter((r) => r.severity === "yellow");
    console.log(`  reminders ${label}: ${red.length} red, ${yellow.length} yellow`);
    for (const r of feed) {
      console.log(`     ${r.severity.padEnd(6)} ${r.category.padEnd(12)} ${r.key}  ${r.title || r.titleKey || ""} ${r.detailKey ?? r.detail ?? ""} ${r.detailDate ?? ""}`);
    }
    // До 10.11 правило было «ни одной красной»: владелец снял его — демо показывает год работы
    // со всеми статусами, в том числе просроченными. Но меньшинством: лента в полсотни красных
    // строк читается как «программа ругается». Потолки — с запасом к тому, что кладут части.
    check(red.length <= RED_LIMIT, `${label}: red reminders stay a minority (found ${red.length}, limit ${RED_LIMIT})`);
    check(yellow.length <= YELLOW_LIMIT, `${label}: yellow reminders stay readable (found ${yellow.length}, limit ${YELLOW_LIMIT})`);
  }
  if (result.seed?.yellowPlanned.length) console.log("  yellow planned by the seed:", result.seed.yellowPlanned);
  await sessionAlive("after reminders");

  // ── Marktzugang: трекеры и проверки глазами посетителя (обзор /marktzugang) ──
  {
    jar.set("kepwise-active-org", companyId);
    const { getMaState } = await import("../src/lib/marktzugang/query");
    const { todayIn } = await import("../src/lib/i18n/datetime");
    const state = await getMaState(companyId, todayIn("Europe/Berlin"), true);
    check(state.rights.canRead && state.rights.canEdit, "visitor can read and edit Marktzugang");
    // Заказ владельца 10.11: демо показывает все статусы, но в живой пропорции — в основном зелёное,
    // а жёлтого/красного/«не загружено» по несколько штук (правило «ничего красного» от 29.09 снято).
    const sum = { green: 0, yellow: 0, red: 0, missing: 0, undetermined: 0, problem: 0 };
    for (const tr of state.trackers) {
      const c = tr.counts;
      console.log(`  Marktzugang ${tr.list.code}: green ${c.green}, yellow ${c.yellow}, red ${c.red}, gray ${c.gray}, missing ${c.missing}, undetermined ${c.undetermined}`);
      sum.green += c.green;
      sum.yellow += c.yellow;
      sum.red += c.red + c.problem;
      sum.missing += c.missing;
      sum.undetermined += c.undetermined;
    }
    const bad = sum.yellow + sum.red + sum.missing + sum.undetermined;
    check(sum.green >= 4 * bad, `Marktzugang: most items green (green ${sum.green}, yellow/red/missing/undetermined ${bad})`);
    check(sum.yellow >= 1 && sum.yellow <= 4, `Marktzugang: a few yellow, not a wall (found ${sum.yellow})`);
    check(sum.red >= 1 && sum.red <= 3, `Marktzugang: one or two red (found ${sum.red})`);
    check(sum.missing <= 2 && sum.undetermined <= 2, `Marktzugang: few missing/undetermined (missing ${sum.missing}, undetermined ${sum.undetermined})`);
    const withFile = state.documents.filter((d) => !d.hiddenRestricted);
    check(
      withFile.filter((d) => d.status === "ok" && !d.file_path).length <= 1,
      "Marktzugang: nearly every confirmed document has a file",
    );
    const findings = state.findings.filter((f) => f.scope === "live" && !f.dismissal && f.severity !== "info");
    for (const f of findings) console.log(`     finding ${f.rule} ${f.severity}`);
    check(findings.length <= 3, `Marktzugang: at most a few open warnings/critical findings (found ${findings.length})`);
  }

  // Пароль, который знал скрипт, больше не действует (смена пароля закрывает и сессию скрипта —
  // поэтому только в конце).
  await admin.auth.admin.updateUserById(visitor.id, { password: randomBytes(24).toString("base64url") });

  console.log(failures.length ? `\nqa:demo FAILED (${failures.length})` : "\nqa:demo passed");
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
