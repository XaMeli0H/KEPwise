import { describe, expect, it } from "vitest";
import { searchDueAt, searchState } from "./deadline";

const TZ = "Europe/Berlin";

describe("searchDueAt", () => {
  it("пятница + 3 рабочих дня → среда 23:59:59 по Берлину", () => {
    expect(searchDueAt("2026-10-16", new Map(), TZ)).toBe("2026-10-21T21:59:59.000Z");
  });
  it("праздник в понедельник сдвигает срок на день", () => {
    expect(searchDueAt("2026-10-16", new Map([["2026-10-19", {}]]), TZ)).toBe("2026-10-22T21:59:59.000Z");
  });
});

describe("searchState", () => {
  const due = searchDueAt("2026-10-16", new Map(), TZ);
  const c = { status: "open" as const, search_due_at: due };
  it("в день срока — today", () => {
    expect(searchState(c, "2026-10-21", new Map(), TZ).tone).toBe("today");
  });
  it("до срока — ok с остатком рабочих дней", () => {
    expect(searchState(c, "2026-10-19", new Map(), TZ)).toEqual({ tone: "ok", workdaysLeft: 2 });
  });
  it("день после — overdue на 1", () => {
    expect(searchState(c, "2026-10-22", new Map(), TZ)).toEqual({ tone: "overdue", daysOverdue: 1 });
  });
  it("не open — срока нет", () => {
    expect(searchState({ status: "found", search_due_at: due }, "2026-10-22", new Map(), TZ).tone).toBe("none");
    expect(searchState({ status: "open", search_due_at: null }, "2026-10-22", new Map(), TZ).tone).toBe("none");
  });
});
