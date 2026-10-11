// @vitest-environment node
// Строки дней курьеров FLEX для `scripts/seed-demo.ts` («Demo Transport GmbH», кадры лендинга).
// Сам скрипт в тестах не исполняется — поэтому строки собирает чистая функция, а здесь они
// сверяются с правилами миграции 245 (`courier-rows-check.ts`), как у засева публичного демо.
import { describe, expect, it } from "vitest";
import { addDays, weekday } from "@/lib/tourenplanung/week";
import { courierDemoRows, demoWorkDays, type CourierDemoInput } from "./courier-days";
import { courierRowViolations } from "./courier-rows-check";

const ORG = "org-head";
const DEPOT = "org-potsdam";
const TODAY = "2026-10-14"; // среда; планируемая неделя — с 12.10
const WEEK = [0, 1, 2, 3, 4].map((n) => addDays("2026-10-12", n));

function input(over: Partial<CourierDemoInput> = {}): CourierDemoInput {
  // F-13 всю планируемую неделю ведёт чужой тур заменой, F-14 — в понедельник и среду.
  const busy = new Set([...WEEK.map((d) => `f13|${d}`), `f14|${WEEK[0]}`, `f14|${WEEK[2]}`]);
  return {
    orgId: ORG,
    createdBy: "user-1",
    couriers: ["f13", "f14", "f15"],
    days: demoWorkDays(TODAY),
    today: TODAY,
    isAbsent: (id, day) => id === "f15" && day === "2026-09-21",
    drivesTour: (id, day) => busy.has(`${id}|${day}`),
    tours: [
      { id: "t1", number: "T1", driverId: "d1" },
      { id: "t2", number: "T2", driverId: "d2" },
      { id: "t-flex", number: "T9", driverId: null },
    ],
    ownLabel: "Berlin-Spandau",
    place: { id: DEPOT, label: "Potsdam" },
    ...over,
  };
}
const ctx = {
  tours: ["t1", "t2", "t-flex"].map((id) => ({ id, organization_id: ORG })),
  employees: ["f13", "f14", "f15", "d1", "d2"].map((id) => ({ id, organization_id: ORG })),
  companyOf: (id: string) => (id === ORG || id === DEPOT ? ORG : null),
};

describe("demoWorkDays", () => {
  it("будни с первого числа прошлого месяца по сегодня", () => {
    const days = demoWorkDays(TODAY);
    expect(days[0]).toBe("2026-09-01");
    expect(days.at(-1)).toBe(TODAY);
    expect(days.every((d) => weekday(d) >= 1 && weekday(d) <= 5)).toBe(true);
    // Стык лет: прошлый месяц — декабрь прошлого года.
    expect(demoWorkDays("2027-01-04")[0]).toBe("2026-12-01");
  });
});

describe("courierDemoRows", () => {
  it("все виды есть, и база примет каждую строку (правила 245)", () => {
    const rows = courierDemoRows(input());
    for (const [shape, list] of Object.entries(rows)) expect(list.length, shape).toBeGreaterThan(0);
    expect(courierRowViolations(Object.values(rows), ctx)).toEqual([]);
    expect(new Set(Object.values(rows).flat().map((r) => r.kind))).toEqual(new Set(["tour_help", "own_depot", "other_place", "frei", "note"]));
  });

  it("каждая пачка — один набор ключей; автор записи проставлен", () => {
    const rows = courierDemoRows(input());
    for (const list of Object.values(rows)) {
      expect(new Set(list.map((r) => Object.keys(r).sort().join(","))).size).toBe(1);
      expect(list.every((r) => r.created_by === "user-1")).toBe(true);
    }
  });

  it("в день отсутствия записи нет; в день, когда курьер ведёт тур, — только заметка", () => {
    const all = Object.values(courierDemoRows(input())).flat();
    expect(all.filter((r) => r.employee_id === "f15" && r.plan_date === "2026-09-21")).toEqual([]);
    const onTour = all.filter((r) => r.employee_id === "f13" && WEEK.includes(r.plan_date as string));
    expect(onTour.length).toBeGreaterThan(0);
    expect(onTour.every((r) => r.kind === "note")).toBe(true);
  });

  it("у второго курьера три последних прошедших свободных дня пусты — «не заполнено» в листе", () => {
    const all = Object.values(courierDemoRows(input())).flat();
    const has = (day: string) => all.some((r) => r.employee_id === "f14" && r.plan_date === day);
    // f14: вт 13.10 свободен и прошёл, пн 12.10 — на туре; перед ними пт 09.10 и чт 08.10.
    expect(["2026-10-13", "2026-10-09", "2026-10-08"].map(has)).toEqual([false, false, false]);
    expect(has("2026-10-07")).toBe(true);
  });

  it("помощь — только на туре, у которого в этот день есть водитель", () => {
    const rows = courierDemoRows(input({ isAbsent: (id, day) => id === "d1" && day >= "2026-10-01" }));
    const help = rows.tour_help;
    expect(help.length).toBeGreaterThan(0);
    expect(help.some((r) => r.tour_id === "t-flex")).toBe(false);
    expect(help.filter((r) => (r.plan_date as string) >= "2026-10-01").every((r) => r.tour_id === "t2")).toBe(true);
  });

  it("есть день не позже сегодня, где записаны все три курьера, — его берёт кадр «День»", () => {
    const perDay = new Map<string, number>();
    for (const r of Object.values(courierDemoRows(input())).flat()) perDay.set(r.plan_date as string, (perDay.get(r.plan_date as string) ?? 0) + 1);
    const full = [...perDay].filter(([day, n]) => n >= 3 && day <= TODAY).map(([day]) => day);
    expect(full.length).toBeGreaterThan(10);
    // И в понедельник утром (планируемая неделя только началась) такой день тоже есть.
    const monday = courierDemoRows(input({ today: "2026-10-12", days: demoWorkDays("2026-10-12") }));
    const mon = new Map<string, number>();
    for (const r of Object.values(monday).flat()) mon.set(r.plan_date as string, (mon.get(r.plan_date as string) ?? 0) + 1);
    expect([...mon.values()].some((n) => n >= 3)).toBe(true);
  });

  it("второй локации нет — «другое место» только вписанное, строки всё равно проходят правила", () => {
    const rows = courierDemoRows(input({ place: null }));
    expect(rows.place).toEqual([]);
    expect(rows.free_text.length).toBeGreaterThan(0);
    expect(courierRowViolations(Object.values(rows), ctx)).toEqual([]);
  });

  it("курьеров нет — строк нет", () => {
    expect(Object.values(courierDemoRows(input({ couriers: [] }))).flat()).toEqual([]);
  });
});
