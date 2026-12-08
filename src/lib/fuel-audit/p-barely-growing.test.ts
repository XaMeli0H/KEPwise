// P «почти не вырос» (решение владельца №603, 08.12): «+1 км» за срок правила P с
// заправками — та же подставленная цифра, что и ноль (прод, KW BL 83: 93 569 → 93 570).
import { describe, expect, it } from "vitest";
import { DEFAULT_AUDIT_SETTINGS as S } from "./audit-settings";
import { buildIntervals } from "./consumption";
import { runRules, type RuleContext } from "./rules";
import { findingText } from "./findings-query";
import { ACT_ODOMETER_MIN_GROWTH_KM } from "@/lib/fleet/odometer-rules";

const veh = {
  id: "veh-1", status: "active" as const, fuelType: "diesel" as const, tankLiters: 80, adblueTankLiters: 20, batteryKwh: null,
  avgFuelConsumption: 10, avgKwhConsumption: null, avgAdblueConsumption: 1.5,
};
const ctx = (intervals: RuleContext["intervals"]): RuleContext => ({
  period: { from: "2026-09-16", to: "2026-09-30", half: "2026-09-H2", fromAt: "2026-09-16T00:00:00+02:00", toAt: "2026-10-01T00:00:00+02:00" },
  transactions: [], vehicles: [veh], statusEvents: {}, handovers: [], holidays: new Map(), intervals, tz: "Europe/Berlin",
});
const P = (km: number, liters: number) => runRules(ctx({
  "veh-1": buildIntervals(
    [
      { recordedAt: "2026-09-16T08:00:00+02:00", odometer: 93_569, source: "monthly_round" },
      { recordedAt: "2026-09-26T08:00:00+02:00", odometer: 93_569 + km, source: "monthly_round" },
    ],
    liters > 0 ? [{ occurredAt: "2026-09-20T10:00:00+02:00", liters, product: "diesel" }] : [],
  ),
}), S).filter((f) => f.rule === "P");

describe("P — пробег почти не вырос", () => {
  it("+1 км за 10 дней с заправкой 60 л — hard «почти не вырос»", () => {
    const out = P(1, 60);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("hard");
    expect(out[0].details).toMatchObject({ reason: "barely_growing", km: 1 });
  });

  it("на пороге 20 км и выше — не «почти не вырос»", () => {
    expect(P(ACT_ODOMETER_MIN_GROWTH_KM, 60).every((f) => f.details.reason !== "barely_growing")).toBe(true);
  });

  it("+5 км без заправок — молчит: машина могла честно стоять у водителя", () => {
    expect(P(5, 0)).toEqual([]);
  });

  it("ноль остаётся «не вырос», как прежде", () => {
    expect(P(0, 60)[0]?.details.reason).toBe("not_growing");
  });

  it("свой текст находки", () => {
    const fmt = { num: (v: number) => String(v), date: (s: string) => s, dateTime: (s: string) => s, label: (k: string) => k };
    expect(findingText({ rule: "P", severity: "hard", details: { reason: "barely_growing", from: "a", to: "b", km: 1, days: 10, intervals: 1 } }, fmt).key)
      .toBe("auditTextOdoBarelyGrowing");
  });
});
