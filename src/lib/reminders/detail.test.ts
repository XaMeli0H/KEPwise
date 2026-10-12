import { describe, expect, it } from "vitest";
import { reminderDetail, reminderTitle } from "./detail";
import type { Reminder } from "./query";

const base: Reminder = {
  key: "x",
  category: "incident",
  title: "B-KEP 1001",
  detail: "",
  href: "/incidents",
  severity: "red",
  actionRequired: true,
};

describe("подпись напоминания на языке зрителя", () => {
  it("ключ словаря переводится, дата — в формате локали", () => {
    const r: Reminder = { ...base, detailKey: "fineHearingDue", detailDate: "2026-09-11" };
    expect(reminderDetail(r, "ru")).toBe("Ответить ведомству до · 11.09.2026");
    expect(reminderDetail(r, "de")).toBe("Anhörungsbogen zurück bis · 11.09.2026");
  });

  it("в подписи не остаётся ISO-даты — ровно та строка, что видел владелец до 20.09", () => {
    const r: Reminder = { ...base, detailKey: "accInsurerDue", detailDate: "2026-09-17" };
    expect(reminderDetail(r, "ru")).toBe("Сообщить страховой · 17.09.2026");
    expect(reminderDetail(r, "ru")).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("день не съезжает на сутки: он уже посчитан в поясе фирмы", () => {
    // Формат даты считается в UTC, иначе «17.09» у зрителя в Лиссабоне
    // превратилось бы в «16.09» — день сюда приходит готовым.
    const r: Reminder = { ...base, detailDate: "2026-01-01" };
    expect(reminderDetail(r, "ru")).toBe("01.01.2026");
    expect(reminderDetail(r, "en")).toBe("01/01/2026");
  });

  it("языконезависимый хвост идёт последним, единица — через пробел к числу", () => {
    const r: Reminder = { ...base, detailNumber: 12.5, detailDigits: 1, detailUnitKey: "fuelPer100" };
    expect(reminderDetail(r, "ru")).toMatch(/^12,5 /);
    expect(reminderDetail(r, "en")).toMatch(/^12\.5 /);
    expect(reminderDetail(r, "ru")).not.toContain("·");
  });

  it("подстановки подставляются, а подстановка-ключ ещё и переводится", () => {
    const withValue: Reminder = {
      ...base,
      detailKey: "fcRemExpiring",
      detailParams: { number: "7008", days: "5" },
    };
    expect(reminderDetail(withValue, "ru")).toContain("7008");

    const withKey: Reminder = {
      ...base,
      title: "",
      titleKey: "remBriefingOverdue",
      titleParams: { count: "3", topic: { key: "briefingCatDatenschutz" } },
    };
    const ru = reminderTitle(withKey, "ru");
    expect(ru).toContain("3");
    // Тема — из словаря, а не готовым немецким словом внутри русской фразы.
    expect(ru).not.toContain("{topic}");
    expect(ru).toBe(reminderTitle(withKey, "ru"));
    expect(reminderTitle(withKey, "de")).not.toBe(ru);
  });

  it("пустые части не оставляют висящих разделителей", () => {
    expect(reminderDetail({ ...base, detail: "" }, "ru")).toBe("");
    expect(reminderDetail({ ...base, detail: "3 / min 5" }, "ru")).toBe("3 / min 5");
  });

  it("заголовок: готовый текст остаётся, ключ переводится, день приписывается", () => {
    expect(reminderTitle(base, "ru")).toBe("B-KEP 1001");
    const fallback: Reminder = {
      ...base,
      title: "",
      titleKey: "reasonAccident",
      titleDate: "2026-09-20",
    };
    expect(reminderTitle(fallback, "ru")).toMatch(/ 20\.09\.2026$/);
    expect(reminderTitle(fallback, "ru")).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});
