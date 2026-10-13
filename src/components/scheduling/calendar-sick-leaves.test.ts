// Больничные под календарём (/qa 13.10): в списке — записи, которые ещё правят.
import { describe, expect, it } from "vitest";
import { recentSickLeaves } from "./calendar-sick-leaves";

const leave = (id: string, starts_on: string, ends_on: string | null) => ({ id, employee_id: "e1", starts_on, ends_on });

describe("recentSickLeaves", () => {
  it("открытые, будущие и закончившиеся за 30 дней — да; старые закрытые — нет; свежие сверху", () => {
    const rows = recentSickLeaves(
      [
        leave("old", "2026-08-01", "2026-08-10"),
        leave("edge", "2026-09-01", "2026-09-13"),
        leave("open-old", "2026-06-01", null),
        leave("future", "2026-10-20", "2026-10-25"),
        leave("recent", "2026-10-01", "2026-10-05"),
      ],
      "2026-10-13",
    );
    expect(rows.map((r) => r.id)).toEqual(["future", "recent", "edge", "open-old"]);
  });
});
