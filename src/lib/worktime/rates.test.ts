import { describe, expect, it } from "vitest";
import { missingNextYearRate, payTermFor, rateFor, type PayTerm, type WageRate } from "./rates";

const r = (id: string, validFrom: string, wageCents: number, minijobLimitCents: number, voidedAt: string | null = null): WageRate => ({
  id, validFrom, wageCents, minijobLimitCents, voidedAt,
});

const seed: WageRate[] = [
  r("a", "2024-01-01", 1241, 53800),
  r("b", "2025-01-01", 1282, 55600),
  r("c", "2026-01-01", 1390, 60300),
  r("d", "2027-01-01", 1460, 63300),
];

describe("rateFor", () => {
  it("берёт ставку, действующую на 1-е число месяца", () => {
    expect(rateFor("2026-02", seed)?.wageCents).toBe(1390);
    expect(rateFor("2026-12", seed)?.wageCents).toBe(1390);
    expect(rateFor("2027-01", seed)?.wageCents).toBe(1460);
    expect(rateFor("2024-01", seed)?.wageCents).toBe(1241);
  });
  it("нет ставки до первой — null", () => {
    expect(rateFor("2023-12", seed)).toBeNull();
    expect(rateFor("2026-02", [])).toBeNull();
  });
  it("отменённая не считается: новая строка с той же датой заменяет", () => {
    const rates = [...seed.slice(0, 2), r("c0", "2026-01-01", 9999, 1, "2026-02-01T00:00:00Z"), r("c1", "2026-01-01", 1400, 61000)];
    expect(rateFor("2026-05", rates)?.id).toBe("c1");
  });
  it("отменённая последняя — действует предыдущая", () => {
    const rates = [...seed.slice(0, 2), r("c0", "2026-01-01", 1390, 60300, "2026-02-01T00:00:00Z")];
    expect(rateFor("2026-05", rates)?.id).toBe("b");
  });
  it("ставка с середины месяца действует со следующего месяца", () => {
    const rates = [...seed, r("m", "2026-07-15", 1500, 64000)];
    expect(rateFor("2026-07", rates)?.id).toBe("c");
    expect(rateFor("2026-08", rates)?.id).toBe("m");
  });
});

describe("missingNextYearRate", () => {
  it("до 1 ноября — не напоминаем", () => {
    expect(missingNextYearRate(seed, "2026-10-31")).toBe(false);
  });
  it("с 1 ноября без ставки на следующий год — да", () => {
    expect(missingNextYearRate(seed, "2027-11-01")).toBe(true);
    expect(missingNextYearRate(seed, "2027-12-31")).toBe(true);
  });
  it("со ставкой на 1 января следующего года — нет", () => {
    expect(missingNextYearRate([...seed, r("e", "2028-01-01", 1500, 64000)], "2027-11-01")).toBe(false);
    expect(missingNextYearRate(seed, "2026-11-01")).toBe(false); // 2027 задана
  });
  it("отменённая ставка на следующий год не считается", () => {
    expect(missingNextYearRate([...seed, r("e", "2028-01-01", 1500, 64000, "2027-05-01T00:00:00Z")], "2027-11-01")).toBe(true);
  });
  it("ставка не с 1 января не закрывает вопрос", () => {
    expect(missingNextYearRate([...seed, r("e", "2028-03-01", 1500, 64000)], "2027-11-01")).toBe(true);
  });
});

const t = (id: string, validFrom: string, amountCents: number, createdAt: string, voidedAt: string | null = null, kind: PayTerm["kind"] = "monthly"): PayTerm => ({
  id, validFrom, kind, amountCents, createdAt, voidedAt,
});

describe("payTermFor", () => {
  it("последняя неотменённая с validFrom ≤ конца месяца", () => {
    const terms = [t("1", "2025-12-01", 200000, "2025-11-01T00:00:00Z"), t("2", "2026-06-01", 250000, "2026-05-01T00:00:00Z")];
    expect(payTermFor("2026-05", terms)?.id).toBe("1");
    expect(payTermFor("2026-06", terms)?.id).toBe("2");
    expect(payTermFor("2025-11", terms)).toBeNull();
  });
  it("запись с серединой месяца действует в этом месяце", () => {
    expect(payTermFor("2026-06", [t("1", "2026-06-20", 1, "2026-06-01T00:00:00Z")])?.id).toBe("1");
  });
  it("отменённая пропускается — берётся предыдущая", () => {
    const terms = [t("a", "2025-12-01", 1, "2025-11-01T00:00:00Z"), t("b", "2026-12-01", 2, "2026-11-01T00:00:00Z", "2026-11-05T00:00:00Z")];
    expect(payTermFor("2027-01", terms)?.id).toBe("a");
  });
  it("две записи одной даты — более поздняя по createdAt", () => {
    const terms = [t("a", "2026-01-01", 1, "2026-01-02T10:00:00Z"), t("b", "2026-01-01", 2, "2026-01-02T11:00:00Z")];
    expect(payTermFor("2026-03", terms)?.id).toBe("b");
    expect(payTermFor("2026-03", [...terms].reverse())?.id).toBe("b");
  });
});
