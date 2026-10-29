import { describe, expect, it } from "vitest";
import { TERMINATION_TYPES } from "@/types/database";
import { t } from "@/lib/i18n/messages";
import { TERMINATION_DE_TERM, TERMINATION_KEY, isTerminationType } from "./termination";

describe("termination", () => {
  it("у каждого основания есть ключ словаря", () => {
    for (const k of TERMINATION_TYPES) expect(TERMINATION_KEY[k]).toMatch(/^termination/);
  });

  it("немецкие термины совпадают с de-словарём — не расходятся", () => {
    for (const k of TERMINATION_TYPES) expect(TERMINATION_DE_TERM[k]).toBe(t("de", TERMINATION_KEY[k]));
  });

  it("принимает только четыре основания — пустое, чужое и не-строку отбрасывает", () => {
    expect(isTerminationType("employer")).toBe(true);
    expect(isTerminationType("mutual_agreement")).toBe(true);
    // 281 (29.10): стажировка кончилась без трудового договора.
    expect(isTerminationType("internship_end")).toBe(true);
    expect(isTerminationType("")).toBe(false);
    expect(isTerminationType("fired")).toBe(false);
    expect(isTerminationType(null)).toBe(false);
  });
});
