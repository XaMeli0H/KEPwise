import { describe, expect, it } from "vitest";
import { deleteOn, purgeBefore, retentionStatus, warnFrom } from "./retention";

describe("срок хранения учёта рабочего времени", () => {
  it("удаление — с 1-го числа месяца M + 25, предупреждение — за 30 дней (2028 високосный)", () => {
    expect(deleteOn("2026-02")).toBe("2028-03-01");
    expect(warnFrom("2026-02")).toBe("2028-01-31");
  });

  it("retentionStatus: граница предупреждения", () => {
    expect(retentionStatus("2026-02", "2028-01-31")).toBe("warn");
    expect(retentionStatus("2026-02", "2028-01-30")).toBe("keep");
  });

  it("retentionStatus: последний день хранения — ещё warn, 1 марта — delete", () => {
    expect(retentionStatus("2026-02", "2028-02-28")).toBe("warn");
    expect(retentionStatus("2026-02", "2028-02-29")).toBe("warn");
    expect(retentionStatus("2026-02", "2028-03-01")).toBe("delete");
    expect(retentionStatus("2026-02", "2030-01-01")).toBe("delete");
  });

  it("retentionStatus: свежий месяц хранится", () => {
    expect(retentionStatus("2026-10", "2026-10-07")).toBe("keep");
  });

  it("граница года: декабрь 2025 удаляется 1 января 2028", () => {
    expect(deleteOn("2025-12")).toBe("2028-01-01");
    expect(retentionStatus("2025-12", "2027-12-31")).toBe("warn");
    expect(retentionStatus("2025-12", "2028-01-01")).toBe("delete");
  });

  it("purgeBefore: первое число самого раннего хранимого месяца", () => {
    expect(purgeBefore("2028-03-01")).toBe("2026-03-01");
    // Накануне февраль 2026 ещё хранится.
    expect(purgeBefore("2028-02-29")).toBe("2026-02-01");
    // Граница года: декабрь 2025 удалён 1 января 2028, январь 2026 ещё хранится.
    expect(purgeBefore("2028-01-01")).toBe("2026-01-01");
    expect(purgeBefore("2026-03-01")).toBe("2024-03-01");
  });

  it("purgeBefore согласован с retentionStatus: месяц раньше границы — delete, сама граница — нет", () => {
    for (const today of ["2028-03-01", "2028-02-29", "2027-07-15", "2029-12-31"]) {
      const before = purgeBefore(today).slice(0, 7);
      expect(retentionStatus(before, today)).not.toBe("delete");
      const [y, m] = before.split("-").map(Number);
      const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
      expect(retentionStatus(prev, today)).toBe("delete");
    }
  });

  it("purgeBefore не выше пола базы (232): 1-е число месяца «сегодня − 2 года», иначе bad_input", () => {
    // worktime_purge_expired отказывает, если граница моложе date_trunc('month', сейчас по Берлину − 2 года).
    for (const today of ["2028-03-01", "2028-02-29", "2028-01-01", "2027-07-15", "2029-12-31", "2026-10-07"]) {
      const y = Number(today.slice(0, 4));
      const m = Number(today.slice(5, 7));
      const floor = `${y - 2}-${String(m).padStart(2, "0")}-01`;
      expect(purgeBefore(today) <= floor).toBe(true);
    }
  });
});
