import { describe, expect, it } from "vitest";
import { minijobFinding, money, parseAmountCents, type MoneyInput } from "./money";
import type { PayTerm, WageRate } from "./rates";

const rate: WageRate = { id: "c", validFrom: "2026-01-01", wageCents: 1390, minijobLimitCents: 60300, voidedAt: null };
const term = (kind: PayTerm["kind"], amountCents: number): PayTerm => ({
  id: "t", validFrom: "2026-01-01", kind, amountCents, createdAt: "2026-01-01T00:00:00Z", voidedAt: null,
});
const base: MoneyInput = { workedMinutes: 9840, absenceMinutes: 0, rate, term: null, grossCents: null };

describe("money: минимум к оплате", () => {
  it("164 ч × 13,90 без оплаты → 2279,60, вердикта нет", () => {
    const m = money(base);
    expect(m.minimumCents).toBe(227960);
    expect(m.absenceMinimumCents).toBe(0);
    expect(m.verdict).toBe("none");
    expect(m.basis).toBe("none");
    expect(m.shortfallCents).toBeNull();
    expect(m.reason).toBeNull();
  });
  it("отсутствие — второй строкой", () => {
    const m = money({ ...base, workedMinutes: 9360, absenceMinutes: 480 });
    expect(m.minimumCents).toBe(216840);
    expect(m.absenceMinimumCents).toBe(11120);
  });
  it("нет ставки на месяц → null и причина no_rate", () => {
    const m = money({ ...base, rate: null, term: term("monthly", 300000) });
    expect(m.minimumCents).toBeNull();
    expect(m.absenceMinimumCents).toBeNull();
    expect(m.reason).toBe("no_rate");
    expect(m.verdict).toBe("none");
    expect(m.shortfallCents).toBeNull();
  });
  it("нет часов по договору → часть отсутствия null, но «отработано» считаем", () => {
    const m = money({ ...base, absenceMinutes: null });
    expect(m.absenceMinimumCents).toBeNull();
    expect(m.minimumCents).toBe(227960);
    expect(m.reason).toBe("no_contract_hours");
  });
  it("округление центов: Math.round(минуты × ставка / 60)", () => {
    // 1 мин × 1390 / 60 = 23,17 → 23; 2 мин → 46,33 → 46; 3 мин = 69,5 → 70
    expect(money({ ...base, workedMinutes: 1 }).minimumCents).toBe(23);
    expect(money({ ...base, workedMinutes: 3 }).minimumCents).toBe(70);
  });
});

describe("money: оклад", () => {
  it("222400 при 180 ч → fail, не хватает 278,00", () => {
    const m = money({ ...base, workedMinutes: 10800, term: term("monthly", 222400) });
    expect(m.verdict).toBe("fail");
    expect(m.shortfallCents).toBe(27800);
    expect(m.basis).toBe("monthly");
  });
  it("3000 € при 164 ч → pass", () => {
    const m = money({ ...base, term: term("monthly", 300000) });
    expect(m.verdict).toBe("pass");
    expect(m.shortfallCents).toBeNull();
    expect(m.basis).toBe("monthly");
  });
  it("отпуск 8 ч + работа 156 ч: в знаменателе 164 ч", () => {
    const m = money({ ...base, workedMinutes: 9360, absenceMinutes: 480, term: term("monthly", 227960) });
    expect(m.verdict).toBe("pass"); // ровно 9840 мин × 13,90
    const low = money({ ...base, workedMinutes: 9360, absenceMinutes: 480, term: term("monthly", 222400) });
    expect(low.verdict).toBe("fail");
    expect(low.shortfallCents).toBe(5560);
  });
  it("округление не в пользу работодателя: оклад на копейку ниже точного значения — fail", () => {
    // 1 мин: точный минимум 23,1666…; оклад 23 → fail (округлённый минимум тоже 23, но точно меньше)
    const m = money({ ...base, workedMinutes: 1, term: term("monthly", 23) });
    expect(m.verdict).toBe("fail");
    expect(m.shortfallCents).toBe(1);
    // 3 мин: точный минимум 69,5; округлённый 70; оклад 69,5 невозможен; 70 → pass
    expect(money({ ...base, workedMinutes: 3, term: term("monthly", 70) }).verdict).toBe("pass");
    // 5 мин: точный 115,83…; округлённый 116; оклад 116 → pass (выше точного)
    expect(money({ ...base, workedMinutes: 5, term: term("monthly", 116) }).verdict).toBe("pass");
    // 2 мин: точный 46,33…, округлённый 46; оклад 46 → fail
    expect(money({ ...base, workedMinutes: 2, term: term("monthly", 46) }).verdict).toBe("fail");
  });
  it("без часов по договору «прошли» по одному отработанному нельзя: вердикта нет", () => {
    const m = money({ ...base, absenceMinutes: null, term: term("monthly", 300000) });
    expect(m.verdict).toBe("none");
    expect(m.basis).toBe("monthly");
    expect(m.shortfallCents).toBeNull();
    expect(m.reason).toBe("no_contract_hours");
    const g = money({ ...base, absenceMinutes: null, grossCents: 300000 });
    expect(g.verdict).toBe("none");
    expect(g.basis).toBe("gross");
  });
  it("без часов по договору провал по отработанному остаётся провалом (нижняя оценка недостачи)", () => {
    const m = money({ ...base, workedMinutes: 10800, absenceMinutes: null, term: term("monthly", 222400) });
    expect(m.verdict).toBe("fail");
    expect(m.shortfallCents).toBe(27800);
    expect(m.reason).toBe("no_contract_hours");
  });
});

