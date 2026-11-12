/**
 * npm run qa:demo:dates — ночной сброс демо «в другие дни» против ЛОКАЛЬНОГО стека.
 *
 * Зачем: `qa:demo` гоняет сброс на СЕГОДНЯ, а в облаке он идёт каждую ночь — и каждую ночь
 * с другим календарём. Засев демо почти весь считается от «сегодня»: «последний закрытый
 * месяц», половины счёта Hoyer, «заправка только в будни», «акт в воскресенье», больничный
 * «пять дней назад». Правило, верное десятого числа в среду, первого числа в субботу может
 * не найти ни одного дня для заправки — и сброс упадёт, а посетитель увидит вчерашнюю фирму
 * или пустую. Сегодняшний зелёный прогон об этом ничего не говорит.
 *
 * Что делает: зовёт тот же `runDemoReset`, что у крона, с подставленным «сейчас» — каждая
 * из последних QA_DEMO_DAYS ночей (по умолчанию 45) плюс смена года, конец февраля и первые
 * числа — и требует только одного: сброс прошёл, все части «год работы» отработали.
 * Содержимое не оценивает — это делает `qa:demo`; последним идёт сброс на настоящее
 * сегодня, чтобы локальная демо-фирма осталась живой.
 *
 * Почему ПРОШЛЫЕ ночи, а не будущие: база сверяет даты со своими настоящими часами
 * («передача не из будущего», «инструктаж не из будущего», `occurred_on_future`). Сброс «на
 * завтра» падает на этих сторожах в 52 случаях из 53 — это свойство проверки, а не сида:
 * настоящей ночью «сейчас» сида и часы базы совпадают. Прошлая ночь даёт тот же календарь
 * (день недели × число месяца, границы месяцев и года), а в будущее не заглядывает.
 *
 * Usage: npm run qa:demo:dates                 — 45 прошлых ночей + особые даты;
 *        QA_DEMO_DAYS=10 npm run qa:demo:dates — короче;
 *        QA_DEMO_DATES=2026-01-01,2026-03-01 npm run qa:demo:dates — только названные дни
 *        (в прошлом; будущий день упадёт на сторожах базы, см. выше).
 *
 * .env.local читается принудительно (как seed-скрипты). Против облака не запускать.
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

for (const line of existsSync(".env.local") ? readFileSync(".env.local", "utf8").split("\n") : []) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
}

// Модули приложения тянут «server-only» и next/headers — подменяем только эти два пакета.
const STUBS: Record<string, string> = {
  "server-only": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/server-only.cjs")).href,
  "next/headers": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/next-headers.cjs")).href,
};
type ResolveResult = { url: string; shortCircuit?: boolean; format?: string };
type ResolveHook = (specifier: string, context: unknown, next: (s: string, c: unknown) => ResolveResult) => ResolveResult;
(nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void }).registerHooks({
  resolve(specifier, context, next) {
    const stub = STUBS[specifier];
    return stub ? { url: stub, shortCircuit: true, format: "commonjs" } : next(specifier, context);
  },
});

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url) || !serviceKey) {
  console.error(`qa:demo:dates runs only against the local stack (.env.local), not "${url}"`);
  process.exit(1);
}
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return isoDay(new Date(Date.UTC(y, m - 1, d + n)));
};

/** Ночи для проверки: подряд QA_DEMO_DAYS последних и дни, где календарь ломается чаще всего. */
function nights(today: string): string[] {
  const named = process.env.QA_DEMO_DATES?.split(",").map((s) => s.trim()).filter(Boolean);
  if (named?.length) return named;
  const days = Number(process.env.QA_DEMO_DAYS ?? 45);
  const out = Array.from({ length: days }, (_, i) => addDays(today, -(i + 1)));
  const year = Number(today.slice(0, 4));
  // Смена года (праздники, «прошлый месяц» в другом году), конец февраля, первое число после
  // короткого месяца, праздник в будни и в выходной, первые числа — из последних двенадцати месяцев.
  for (const md of ["12-31", "01-01", "01-02", "02-28", "03-01", "03-31", "05-01", "07-01", "08-31", "09-01"]) {
    const d = `${year}-${md}` < today ? `${year}-${md}` : `${year - 1}-${md}`;
    if (!out.includes(d)) out.push(d);
  }
  return out.sort();
}

