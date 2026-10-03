import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/tourenplanung/week";
import { cellKey } from "./grid";
import { vehiclePlanDays, type PlanInput, type PlanTourDay, type PlanVehicle } from "./plan";

// Сутки в UTC без пояса: границы дня — полночь UTC (пояс считает вызывающий).
const days = ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16"];
const bounds = new Map(days.map((d) => [d, { from: `${d}T00:00:00.000Z`, to: `${addDays(d, 1)}T00:00:00.000Z` }]));

const veh = (over: Partial<PlanVehicle> = {}): PlanVehicle => ({ id: "v1", currentDriver: null, spans: [], days, ...over });
const span = (employeeId: string, assignedAt: string, releasedAt: string | null, startKnown = true) => ({
  employeeId,
  assignedAt,
  releasedAt,
  startKnown,
});
const everyDay = (tourId: string, employeeId: string | null, only = days): PlanTourDay[] =>
  only.map((day) => ({ day, tourId, employeeId }));

const run = (over: Partial<PlanInput>) =>
  vehiclePlanDays({ vehicles: [veh()], bounds, tourDays: [], toursByHolder: new Map(), ...over });
const plannedDays = (r: ReturnType<typeof vehiclePlanDays>, id = "v1") => days.filter((d) => r.planned.has(cellKey(id, d)));

describe("E laut Tourenplanung — водитель машины на тот день", () => {
  it("водитель пересел в середине месяца: туры прежнего — на прежней машине, нового — на новой", () => {
    // v1: Anna до 14-го, с 14-го (12:00) — Bert. Anna ведёт t-anna каждый день, Bert свой тур только 16-го.
    const r = run({
      vehicles: [
        veh({
          currentDriver: "bert",
          spans: [span("anna", "2026-01-01T00:00:00Z", "2026-10-14T12:00:00Z"), span("bert", "2026-10-14T12:00:00Z", null)],
        }),
      ],
      tourDays: [...everyDay("t-anna", "anna"), ...everyDay("t-bert", "bert", ["2026-10-16"])],
      toursByHolder: new Map([["anna", ["t-anna"]], ["bert", ["t-bert"]]]),
    });
    // 14-го сменились — позднейшее начало (Bert) отвечает за день; Bert 14-го и 15-го не ехал.
    expect(plannedDays(r)).toEqual(["2026-10-12", "2026-10-13", "2026-10-16"]);
    expect(r.fallbackVehicles.size).toBe(0);
  });

  it("сегодняшний водитель не переносится в прошлое, когда журнал есть", () => {
    // Bert закреплён только с 15-го; до этого у машины водителя не было.
    const r = run({
      vehicles: [veh({ currentDriver: "bert", spans: [span("bert", "2026-10-15T08:00:00Z", null)] })],
      tourDays: everyDay("t-bert", "bert"),
      toursByHolder: new Map([["bert", ["t-bert"]]]),
    });
    expect(plannedDays(r)).toEqual(["2026-10-15", "2026-10-16"]);
  });

  it("машина ушла в архив: закрепление снято — после него плана нет", () => {
    const r = run({
      vehicles: [veh({ spans: [span("anna", "2026-01-01T00:00:00Z", "2026-10-13T16:00:00Z")] })],
      tourDays: everyDay("t-anna", "anna"),
      toursByHolder: new Map([["anna", ["t-anna"]]]),
    });
    expect(plannedDays(r)).toEqual(["2026-10-12", "2026-10-13"]);
  });

  it("тур ушёл в архив (ответственный снят): дни, когда водитель его вёл по плану, — E", () => {
    // Архив снимает ответственного: toursByHolder пуст, но доска знает, кто вёл тур в прошлом.
    const r = run({
      vehicles: [veh({ spans: [span("anna", "2026-01-01T00:00:00Z", null)] })],
      tourDays: everyDay("t-old", "anna", ["2026-10-12", "2026-10-13"]),
      toursByHolder: new Map(),
    });
    expect(plannedDays(r)).toEqual(["2026-10-12", "2026-10-13"]);
  });

  it("водитель в отпуске, его тур повезла замена — машина тура в работе", () => {
    const r = run({
      vehicles: [veh({ spans: [span("anna", "2026-01-01T00:00:00Z", null)] })],
      tourDays: everyDay("t-anna", "flex"),
      toursByHolder: new Map([["anna", ["t-anna"]]]),
    });
    expect(plannedDays(r)).toEqual(days);
  });

  it("тур никто не вёл (дыра в плане) — не E", () => {
    const r = run({
      vehicles: [veh({ spans: [span("anna", "2026-01-01T00:00:00Z", null)] })],
      tourDays: everyDay("t-anna", null),
      toursByHolder: new Map([["anna", ["t-anna"]]]),
    });
    expect(plannedDays(r)).toEqual([]);
  });

  it("журнала у машины нет вовсе — сегодняшний водитель, и машина попадает в примечание", () => {
    const r = run({
      vehicles: [veh({ currentDriver: "anna" }), veh({ id: "v2", currentDriver: "bert" })],
      tourDays: everyDay("t-anna", "anna"),
      toursByHolder: new Map([["anna", ["t-anna"]], ["bert", ["t-bert"]]]),
    });
    expect(plannedDays(r)).toEqual(days);
    expect(plannedDays(r, "v2")).toEqual([]);
    // v2 запасным водителем ничего не получила — примечание о ней не нужно.
    expect([...r.fallbackVehicles]).toEqual(["v1"]);
  });

  it("дни вне списка машины (до парка, будущее) не считаются", () => {
    const r = run({
      vehicles: [veh({ currentDriver: "anna", days: ["2026-10-15"] })],
      tourDays: everyDay("t-anna", "anna"),
      toursByHolder: new Map([["anna", ["t-anna"]]]),
    });
    expect(plannedDays(r)).toEqual(["2026-10-15"]);
  });
});
