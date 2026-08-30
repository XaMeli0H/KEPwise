import { describe, expect, it } from "vitest";
import { EXEMPTIBLE_TYPES, exemptionRoute, isDocRequired } from "./exemptions";

const TODAY = "2026-08-30";

describe("exemptionRoute", () => {
  it("без документов — маршрута нет", () => {
    expect(exemptionRoute([], TODAY)).toBe("none");
  });

  it("действующая Güterkraftverkehrslizenz даёт маршрут § 6 Abs. 4 S. 1", () => {
    const docs = [
      { doc_type: "gueterkraft_lizenz" as const, issued_on: "2024-01-01", valid_until: "2029-01-01" },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("gueterkraft");
  });

  it("просроченная лицензия маршрута не даёт", () => {
    const docs = [
      { doc_type: "gueterkraft_lizenz" as const, issued_on: "2019-01-01", valid_until: "2026-08-29" },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("none");
  });

  it("лицензия без даты окончания маршрута не даёт — срок обязателен", () => {
    const docs = [
      { doc_type: "gueterkraft_lizenz" as const, issued_on: "2024-01-01", valid_until: null },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("none");
  });

  it("Zuverlässigkeitsnachweis моложе 12 месяцев даёт маршрут § 6 Abs. 4 S. 2", () => {
    const docs = [
      { doc_type: "zuverlaessigkeitsnachweis" as const, issued_on: "2026-03-01", valid_until: null },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("zuverlaessigkeit");
  });

  it("Zuverlässigkeitsnachweis старше 12 месяцев не считается", () => {
    const docs = [
      { doc_type: "zuverlaessigkeitsnachweis" as const, issued_on: "2025-08-01", valid_until: null },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("none");
  });

  it("ровно 12 месяцев — ещё считается", () => {
    const docs = [
      { doc_type: "zuverlaessigkeitsnachweis" as const, issued_on: "2025-08-30", valid_until: null },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("zuverlaessigkeit");
  });

  it("лицензия важнее сертификата, если действуют оба", () => {
    const docs = [
      { doc_type: "zuverlaessigkeitsnachweis" as const, issued_on: "2026-03-01", valid_until: null },
      { doc_type: "gueterkraft_lizenz" as const, issued_on: "2024-01-01", valid_until: "2029-01-01" },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("gueterkraft");
  });
});

describe("isDocRequired", () => {
  const base = { gueterkraftRequired: false, registrationStarted: true };

  it("без маршрута нужны все шесть справок Abs. 2-3", () => {
    for (const t of EXEMPTIBLE_TYPES) {
      expect(isDocRequired(t, "none", base)).toBe(true);
    }
  });

  it("оба маршрута снимают ровно эти шесть", () => {
    for (const t of EXEMPTIBLE_TYPES) {
      expect(isDocRequired(t, "gueterkraft", base)).toBe(false);
      expect(isDocRequired(t, "zuverlaessigkeit", base)).toBe(false);
    }
  });

  it("Güterkraftverkehrslizenz обязательна только при N2/N3 в парке", () => {
    expect(isDocRequired("gueterkraft_lizenz", "none", base)).toBe(false);
    expect(isDocRequired("gueterkraft_lizenz", "none", { ...base, gueterkraftRequired: true })).toBe(true);
  });

  it("Zuverlässigkeitsnachweis — альтернатива, а не обязанность, если маршрут не на нём", () => {
    expect(isDocRequired("zuverlaessigkeitsnachweis", "none", base)).toBe(false);
    expect(isDocRequired("zuverlaessigkeitsnachweis", "gueterkraft", base)).toBe(false);
  });

  it("Zuverlässigkeitsnachweis обязателен, если он сам держит действующий маршрут — иначе документ, дающий освобождение, никогда не протухает", () => {
    expect(isDocRequired("zuverlaessigkeitsnachweis", "zuverlaessigkeit", base)).toBe(true);
  });

  it("маршрут gueterkraft активен, N2/N3 в парке нет — лицензия всё равно отслеживается", () => {
    expect(
      isDocRequired("gueterkraft_lizenz", "gueterkraft", { ...base, gueterkraftRequired: false }),
    ).toBe(true);
  });

  it("подтверждение BNetzA нужно только после подачи заявления", () => {
    expect(isDocRequired("bnetza", "none", { ...base, registrationStarted: false })).toBe(false);
    expect(isDocRequired("bnetza", "none", base)).toBe(true);
    expect(isDocRequired("bnetza", "gueterkraft", base)).toBe(true);
  });
});