/** Снимки всех закрытых месяцев демо-фирмы — и что не так с историей итога по ролям. */
async function storyProblems(orgId: string): Promise<string[]> {
  const { snapshotState } = await import("../src/lib/fuel-audit/month-summary");
  const { demoStoryProblems } = await import("../src/lib/demo/summary-story");
  type StoryMonth = Parameters<typeof demoStoryProblems>[0][number];
  const { data, error } = await admin.from("fuel_audit_month_events")
    .select("id, month, kind, actor_id, created_at, reason, details")
    .eq("organization_id", orgId).in("kind", ["closed", "reopened"]).order("created_at").order("id").limit(500);
  if (error) return [`journal read: ${error.message}`];
  type Events = Parameters<typeof snapshotState>[0];
  const byMonth = new Map<string, Events[number][]>();
  for (const e of (data ?? []) as unknown as (Events[number] & { month: string })[]) {
    const m = e.month.slice(0, 7);
    byMonth.set(m, [...(byMonth.get(m) ?? []), e]);
  }
  // Все закрытые месяцы с последним снимком: роли истории (заказ 12.11) — от последнего закрытого.
  const months = [...byMonth.keys()].sort().flatMap((month): StoryMonth[] => {
    const st = snapshotState(byMonth.get(month) ?? []);
    if (st.state === "snapshot") {
      const details = st.event.details as Record<string, unknown> | null;
      return [{ month, summary: st.summary, collected: details?.collected === true, note: st.event.reason ?? "" }];
    }
    return st.state === "closed_no_summary" ? [{ month, summary: null, collected: false, note: "" }] : [];
  });
  return demoStoryProblems(months);
}

async function main() {
  const { runDemoReset } = await import("../src/lib/demo/reset");
  const { YEAR_PARTS } = await import("../src/lib/demo/year");
  const { fsDemoAssets } = await import("./showcase/assets");
  const parts = Object.keys(YEAR_PARTS);
  const today = isoDay(new Date());
  const list = nights(today);
  const failed: string[] = [];
  console.log(`Demo reset on ${list.length} past nights (local): ${list[0]} … ${list[list.length - 1]}`);

  for (const day of list) {
    // 03:10 по UTC+1/+2 — час ночного сброса; точный час на календарь не влияет.
    const now = new Date(`${day}T02:10:00Z`);
    const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Europe/Berlin" }).format(now);
    let line: string;
    let story: string[] = [];
    try {
      const r = await runDemoReset(admin, { force: true, now, asset: fsDemoAssets });
      const missing = parts.filter((p) => !Object.values(r.year?.[p]?.rows ?? {}).some((n) => n > 0));
      if (!r.ok) {
        line = `FAIL ${day} ${weekday}: ${r.error}`;
        failed.push(line);
      } else if (missing.length) {
        line = `FAIL ${day} ${weekday}: части без строк — ${missing.join(", ")}`;
        failed.push(line);
      } else if (r.orgId && (story = await storyProblems(r.orgId)).length) {
        // История итога месяца (OPEN 36): повтор 1-2-3, два человека, деньги и перерасход —
        // в последних трёх закрытых месяцах в ЛЮБОЙ день сброса, а не только сегодня.
        line = `FAIL ${day} ${weekday}: история итога месяца — ${story.join("; ")}`;
        failed.push(line);
      } else {
        line = `ok   ${day} ${weekday} · ${(r.durationMs / 1000).toFixed(0)} s${r.warnings?.length ? ` · warnings: ${r.warnings.join(" | ")}` : ""}`;
      }
    } catch (e) {
      line = `FAIL ${day} ${weekday}: ${e instanceof Error ? e.message : String(e)}`;
      failed.push(line);
    }
    console.log(`  ${line}`);
  }

  // Локальная демо-фирма остаётся «на сегодня», а не на последнюю проверенную дату.
  const back = await runDemoReset(admin, { force: true, asset: fsDemoAssets });
  console.log(`  back to today: ok=${back.ok}${back.ok ? "" : ` — ${back.error}`}`);

  if (failed.length) {
    console.error(`\nqa:demo:dates FAILED on ${failed.length} of ${list.length} nights:`);
    for (const f of failed) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log(`\nqa:demo:dates passed: ${list.length} nights`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
