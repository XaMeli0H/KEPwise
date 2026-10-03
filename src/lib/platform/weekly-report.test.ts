import { describe, expect, it } from "vitest";
import { buildReportInput, lastCompletedWeek, pseudonymizeSummaries } from "./weekly-report";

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
        locations: [
          { name: "Berlin-Spandau", vehicles: 7 },
          { name: "Potsdam", vehicles: 3 },
        ],
        billing: { previous: { month: "2026-09", state: "bill" as const, vehicles: 43, netCents: 8600 }, current: { month: "2026-10", state: "bill" as const, vehicles: 45, netCents: 9000 } },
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

  it("локации — строкой внутри компании, а не отдельной фирмой", () => {
    const text = buildReportInput([
      {
        name: "Firma A",
        fleet: { total: 10, inRepair: 0 },
        locations: [
          { name: "Berlin-Spandau", vehicles: 7 },
          { name: "Potsdam", vehicles: 3 },
        ],
        billing: null,
        complaintsWeek: 0,
        complaintTop: [],
        fuelRisers: [],
        leavesNow: 0,
        newRepairs: 0,
      },
    ]);
    expect(text).toContain("Локации: Berlin-Spandau — 7, Potsdam — 3");
    expect(text.split("##")).toHaveLength(2); // одна фирма, а не три
  });

  it("расхождение счёта с фактом названо прямо", () => {
    const base = {
      fleet: { total: 10, inRepair: 0 },
      locations: [],
      complaintsWeek: 0,
      complaintTop: [],
      fuelRisers: [],
      leavesNow: 0,
      newRepairs: 0,
    };
    const bill = buildReportInput([{ ...base, name: "A", billing: { previous: { month: "2026-09", state: "bill" as const, vehicles: 43, netCents: 8600 }, current: { month: "2026-10", state: "bill" as const, vehicles: 45, netCents: 9000 } } }]);
    expect(bill).toContain("счёт за 2026-09 — 43 машин, 86,00 €; 2026-10 пока — 45 машин, 90,00 €");

    const trial = buildReportInput([{ ...base, name: "B", billing: { previous: { month: "2026-09", state: "free" as const, vehicles: 0, netCents: null }, current: { month: "2026-10", state: "noData" as const, vehicles: 0, netCents: null } } }]);
    expect(trial).toContain("бесплатно (пробный период)");
    expect(trial).toContain("нет данных для счёта");
  });

  it("пустые блоки не рендерит", () => {
    const text = buildReportInput([
      {
        name: "Firma B",
        fleet: { total: 3, inRepair: 0 },
        locations: [],
        billing: null,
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

describe("pseudonymizeSummaries — названия фирм в модель не уходят (02.10)", () => {
  const base = {
    fleet: { total: 1, inRepair: 0 },
    complaintsWeek: 0,
    complaintTop: [],
    fuelRisers: [],
    leavesNow: 0,
    newRepairs: 0,
    billing: null,
  };
  const orgs = Array.from({ length: 12 }, (_, i) => ({
    ...base,
    name: `Sigma ${i + 1} GmbH`,
    locations: i === 0 ? [{ name: "Depot Köln", vehicles: 1 }] : [],
  }));

  it("во входе модели нет настоящих названий", () => {
    const { masked } = pseudonymizeSummaries(orgs);
    const input = buildReportInput(masked);
    expect(input).not.toMatch(/Sigma|Köln/);
    expect(input).toContain("Фирма 12");
    expect(input).toContain("Локация 1.1");
  });

  it("restore возвращает настоящие названия, «Фирма 12» не путается с «Фирма 1»", () => {
    const { restore } = pseudonymizeSummaries(orgs);
    expect(restore("## Фирма 12\n## Фирма 1, Локация 1.1")).toBe("## Sigma 12 GmbH\n## Sigma 1 GmbH, Depot Köln");
  });
});
