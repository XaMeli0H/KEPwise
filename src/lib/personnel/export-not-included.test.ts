// Выгрузка по ст. 15: чего в файле нет — словами, а не ключами JSON.
import { describe, expect, it } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";
import { notIncludedLabelKeys } from "./export-not-included";

describe("notIncludedLabelKeys", () => {
  it("пять ключей рабочего времени — одна подпись раздела", () => {
    expect(notIncludedLabelKeys(["worktimeDays", "payTerms", "worktimeMonths", "worktimeSettings", "worktimeJournal"])).toEqual(["worktime"]);
  });
  it("дни курьера и Schwerbehinderung — свои подписи; порядок как в файле, без повторов", () => {
    expect(notIncludedLabelKeys(["worktimeDays", "payTerms", "courierDays", "severe_disability"])).toEqual([
      "worktime",
      "empExportPartCourierDays",
      "severeDisability",
    ]);
    expect(notIncludedLabelKeys(["courierDays"])).toEqual(["empExportPartCourierDays"]);
  });
  it("пусто и не-список — пусто", () => {
    expect(notIncludedLabelKeys([])).toEqual([]);
    expect(notIncludedLabelKeys(undefined)).toEqual([]);
    expect(notIncludedLabelKeys("courierDays")).toEqual([]);
  });
  it("незнакомый ключ не теряется молча: идёт как есть", () => {
    expect(notIncludedLabelKeys(["courierDays", "somethingNew"])).toEqual(["empExportPartCourierDays", "somethingNew"]);
  });
  it("у каждой подписи есть текст во всех шести локалях", () => {
    for (const locale of ["de", "ru", "ro", "en", "tr", "pl"] as const) {
      const dict = messagesFor(locale);
      for (const key of notIncludedLabelKeys(["worktimeDays", "courierDays", "severe_disability"])) expect(dict[key]).toBeTruthy();
      expect(dict.empExportNotIncluded).toContain("{list}");
    }
  });
});
