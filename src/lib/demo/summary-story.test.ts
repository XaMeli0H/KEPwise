import { describe, expect, it } from "vitest";
import { summaryStoryProblems } from "./summary-story";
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
