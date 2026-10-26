import { describe, expect, it } from "vitest";
import { fineDeadlines, suggestHearingDue, suggestPaymentDue } from "./fine-deadlines";

const open = {
  hearing_due_on: null,
  payment_due_on: null,
  forwarded_on: null,
  paid_on: null,
  appealed_on: null,
  voided_at: null,
};

describe("сроки штрафа", () => {
  it("пустой hearing_due_on не рождает срока: у парковочного ответа не бывает", () => {
    expect(fineDeadlines(open, "2026-09-20")).toEqual([]);
  });
  it("Anhörungsbogen за три дня — предупреждение", () => {
    const d = fineDeadlines({ ...open, hearing_due_on: "2026-09-23" }, "2026-09-20");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ kind: "hearing", daysLeft: 3, severity: "yellow" });
  });
  it("срок сегодня — ещё жёлтый: день не кончился, ответ успевает", () => {
    const d = fineDeadlines({ ...open, hearing_due_on: "2026-09-20" }, "2026-09-20");
    expect(d[0]).toMatchObject({ daysLeft: 0, severity: "yellow" });
  });
  it("просроченный Anhörungsbogen красный и не исчезает — даже месяц спустя", () => {
    const d = fineDeadlines({ ...open, hearing_due_on: "2026-08-01" }, "2026-09-20");
    expect(d[0]).toMatchObject({ kind: "hearing", severity: "red" });
    expect(d[0].daysLeft).toBeLessThan(0);
  });
  it("за неделю до срока — молчим", () => {
    expect(fineDeadlines({ ...open, hearing_due_on: "2026-09-30" }, "2026-09-20")).toEqual([]);
  });
  it("любой исход гасит Anhörungsbogen — иначе оплаченная парковка краснеет вечно", () => {
    for (const patch of [
      { forwarded_on: "2026-09-19" },
      { paid_on: "2026-09-19" },
      { appealed_on: "2026-09-19" },
      { voided_at: "2026-09-19T08:00:00Z" },
    ]) {
      expect(
        fineDeadlines({ ...open, hearing_due_on: "2026-08-01", ...patch }, "2026-09-20"),
      ).toEqual([]);
    }
  });
  it("оплату гасят paid_on, appealed_on и voided_at, и forwarded_on (штраф переписан на водителя)", () => {
    expect(
      fineDeadlines(
        { ...open, payment_due_on: "2026-09-21", forwarded_on: "2026-09-10" },
        "2026-09-20",
      ),
    ).toEqual([]);
    expect(
      fineDeadlines({ ...open, payment_due_on: "2026-09-21", paid_on: "2026-09-19" }, "2026-09-20"),
    ).toEqual([]);
    expect(
      fineDeadlines(
        { ...open, payment_due_on: "2026-09-21", appealed_on: "2026-09-19" },
        "2026-09-20",
      ),
    ).toEqual([]);
    expect(
      fineDeadlines(
        { ...open, payment_due_on: "2026-09-21", voided_at: "2026-09-19T08:00:00Z" },
        "2026-09-20",
      ),
    ).toEqual([]);
  });
  it("оба срока живы — два элемента", () => {
    expect(
      fineDeadlines(
        { ...open, hearing_due_on: "2026-09-21", payment_due_on: "2026-09-22" },
        "2026-09-20",
      ),
    ).toHaveLength(2);
  });
});

describe("подсказка срока ответа", () => {
  it("получение + 7 дней", () => {
    expect(suggestHearingDue("2026-09-20")).toBe("2026-09-27");
  });
  it("через границу месяца", () => {
    expect(suggestHearingDue("2026-09-28")).toBe("2026-10-05");
  });
  it("без даты получения подсказывать нечего", () => {
    expect(suggestHearingDue(null)).toBeNull();
  });
});

describe("оплата: гашение и подсказка срока", () => {
  it("переотправка водителю гасит срок оплаты", () => {
    expect(
      fineDeadlines({ ...open, payment_due_on: "2026-01-10", forwarded_on: "2026-01-02" }, "2026-01-20"),
    ).toEqual([]);
  });
  it("срок оплаты по закону: до 55 € — 7 дней, иначе или без суммы — 28", () => {
    expect(suggestPaymentDue("2026-03-01", 35)).toBe("2026-03-08");
    expect(suggestPaymentDue("2026-03-01", 55)).toBe("2026-03-08");
    expect(suggestPaymentDue("2026-03-01", 60)).toBe("2026-03-29");
    expect(suggestPaymentDue("2026-03-01", null)).toBe("2026-03-29");
    expect(suggestPaymentDue(null, 35)).toBeNull();
  });
});
