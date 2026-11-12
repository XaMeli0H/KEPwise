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

// ── История всех закрытых месяцев демо (заказ владельца 12.11) ────────────────────────────────
// Посетитель листает ленту месяцев и должен видеть РАЗНЫЕ итоги. Роли считаются от последнего
// закрытого месяца (он всегда на 2 месяца назад от «сегодня»), а не по календарю: демо едет
// вместе с датой. Одна и та же таблица ролей нужна засеву (кому какая заметка, где «собран
// позже», где принятый счёт) и сторожу ниже.

/** Роль месяца в истории: от нового к старому. */
export type StoryRole =
  | "streak3"      // нарушения, тот же водитель третий месяц подряд (последний закрытый, самый богатый)
  | "streak2"      // нарушения, второй месяц подряд
  | "streak1"      // нарушения, первый месяц серии
  | "clean"        // чистый месяц с заметкой аудитора
  | "accepted"     // находка принята без нарушения
  | "overspend"    // только перерасход
  | "collected"    // итог «собран позже»: два события закрытия
  | "otherStreak2" // другой водитель, второй месяц подряд
  | "otherStreak1"; // другой водитель, первый месяц; плюс принятое расхождение счёта и заметка

export const STORY_ROLES: readonly StoryRole[] = [
  "streak3", "streak2", "streak1", "clean", "accepted", "overspend", "collected", "otherStreak2", "otherStreak1",
];

/** Роли месяцев: `closed` — закрытые месяцы по возрастанию; месяцы старше истории ролей не получают. */
export function demoStoryRoles(closed: readonly string[]): Map<string, StoryRole> {
  const sorted = [...closed].sort();
  const out = new Map<string, StoryRole>();
  STORY_ROLES.forEach((role, k) => {
    const month = sorted[sorted.length - 1 - k];
    if (month) out.set(month, role);
  });
  return out;
}

/** На сколько месяцев назад от «сегодня» лежит месяц роли: последний закрытый — 2. */
export function storyRoleBack(role: StoryRole): number {
  return 2 + STORY_ROLES.indexOf(role);
}

/** Закрытый месяц так, как его видит сторож: последний снимок журнала. */
export type StoryMonth = { month: string; summary: MonthSummarySnapshot | null; collected: boolean; note: string };

const personKeys = (s: MonthSummarySnapshot | null, streak: number) =>
  (s?.people ?? []).filter((p) => p.kind === "person" && p.streak === streak).map((p) => p.key);

/**
 * Что не так с историей ВСЕХ ролей; пусто — держится. `months` — закрытые месяцы демо по
 * возрастанию. Сторож для `qa:demo:dates`: ночной сброс, который перестал выдавать роль,
 * здесь называется строкой, а не молчит.
 */
export function demoStoryProblems(months: readonly StoryMonth[]): string[] {
  const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
  const roles = demoStoryRoles(sorted.map((m) => m.month));
  const byRole = new Map<StoryRole, StoryMonth>();
  for (const m of sorted) {
    const r = roles.get(m.month);
    if (r) byRole.set(r, m);
  }
  const problems: string[] = [];
  if (byRole.size < STORY_ROLES.length) problems.push(`closed months: ${sorted.length}, the story needs ${STORY_ROLES.length}`);
  const lastThree = (["streak1", "streak2", "streak3"] as const).map((r) => byRole.get(r)?.summary ?? null);
  if (byRole.has("streak1") && byRole.has("streak3")) problems.push(...summaryStoryProblems(lastThree));

  const need = (role: StoryRole, ok: (m: StoryMonth, s: MonthSummarySnapshot) => string | null) => {
    const m = byRole.get(role);
    if (!m) return;
    if (!m.summary) { problems.push(`${role} (${m.month}): no summary`); return; }
    const why = ok(m, m.summary);
    if (why) problems.push(`${role} (${m.month}): ${why}`);
  };
  need("clean", (m, s) => (s.counts.violations > 0 || s.outcome.ok + s.outcome.wrongVehicle + s.outcome.violation > 0 ? "not a clean month"
    : !m.note ? "no auditor's note" : null));
  need("accepted", (_m, s) => (s.counts.violations > 0 ? "has violations" : s.outcome.ok < 1 ? "no accepted finding" : null));
  need("overspend", (_m, s) => (!((s.money.overNorm.estimateEur ?? 0) > 0) ? "no overspend estimate"
    : s.counts.violations < 1 || s.counts.violations !== s.money.overNorm.vehicles ? "violations other than overspend" : null));
  need("collected", (m) => (m.collected ? null : "not collected later"));
  const main = personKeys(byRole.get("streak3")?.summary ?? null, 3);
  need("otherStreak1", (m, s) => {
    if (!personKeys(s, 1).length) return "no person with a streak of 1";
    if (!m.note) return "no auditor's note";
    return s.data.halves.some((h) => h.state === "accepted") ? null : "no accepted invoice difference";
  });
  need("otherStreak2", (_m, s) => {
    const first = personKeys(byRole.get("otherStreak1")?.summary ?? null, 1);
    const same = personKeys(s, 2).filter((k) => first.includes(k) && !main.includes(k));
    return same.length ? null : "no second-month streak for a driver other than the main repeater";
  });
  return problems;
}
