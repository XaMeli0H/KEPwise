// Вёрстка «Итога месяца» на экране: строки вместо пустых цифр и срок возражения (спек 2026-11-11).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SUMMARY_VERSION, type MonthSummarySnapshot } from "@/lib/fuel-audit/month-summary";
import type { SummaryScreenModel } from "@/lib/fuel-audit/month-summary-screen";
import { t, tFormat } from "@/lib/i18n/messages";
import { MonthSummary } from "./month-summary";

function snap(o: { liveFills?: number; median?: number | null; noConsumption?: number; deadline?: string | null; groups?: boolean } = {}): MonthSummarySnapshot {
  return {
    v: SUMMARY_VERSION, month: "2026-10",
    money: {
      spentNet: 1000, liveFills: o.liveFills ?? 10, unpricedFills: 0, priceSource: "invoice",
      violationNet: 0, violationFills: 0, violationLiters: 0, violationUnpricedFills: 0,
      overNorm: { liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 },
    },
    counts: { violations: 0, peopleWithViolations: 0 },
    prevMonthHadSnapshot: true, people: [],
    outcome: { ok: 0, wrongVehicle: 0, violation: 0, byRule: [] },
    fleet: {
      product: "diesel", median: o.median === undefined ? 9.5 : o.median, estimated: false,
      groups: o.groups === false || o.median === null ? [] : [{ key: "g", make: "MB", model: "Sprinter", vehicleType: "van", size: 3, median: 9.5 }],
    },
    data: { objectionDeadline: o.deadline === undefined ? null : o.deadline, noConsumption: o.noConsumption ?? 0, kmReadings: 0, kmPlanGapVehicles: 0, manualBound: 0, halves: [] },
    decisions: [],
  } as MonthSummarySnapshot;
}

function html(summary: MonthSummarySnapshot, today = "2026-11-12"): string {
  const model: SummaryScreenModel = {
    summary, note: "", signedBy: "Anna", signedAt: "2026-11-10T10:00:00Z", collected: false, changedDecisions: 0,
    people: { shown: [], hidden: [] }, prevMissingNote: false,
    columns: [{ month: "2026-10", column: { kind: "snapshot", summary } }],
    fleetPrev: new Map(), companyWide: false, today,
  };
  return renderToStaticMarkup(<MonthSummary model={model} locale="ru" tz="Europe/Berlin" steps={{ binding: 2, findings: 4 }} />);
}

describe("MonthSummary: месяц без заправок", () => {
  it("одна строка вместо денег и людей; месяцы рядом и данные остаются", () => {
    const h = html(snap({ liveFills: 0 }));
    expect(h).toContain(t("ru", "fuelSumNoFills"));
    expect(h).not.toContain(t("ru", "fuelSumNoViol"));
    expect(h).not.toContain(t("ru", "fuelSumViolHint"));
    expect(h).not.toContain(t("ru", "fuelSumPeopleTitle"));
    expect(h).toContain(t("ru", "fuelSumMonthsTitle"));
    expect(h).toContain(t("ru", "fuelSumDataTitle"));
  });
  it("с заправками — обычные плитки, строки нет", () => {
    const h = html(snap());
    expect(h).not.toContain(t("ru", "fuelSumNoFills"));
    expect(h).toContain(t("ru", "fuelSumViolHint"));
  });
});

describe("MonthSummary: расход парка без данных", () => {
  it("есть машины без проверенного расхода — их число, без подсказки про группы", () => {
    const h = html(snap({ median: null, noConsumption: 4 }));
    // Число есть и в блоке «Данные и хвосты», и в блоке парка: строка парка — внутри его секции.
    const fleet = h.split(`aria-label="${t("ru", "fuelSumFleetTitle")}"`)[1].split("</section>")[0];
    expect(fleet).toContain(tFormat("ru", "fuelSumNoConsumption", { n: "4" }));
    expect(fleet).not.toContain("Медиана группы");
    expect(fleet).not.toContain("—</b>");
  });
  it("считать не из чего — одна строка", () => {
    const fleet = html(snap({ median: null, noConsumption: 0 })).split(`aria-label="${t("ru", "fuelSumFleetTitle")}"`)[1].split("</section>")[0];
    expect(fleet).toContain(t("ru", "fuelSumFleetNoData"));
  });
  it("медиана есть, группы есть — подсказка на месте", () => {
    expect(html(snap())).toContain("Медиана группы");
  });
  it("медиана есть, групп нет — подсказки о группах нет", () => {
    expect(html(snap({ groups: false }))).not.toContain("Медиана группы");
  });
});

describe("MonthSummary: срок возражения", () => {
  it("срок не вышел — «до …»", () => {
    const h = html(snap({ deadline: "2026-11-20" }), "2026-11-12");
    expect(h).toContain(tFormat("ru", "fuelSumObjection", { date: "20.11.2026" }));
  });
  it("срок прошёл — «истёк …», прежней строки нет", () => {
    const h = html(snap({ deadline: "2026-03-14" }), "2026-11-12");
    expect(h).toContain(tFormat("ru", "fuelSumObjectionExpired", { date: "14.03.2026" }));
    expect(h).not.toContain(tFormat("ru", "fuelSumObjection", { date: "14.03.2026" }));
  });
});

describe("MonthSummary: тон плиток нарушений и перерасхода", () => {
  const tile = (h: string, key: string) => h.split(`>${t("ru", key)}</p>`)[0].split("<p ").pop() ?? "";
  const stateLine = (h: string, key: string) => h.match(new RegExp(`<p class="([^"]*)">${t("ru", key)}</p>`))?.[1] ?? "";
  it("чистый месяц: подписи как у «Потрачено», строки состояния — зелёным", () => {
    const h = html(snap());
    for (const key of ["fuelSumViol", "fuelSumOver"]) {
      expect(tile(h, key)).toContain("text-muted-foreground");
      expect(tile(h, key)).not.toContain("text-warning");
    }
    expect(stateLine(h, "fuelSumNoViol")).toContain("text-success");
    expect(stateLine(h, "fuelSumOverNone")).toContain("text-success");
  });
  it("нарушения и перерасход: тёплый вид, как раньше", () => {
    const s0 = snap();
    const s1 = { ...s0, counts: { violations: 3, peopleWithViolations: 1 },
      money: { ...s0.money, violationFills: 3, violationNet: 50, overNorm: { liters: 20, vehicles: 2, estimateEur: null, unpricedFindings: 0 } } } as MonthSummarySnapshot;
    const h = html(s1);
    for (const key of ["fuelSumViol", "fuelSumOver"]) expect(tile(h, key)).toContain("text-warning");
    expect(h).not.toContain(`text-success">${t("ru", "fuelSumNoViol")}`);
    expect(h).not.toContain(`text-success">${t("ru", "fuelSumOverNone")}`);
  });
});
