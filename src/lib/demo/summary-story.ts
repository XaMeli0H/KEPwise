// src/lib/demo/summary-story.ts — история итога месяца в демо (OPEN 36, раунды 2–3): чем должны
// быть последние три закрытых месяца, чтобы посетитель увидел главные блоки итога. Чистая
// проверка по снимкам — её зовёт `npm run qa:demo:dates` после каждого сброса «в другой день».
import type { MonthSummarySnapshot } from "@/lib/fuel-audit/month-summary";

/**
 * Что не так с историей; пусто — история держится. `lastThree` — снимки трёх последних
 * закрытых месяцев по порядку (null — месяц закрыт без итога).
 */
export function summaryStoryProblems(lastThree: readonly (MonthSummarySnapshot | null)[]): string[] {
  const problems: string[] = [];
  if (lastThree.length !== 3) return [`closed months with summary: ${lastThree.length} of 3`];
  const missing = lastThree.filter((s) => !s).length;
  if (missing) problems.push(`months without summary: ${missing}`);
  const streaks = lastThree.map((s) => Math.max(0, ...(s?.people ?? []).map((p) => p.streak)));
  if (streaks.join(",") !== "1,2,3") problems.push(`streaks ${streaks.join(",")} instead of 1,2,3`);
  const latest = lastThree[2];
  if ((latest?.people.length ?? 0) < 2) problems.push(`people in the latest month: ${latest?.people.length ?? 0}`);
  if (!((latest?.money.violationNet ?? 0) > 0)) problems.push("no money spent on violations in the latest month");
  if (!((latest?.money.overNorm.estimateEur ?? 0) > 0)) problems.push("no overspend estimate in the latest month");
  const sum = (k: "ok" | "wrongVehicle" | "violation") => lastThree.reduce((a, s) => a + (s?.outcome[k] ?? 0), 0);
  if (!(sum("ok") > 0 && sum("wrongVehicle") > 0 && sum("violation") > 0)) {
    problems.push(`outcomes ok ${sum("ok")} / wrong vehicle ${sum("wrongVehicle")} / violation ${sum("violation")}`);
  }
  return problems;
}