describe("money: почасовая", () => {
  it("1500 ≥ 1390 → ставка в порядке, оплату часов не видим", () => {
    const m = money({ ...base, term: term("hourly", 1500) });
    expect(m.verdict).toBe("rate_ok_hours_unknown");
    expect(m.basis).toBe("hourly");
    expect(m.shortfallCents).toBeNull();
  });
  it("ровно по минималке → ок", () => {
    expect(money({ ...base, term: term("hourly", 1390) }).verdict).toBe("rate_ok_hours_unknown");
  });
  it("1300 < 1390 → ставка низкая", () => {
    const m = money({ ...base, term: term("hourly", 1300) });
    expect(m.verdict).toBe("rate_low");
    expect(m.basis).toBe("hourly");
  });
});

describe("money: брутто", () => {
  it("250200 при 180 ч → pass, basis gross", () => {
    const m = money({ ...base, workedMinutes: 10800, grossCents: 250200 });
    expect(m.verdict).toBe("pass");
    expect(m.basis).toBe("gross");
  });
  it("брутто важнее условий: ставка в порядке, а брутто мало → fail", () => {
    const m = money({ ...base, workedMinutes: 10800, term: term("hourly", 1500), grossCents: 240000 });
    expect(m.verdict).toBe("fail");
    expect(m.basis).toBe("gross");
    expect(m.shortfallCents).toBe(10200);
  });
  it("брутто 0 — это данные, а не отсутствие", () => {
    const m = money({ ...base, grossCents: 0 });
    expect(m.verdict).toBe("fail");
    expect(m.shortfallCents).toBe(227960);
  });
  it("нет ставки — брутто не оценивается", () => {
    const m = money({ ...base, rate: null, grossCents: 250200 });
    expect(m.verdict).toBe("none");
    expect(m.basis).toBe("none");
    expect(m.reason).toBe("no_rate");
  });
});

describe("minijobFinding", () => {
  it("2700 мин × 13,90 = 625,50 > 603 → W", () => {
    const f = minijobFinding({ employmentType: "mini_job", earningsCents: null, workedMinutes: 2700, rate });
    expect(f).toMatchObject({ code: "M-MINIJOB", severity: "W", params: { earningsCents: 62550, limitCents: 60300 } });
  });
  it("в границах → null; ровно граница → null", () => {
    expect(minijobFinding({ employmentType: "mini_job", earningsCents: null, workedMinutes: 2600, rate })).toBeNull();
    expect(minijobFinding({ employmentType: "mini_job", earningsCents: 60300, workedMinutes: 9999, rate })).toBeNull();
  });
  it("заработок из брутто важнее расчёта", () => {
    expect(minijobFinding({ employmentType: "mini_job", earningsCents: 60301, workedMinutes: 0, rate })?.params).toEqual({ earningsCents: 60301, limitCents: 60300 });
  });
  it("не мини-джоб и неизвестный вид → null", () => {
    expect(minijobFinding({ employmentType: "unknown", earningsCents: null, workedMinutes: 2700, rate })).toBeNull();
    expect(minijobFinding({ employmentType: "full_time", earningsCents: null, workedMinutes: 99999, rate })).toBeNull();
  });
  it("нет ставки → null", () => {
    expect(minijobFinding({ employmentType: "mini_job", earningsCents: null, workedMinutes: 2700, rate: null })).toBeNull();
  });
});

describe("parseAmountCents", () => {
  it.each([
    ["2.502,00", 250200],
    ["1 234,56", 123456],
    ["2502", 250200],
    ["2502.5", 250250],
    ["2502.50", 250250],
    ["2.502", 250200],
    ["1.234.567", 123456700],
    ["1.234.567,8", 123456780],
    ["0,5", 50],
    ["€ 2.502,00", 250200],
    ["2502,00 EUR", 250200],
    ["0", 0],
  ])("%s -> %d", (s, c) => expect(parseAmountCents(s)).toBe(c));

  it.each(["abc", "", "-5", "12,345", "1,2,3", "12.34.56", "6434 250", "1.2345", "2.502,000"])("rejects %s", (s) =>
    expect(parseAmountCents(s)).toBeNull(),
  );
});

it("amounts above 10,000,000 EUR are rejected", () => {
  expect(parseAmountCents("10000000")).toBe(1_000_000_000);
  expect(parseAmountCents("10000000,01")).toBeNull();
  expect(parseAmountCents("99999999999999999999")).toBeNull();
});
