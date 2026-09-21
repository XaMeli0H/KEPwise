import { describe, expect, it } from "vitest";
import { accidentReminders } from "./accidents-block";
import { reminderTitle } from "./detail";

const base = { id: "a1", plate: "B-DT 2002", occurredDay: "2026-09-20", insurer_reported_on: null, voided_at: null };

describe("напоминание о сообщении страховой", () => {
  it("одна строка на ДТП, с госномером и датой", () => {
    const [r] = accidentReminders({ accidents: [base], today: "2026-09-24" });
    expect(r.key).toBe("accident-insurer_report-a1");
    expect(r.category).toBe("incident");
    expect(r.title).toBe("B-DT 2002");
    expect(r.href).toBe("/incidents/accidents/a1");
    // Подпись отдаётся частями: строку из них собирает reminderDetail у зрителя.
    expect(r.detailKey).toBe("accInsurerDue");
    expect(r.detailDate).toBe("2026-09-27");
    expect(r.actionRequired).toBe(true);
    expect(r.daysUntil).toBe(3);
  });

  it("просрочено — красное; крестиком не прячется", () => {
    const [r] = accidentReminders({ accidents: [base], today: "2026-10-01" });
    expect(r.severity).toBe("red");
    expect(r.actionRequired).toBe(true);
  });

  it("сообщили — строки нет", () => {
    expect(accidentReminders({ accidents: [{ ...base, insurer_reported_on: "2026-09-22" }], today: "2026-09-24" })).toEqual([]);
  });

  it("машина без госномера не даёт пустой строки «что-то горит»", () => {
    const [r] = accidentReminders({ accidents: [{ ...base, plate: "" }], today: "2026-09-24" });
    // Заголовок собирается у зрителя: «ДТП 20.09.2026» на его языке.
    expect(reminderTitle(r, "ru")).not.toBe("");
    expect(reminderTitle(r, "ru")).toContain("20.09.2026");
  });
});
