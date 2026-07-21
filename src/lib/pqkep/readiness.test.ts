import { describe, expect, it } from "vitest";
import { computeReadiness } from "./readiness";
import type { ReadinessInput } from "./readiness";

const baseInput: ReadinessInput = {
  nachweise: {
    handelsregister: "ok",
    gewerbeanmeldung: "ok",
    bnetza: "ok",
    ihk: "ok",
    finanzamt: "ok",
    krankenkasse: "ok",
    bg_verkehr: "ok",
    gzr: "ok",
    eigenerklaerungen: "ok",
    gueterkraft_lizenz: "not_required",
  },
  driversMissingAusweis: 0,
  unknownEmployees: 0,
  revenueYearsFilled: { previous: true, current: true },
  profileComplete: true,
  noticesCoverage: { notified: 3, drivers: 3 },
};

describe("computeReadiness", () => {
  it("всё зелёное → 100% и ноль задач", () => {
    const r = computeReadiness(baseInput);
    expect(r.percent).toBe(100);
    expect(r.tasks).toHaveLength(0);
  });

  it("not_required считается пройденным, а не проваленным", () => {
    const r = computeReadiness(baseInput);
    // 10 справок + ausweis + notices + unknown + revenue + profile = 15 чек-пунктов
    expect(r.total).toBe(15);
    expect(r.passed).toBe(15);
  });

  it("missing-справка → red-задача, expiring → yellow", () => {
    const r = computeReadiness({
      ...baseInput,
      nachweise: { ...baseInput.nachweise, gzr: "missing", krankenkasse: "expiring" },
    });
    expect(r.percent).toBe(Math.round((13 / 15) * 100)); // 87
    const gzr = r.tasks.find((t) => t.key === "doc-gzr");
    const kk = r.tasks.find((t) => t.key === "doc-krankenkasse");
    expect(gzr?.severity).toBe("red");
    expect(kk?.severity).toBe("yellow");
    expect(gzr?.href).toBe("/pqkep/documents");
  });

  it("expired-справка → red", () => {
    const r = computeReadiness({
      ...baseInput,
      nachweise: { ...baseInput.nachweise, finanzamt: "expired" },
    });
    expect(r.tasks[0]).toMatchObject({ key: "doc-finanzamt", severity: "red" });
  });

  it("водители без Ausweis → red-задача с count", () => {
    const r = computeReadiness({ ...baseInput, driversMissingAusweis: 2 });
    expect(r.tasks[0]).toMatchObject({ key: "ausweis", severity: "red", count: 2, href: "/pqkep" });
  });

  it("unknown-категории и пустые обороты → yellow", () => {
    const r = computeReadiness({
      ...baseInput,
      unknownEmployees: 3,
      revenueYearsFilled: { previous: false, current: true },
    });
    const keys = r.tasks.map((t) => t.key).sort();
    expect(keys).toEqual(["revenue", "unknown-employees"]);
    expect(r.tasks.every((t) => t.severity === "yellow")).toBe(true);
  });

  it("неполный профиль → yellow-задача на /pqkep/profile", () => {
    const r = computeReadiness({ ...baseInput, profileComplete: false });
    expect(r.tasks[0]).toMatchObject({ key: "profile", severity: "yellow", href: "/pqkep/profile" });
  });

  it("red-задачи сортируются перед yellow", () => {
    const r = computeReadiness({
      ...baseInput,
      profileComplete: false,
      driversMissingAusweis: 1,
    });
    expect(r.tasks.map((t) => t.severity)).toEqual(["red", "yellow"]);
  });

  it("percent не бывает NaN на пустом входе", () => {
    const r = computeReadiness({
      ...baseInput,
      nachweise: Object.fromEntries(
        Object.keys(baseInput.nachweise).map((k) => [k, "missing"]),
      ) as ReadinessInput["nachweise"],
      driversMissingAusweis: 5,
      unknownEmployees: 15,
      revenueYearsFilled: { previous: false, current: false },
      profileComplete: false,
      noticesCoverage: { notified: 0, drivers: 5 },
    });
    expect(r.percent).toBe(0);
    expect(Number.isFinite(r.percent)).toBe(true);
  });

  it("§ 2a-уведомления: drivers === 0 считается покрытым (вопрос неприменим)", () => {
    const r = computeReadiness({ ...baseInput, noticesCoverage: { notified: 0, drivers: 0 } });
    expect(r.tasks.find((t) => t.key === "ausweis-notices")).toBeUndefined();
    expect(r.passed).toBe(r.total);
  });

  it("§ 2a-уведомления: notified < drivers → yellow-задача с count и href /employees", () => {
    const r = computeReadiness({ ...baseInput, noticesCoverage: { notified: 1, drivers: 15 } });
    expect(r.tasks).toMatchObject([
      { key: "ausweis-notices", severity: "yellow", labelKey: "pqTaskNotices", count: 14, href: "/employees" },
    ]);
  });
});
