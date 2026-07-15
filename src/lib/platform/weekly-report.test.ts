import { describe, expect, it } from "vitest";
import { buildReportInput, lastCompletedWeek } from "./weekly-report";

describe("lastCompletedWeek", () => {
  it("возвращает прошлые пн–вс для среды", () => {
    const w = lastCompletedWeek(new Date("2026-07-15T10:00:00Z")); // среда
    expect(w).toEqual({ start: "2026-07-06", end: "2026-07-12" });
  });

  it("для понедельника — тоже прошлую неделю целиком", () => {
    const w = lastCompletedWeek(new Date("2026-07-13T05:00:00Z"));
    expect(w).toEqual({ start: "2026-07-06", end: "2026-07-12" });
  });

  it("для воскресенья — неделю, закончившуюся ВЧЕРАШНИМ воскресеньем не считаем текущей", () => {
    const w = lastCompletedWeek(new Date("2026-07-19T23:00:00Z")); // вс текущей недели
    expect(w).toEqual({ start: "2026-07-06", end: "2026-07-12" });
  });
});

describe("buildReportInput", () => {
  it("рендерит компактную сводку по фирмам", () => {
    const text = buildReportInput([
      {
        name: "Firma A",
        fleet: { total: 10, inRepair: 2 },
        complaintsWeek: 5,
        complaintTop: [{ key: "Tour 7", count: 3, sharePct: 60 }],
        fuelRisers: [{ vehicle: "B-01", lastDelta: 12.5, streak: 3 }],
        leavesNow: 1,
        newRepairs: 2,
      },
    ]);
    expect(text).toContain("Firma A");
    expect(text).toContain("Tour 7 — 3 (60%)");
    expect(text).toContain("B-01 +12.5% (3 мес. подряд)");
  });

  it("пустые блоки не рендерит", () => {
    const text = buildReportInput([
      {
        name: "Firma B",
        fleet: { total: 3, inRepair: 0 },
        complaintsWeek: 0,
        complaintTop: [],
        fuelRisers: [],
        leavesNow: 0,
        newRepairs: 0,
      },
    ]);
    expect(text).toContain("Firma B");
    expect(text).not.toContain("Расход растёт");
    expect(text).not.toContain("топ:");
  });
});
