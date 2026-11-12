import { describe, expect, it } from "vitest";
import { demoStoryProblems, demoStoryRoles, STORY_ROLES, storyRoleBack, summaryStoryProblems, type StoryMonth } from "./summary-story";
import type { MonthSummarySnapshot } from "@/lib/fuel-audit/month-summary";

function snap(o: {
  streaks: number[]; violationNet?: number; estimate?: number | null;
  outcome?: { ok: number; wrongVehicle: number; violation: number };
}): MonthSummarySnapshot {
  return {
    people: o.streaks.map((streak) => ({ streak })),
    money: { violationNet: o.violationNet ?? 0, overNorm: { estimateEur: o.estimate ?? null } },
    outcome: { byRule: [], ...(o.outcome ?? { ok: 0, wrongVehicle: 0, violation: o.streaks.length }) },
  } as unknown as MonthSummarySnapshot;
}

describe("summaryStoryProblems", () => {
  const good = [
    snap({ streaks: [1], violationNet: 60 }),
    snap({ streaks: [2], violationNet: 60, outcome: { ok: 0, wrongVehicle: 1, violation: 1 } }),
    snap({ streaks: [3, 1], violationNet: 60, estimate: 40, outcome: { ok: 2, wrongVehicle: 0, violation: 2 } }),
  ];

  it("история держится — проблем нет", () => {
    expect(summaryStoryProblems(good)).toEqual([]);
  });

  it("повтор порван (две ночные заправки в одном месяце) — названо", () => {
    const broken = [snap({ streaks: [] }), good[1], snap({ streaks: [1, 1], violationNet: 60, estimate: 40, outcome: { ok: 2, wrongVehicle: 0, violation: 2 } })];
    expect(summaryStoryProblems(broken)).toContain("streaks 0,2,1 instead of 1,2,3");
  });

  it("нет второго человека, денег, оценки и исхода «не та машина» — каждое отдельной строкой", () => {
    const thin = [good[0], snap({ streaks: [2], violationNet: 60 }), snap({ streaks: [3] })];
    expect(summaryStoryProblems(thin)).toEqual([
      "people in the latest month: 1",
      "no money spent on violations in the latest month",
      "no overspend estimate in the latest month",
      "outcomes ok 0 / wrong vehicle 0 / violation 3",
    ]);
  });

  it("месяц без итога и не три месяца", () => {
    expect(summaryStoryProblems([good[0], null, good[2]])[0]).toBe("months without summary: 1");
    expect(summaryStoryProblems([good[0]])).toEqual(["closed months with summary: 1 of 3"]);
  });
});

// ── Вся история: девять ролей ────────────────────────────────────────────────────────────────
const KEY_MAIN = "emp:main";
const KEY_OTHER = "emp:other";

function full(o: {
  people?: { key: string; streak: number }[]; violations?: number; vehicles?: number; estimate?: number | null;
  outcome?: { ok: number; wrongVehicle: number; violation: number }; halves?: string[]; violationNet?: number;
}): MonthSummarySnapshot {
  const people = (o.people ?? []).map((p) => ({ kind: "person", ...p }));
  return {
    people,
    counts: { violations: o.violations ?? people.length, peopleWithViolations: people.length },
    money: { violationNet: o.violationNet ?? 0, overNorm: { estimateEur: o.estimate ?? null, vehicles: o.vehicles ?? 0 } },
    outcome: { byRule: [], ...(o.outcome ?? { ok: 0, wrongVehicle: 0, violation: people.length }) },
    data: { halves: (o.halves ?? ["matches", "matches"]).map((state, i) => ({ half: i + 1, state })) },
  } as unknown as MonthSummarySnapshot;
}

