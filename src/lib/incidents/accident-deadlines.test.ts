import { describe, expect, it } from "vitest";
import { accidentDeadlines, insurerDueOn, ACCIDENT_REPORT_DAYS } from "./accident-deadlines";

describe("срок сообщения страховой", () => {
  it("семь дней от дня ДТП в поясе фирмы", () => {
    expect(insurerDueOn("2026-09-20")).toBe("2026-09-27");
    expect(ACCIDENT_REPORT_DAYS).toBe(7);
  });

  it("строка видна с первого дня, а не за три до срока", () => {
    // У штрафа срок бывает за месяцы вперёд, и окно в три дня оправдано.
    // У ДТП окна всего семь дней: спрятать строку на четыре из них значит
    // спрятать её большую часть — ровно тогда, когда сообщить ещё легко.
    const d = accidentDeadlines({ occurredDay: "2026-09-20", insurer_reported_on: null, voided_at: null }, "2026-09-20");
    expect(d).toEqual([{ kind: "insurer_report", date: "2026-09-27", daysLeft: 7, severity: "yellow" }]);
  });

  it("просрочено — красное и не исчезает", () => {
    const d = accidentDeadlines({ occurredDay: "2026-09-01", insurer_reported_on: null, voided_at: null }, "2026-09-20");
    expect(d[0].severity).toBe("red");
    expect(d[0].daysLeft).toBe(-12);
  });

  it("сообщили — строка гаснет", () => {
    expect(accidentDeadlines({ occurredDay: "2026-09-01", insurer_reported_on: "2026-09-03", voided_at: null }, "2026-09-20")).toEqual([]);
  });

  it("помеченное ошибочным не тревожит никогда", () => {
    expect(accidentDeadlines({ occurredDay: "2026-09-01", insurer_reported_on: null, voided_at: "2026-09-02T09:00:00Z" }, "2026-09-20")).toEqual([]);
  });
});
