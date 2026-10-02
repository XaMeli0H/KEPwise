import { describe, expect, it } from "vitest";
import { weekFileLabel } from "./week";

describe("weekFileLabel — метка недели в имени файла", () => {
  it("обычная неделя", () => {
    expect(weekFileLabel("2026-09-28")).toBe("KW 40 2026");
  });
  it("год — ISO-недели, а не календарный", () => {
    // Понедельник 29.12.2025 — уже первая неделя 2026 года.
    expect(weekFileLabel("2025-12-29")).toBe("KW 1 2026");
    // Пятница 01.01.2027 — ещё 53-я неделя 2026 года.
    expect(weekFileLabel("2027-01-01")).toBe("KW 53 2026");
  });
});