/** Девять месяцев по возрастанию: otherStreak1 … streak3. */
function goodStory(): StoryMonth[] {
  const mk = (month: string, summary: MonthSummarySnapshot, note = "x", collected = false): StoryMonth => ({ month, summary, collected, note });
  return [
    mk("2026-01", full({ people: [{ key: KEY_OTHER, streak: 1 }], halves: ["accepted", "matches"] })),
    mk("2026-02", full({ people: [{ key: KEY_OTHER, streak: 2 }] })),
    mk("2026-03", full({}), "", true),
    mk("2026-04", full({ violations: 1, vehicles: 1, estimate: 40, outcome: { ok: 0, wrongVehicle: 0, violation: 1 } }), ""),
    mk("2026-05", full({ outcome: { ok: 1, wrongVehicle: 0, violation: 0 } }), ""),
    mk("2026-06", full({}), "Keine Auffälligkeiten."),
    mk("2026-07", full({ people: [{ key: KEY_MAIN, streak: 1 }], violationNet: 60 })),
    mk("2026-08", full({ people: [{ key: KEY_MAIN, streak: 2 }], violationNet: 60, outcome: { ok: 0, wrongVehicle: 1, violation: 1 } })),
    mk("2026-09", full({ people: [{ key: KEY_MAIN, streak: 3 }, { key: "emp:third", streak: 1 }], violationNet: 60, estimate: 40, outcome: { ok: 2, wrongVehicle: 0, violation: 2 } })),
  ];
}

describe("роли месяцев демо", () => {
  it("считаются от последнего закрытого месяца, девять штук, от нового к старому", () => {
    const closed = ["2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
    const roles = demoStoryRoles(closed);
    expect(roles.get("2026-09")).toBe("streak3");
    expect(roles.get("2026-06")).toBe("clean");
    expect(roles.get("2026-01")).toBe("otherStreak1");
    expect(roles.has("2025-12")).toBe(false);
    expect(roles.size).toBe(9);
  });
  it("месяц роли назад от «сегодня»: последний закрытый — 2, самая старая роль — 10", () => {
    expect(STORY_ROLES.map(storyRoleBack)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe("demoStoryProblems", () => {
  it("история держится — проблем нет", () => {
    expect(demoStoryProblems(goodStory())).toEqual([]);
  });
  it("порядок на входе не важен", () => {
    expect(demoStoryProblems([...goodStory()].reverse())).toEqual([]);
  });
  it("мало закрытых месяцев — названо", () => {
    expect(demoStoryProblems(goodStory().slice(3))[0]).toBe("closed months: 6, the story needs 9");
  });
  const broken = (index: number, patch: Partial<StoryMonth>) => {
    const g = goodStory();
    g[index] = { ...g[index], ...patch };
    return demoStoryProblems(g);
  };
  it("чистый месяц без заметки или с находками", () => {
    expect(broken(5, { note: "" })).toEqual(["clean (2026-06): no auditor's note"]);
    expect(broken(5, { summary: full({ outcome: { ok: 1, wrongVehicle: 0, violation: 0 } }) })).toEqual(["clean (2026-06): not a clean month"]);
  });
  it("«принято без нарушения»: нарушение или ни одной принятой", () => {
    expect(broken(4, { summary: full({}) })).toEqual(["accepted (2026-05): no accepted finding"]);
  });
  it("только перерасход: нет оценки или есть другое нарушение", () => {
    expect(broken(3, { summary: full({ violations: 1, vehicles: 1, outcome: { ok: 0, wrongVehicle: 0, violation: 1 } }) })).toEqual(["overspend (2026-04): no overspend estimate"]);
    expect(broken(3, { summary: full({ violations: 2, vehicles: 1, estimate: 40 }) })).toEqual(["overspend (2026-04): violations other than overspend"]);
  });
  it("«собран позже» потерян", () => {
    expect(broken(2, { collected: false })).toEqual(["collected (2026-03): not collected later"]);
  });
  it("серия другого водителя: порвана, у повторщика, без принятого счёта", () => {
    expect(broken(1, { summary: full({ people: [{ key: KEY_OTHER, streak: 1 }] }) })[0])
      .toBe("otherStreak2 (2026-02): no second-month streak for a driver other than the main repeater");
    expect(broken(0, { summary: full({ people: [{ key: KEY_OTHER, streak: 1 }] }) })).toContain("otherStreak1 (2026-01): no accepted invoice difference");
    expect(broken(0, { note: "" })).toEqual(["otherStreak1 (2026-01): no auditor's note"]);
  });
  it("повтор главного водителя 1-2-3 порван — сторож трёх месяцев тоже срабатывает", () => {
    expect(broken(7, { summary: full({ people: [{ key: KEY_MAIN, streak: 1 }], violationNet: 60 }) }).join()).toContain("streaks 1,1,3 instead of 1,2,3");
  });
  it("месяц без итога", () => {
    expect(broken(2, { summary: null })).toEqual(["collected (2026-03): no summary"]);
  });
});
