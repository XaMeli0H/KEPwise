import { describe, expect, it } from "vitest";
import { expectedDaysLeft, parseWarenschadenView, sortForAssistant, sortWarenschaden, warenschadenView } from "./list";

const row = (o: Record<string, unknown>) => ({
  id: "x", status: "open" as const, search_due_at: null as string | null,
  created_at: "2026-10-01T00:00:00Z", closed_at: null as string | null, status_changed_at: "2026-10-01T00:00:00Z", ...o,
});

describe("view", () => {
  it("parse: мусор → open", () => {
    expect(parseWarenschadenView("x")).toBe("open");
    expect(parseWarenschadenView(undefined)).toBe("open");
    expect(parseWarenschadenView("closed")).toBe("closed");
  });
  it("статус → вкладка", () => {
    expect(warenschadenView("expected")).toBe("expected");
    expect(warenschadenView("open")).toBe("open");
    expect(warenschadenView("lost")).toBe("closed");
    expect(warenschadenView("no_consequence")).toBe("closed");
  });
});

describe("sortWarenschaden", () => {
  it("open — по сроку, ближайший первым", () => {
    const rows = [row({ id: "b", search_due_at: "2026-10-22T00:00:00Z" }), row({ id: "a", search_due_at: "2026-10-20T00:00:00Z" })];
    expect(sortWarenschaden(rows, "open").map((r) => r.id)).toEqual(["a", "b"]);
  });
  it("expected — новые первыми", () => {
    const rows = [row({ id: "a", created_at: "2026-10-01T00:00:00Z" }), row({ id: "b", created_at: "2026-10-05T00:00:00Z" })];
    expect(sortWarenschaden(rows, "expected").map((r) => r.id)).toEqual(["b", "a"]);
  });
  it("closed — по closed_at убыв., запасной status_changed_at", () => {
    const rows = [
      row({ id: "a", closed_at: "2026-10-02T00:00:00Z" }),
      row({ id: "b", closed_at: "2026-10-09T00:00:00Z" }),
      row({ id: "c", closed_at: null, status_changed_at: "2026-10-05T00:00:00Z" }),
    ];
    expect(sortWarenschaden(rows, "closed").map((r) => r.id)).toEqual(["b", "c", "a"]);
  });
  it("не меняет входной массив", () => {
    const rows = [row({ id: "b", search_due_at: "2026-10-22T00:00:00Z" }), row({ id: "a", search_due_at: "2026-10-20T00:00:00Z" })];
    sortWarenschaden(rows, "open");
    expect(rows[0].id).toBe("b");
  });
});

describe("expectedDaysLeft", () => {
  it("60 дней с 1 октября, сегодня 18-е → 43", () => {
    expect(expectedDaysLeft("2026-10-01T10:00:00Z", 60, "2026-10-18")).toBe(43);
  });
  it("срок прошёл — 0", () => {
    expect(expectedDaysLeft("2026-01-01T10:00:00Z", 30, "2026-10-18")).toBe(0);
  });
  it("принимает день по календарю фирмы (YYYY-MM-DD)", () => {
    expect(expectedDaysLeft("2026-10-01", 60, "2026-10-18")).toBe(43);
  });
});

describe("sortForAssistant", () => {
  it("open по сроку → expected свежие → закрытые свежие", () => {
    const rows = [
      row({ id: "closed-old", status: "lost", closed_at: "2026-09-01T00:00:00Z" }),
      row({ id: "exp-old", status: "expected", created_at: "2026-09-01T00:00:00Z" }),
      row({ id: "open-late", status: "open", search_due_at: "2026-10-20T00:00:00Z" }),
      row({ id: "closed-new", status: "found", closed_at: "2026-10-10T00:00:00Z" }),
      row({ id: "exp-new", status: "expected", created_at: "2026-10-05T00:00:00Z" }),
      row({ id: "open-hot", status: "open", search_due_at: "2026-10-01T00:00:00Z" }),
    ];
    expect(sortForAssistant(rows).map((r) => r.id)).toEqual([
      "open-hot", "open-late", "exp-new", "exp-old", "closed-new", "closed-old",
    ]);
  });
});
