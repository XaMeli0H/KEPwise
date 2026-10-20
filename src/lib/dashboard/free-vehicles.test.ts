import { describe, expect, it } from "vitest";
import { todayIn } from "@/lib/i18n/datetime";
import { awayPeriods, driversAwayOn, driverOnDuty, type AwayPeriod } from "@/lib/fleet/driver-away";
import { freeToday } from "@/lib/fleet/roster-rows";
import { resolveVehicleStage, stageToFilter, type VehicleStageFilter } from "@/lib/fleet/stage";
import { holidaysByOrg, type HolidayKey } from "@/lib/scheduling/holidays";
import { dailyFreeVehicles, type FreeVehicleInput } from "./free-vehicles";

// пн 05.10.2026; окно — пн 05.10 … вс 18.10
const TODAY = "2026-10-05";
const noHol = new Map<string, HolidayKey>();
const car = (id: string, driverId: string | null, stage: VehicleStageFilter = driverId ? "working" : "free"): FreeVehicleInput => ({
  id,
  driverId,
  stage,
});
const away = (employeeId: string, kind: AwayPeriod["kind"], starts_on: string, ends_on: string | null): AwayPeriod => ({
  employeeId,
  kind,
  starts_on,
  ends_on,
});
const run = (vehicles: FreeVehicleInput[], absences: AwayPeriod[] = [], holidays = noHol, week: "mon_fri" | "mon_sat" = "mon_fri") =>
  dailyFreeVehicles(vehicles, absences, TODAY, { week, holidays });
const at = (days: ReturnType<typeof run>, date: string) => days.find((d) => d.date === date)!;

describe("dailyFreeVehicles — свободные машины по дням на 14 дней", () => {
  it("14 дней с сегодня включительно; парк пуст — нули", () => {
    const days = run([]);
    expect(days).toHaveLength(14);
    expect(days[0].date).toBe("2026-10-05");
    expect(days[13].date).toBe("2026-10-18");
    expect(days.every((d) => d.vacation + d.absent + d.none === 0)).toBe(true);
  });

  it("машина без водителя — «без водителя» каждый день окна", () => {
    const days = run([car("v1", null), car("v2", "a")]);
    expect(days.every((d) => d.none === 1 && d.vacation === 0 && d.absent === 0)).toBe(true);
  });

  it("водитель в отпуске — машина в слое отпуска только в дни отпуска, границы включительно", () => {
    const days = run([car("v1", "a")], [away("a", "vacation", "2026-10-07", "2026-10-09")]);
    expect(at(days, "2026-10-06").vacation).toBe(0);
    expect(at(days, "2026-10-07").vacation).toBe(1);
    expect(at(days, "2026-10-09").vacation).toBe(1);
    expect(at(days, "2026-10-10").vacation).toBe(0);
  });

  it("отсутствие сильнее отпуска: пересеклись — машина один раз, в «отсутствует»", () => {
    const days = run(
      [car("v1", "a")],
      [away("a", "vacation", "2026-10-05", "2026-10-09"), away("a", "absent", "2026-10-07", "2026-10-08")],
    );
    expect(at(days, "2026-10-06")).toMatchObject({ vacation: 1, absent: 0 });
    expect(at(days, "2026-10-07")).toMatchObject({ vacation: 0, absent: 1 });
    expect(at(days, "2026-10-08")).toMatchObject({ vacation: 0, absent: 1 });
    expect(at(days, "2026-10-09")).toMatchObject({ vacation: 1, absent: 0 });
  });

  it("несколько пересекающихся периодов одного вида — машина всё равно одна", () => {
    const days = run([car("v1", "a")], [away("a", "vacation", "2026-10-05", "2026-10-09"), away("a", "vacation", "2026-10-08", "2026-10-12")]);
    expect(at(days, "2026-10-08").vacation).toBe(1);
  });

  it("открытое отсутствие (без даты выхода) тянется до конца окна; начатое до окна — с сегодня", () => {
    const days = run([car("v1", "a")], [away("a", "absent", "2026-09-28", null)]);
    expect(days.every((d) => d.absent === 1)).toBe(true);
  });

  it("периоды целиком до или после окна не считаются", () => {
    const days = run([car("v1", "a")], [away("a", "vacation", "2026-09-01", "2026-10-04"), away("a", "vacation", "2026-10-19", "2026-10-30")]);
    expect(days.every((d) => d.vacation === 0)).toBe(true);
  });

  it("«Дефект» (ремонт или не на ходу) не считается ни с водителем, ни без; машина с просроченным ТО без водителя — свободна", () => {
    const days = run(
      [car("r", null, "defect"), car("b", "a", "defect"), car("s", null, "free")],
      [away("a", "vacation", TODAY, "2026-10-18")],
    );
    expect(days.every((d) => d.none === 1 && d.vacation === 0)).toBe(true);
  });

  it("две машины за одним водителем — две свободные машины", () => {
    const days = run([car("v1", "a"), car("v2", "a")], [away("a", "absent", TODAY, TODAY)]);
    expect(at(days, TODAY).absent).toBe(2);
    expect(at(days, "2026-10-06").absent).toBe(0);
  });

  it("отсутствие сотрудника без машины на графике не появляется", () => {
    const days = run([car("v1", "a")], [away("z", "absent", TODAY, null)]);
    expect(days.every((d) => d.absent === 0)).toBe(true);
  });

  it("выходные: суббота и воскресенье при mon_fri, только воскресенье при mon_sat; праздник с ключом", () => {
    const hol = new Map<string, HolidayKey>([["2026-10-07", "reformation"]]);
    const days = run([car("v1", null)], [], hol);
    expect(at(days, "2026-10-10").offDay).toBe(true); // сб
    expect(at(days, "2026-10-11").offDay).toBe(true); // вс
    expect(at(days, "2026-10-07")).toMatchObject({ offDay: true, holiday: "reformation" });
    expect(at(days, "2026-10-06")).toMatchObject({ offDay: false });
    expect(at(days, "2026-10-06").holiday).toBeUndefined();
    const sat = run([car("v1", null)], [], noHol, "mon_sat");
    expect(at(sat, "2026-10-10").offDay).toBe(false);
    expect(at(sat, "2026-10-11").offDay).toBe(true);
  });

  it("первый день — «сегодня» вызывающего: в 00:30 по Берлину это уже новый день, а не вчера по UTC", () => {
    const now = new Date("2026-10-04T22:30:00Z"); // 05.10 00:30 в Берлине
    const today = todayIn("Europe/Berlin", now);
    expect(today).toBe("2026-10-05");
    const days = dailyFreeVehicles([car("v1", "a")], [away("a", "vacation", "2026-10-05", "2026-10-05")], today, { week: "mon_fri", holidays: noHol });
    expect(days[0]).toMatchObject({ date: "2026-10-05", vacation: 1 });
  });
});

describe("«сейчас N» графика и «Свободны сегодня»", () => {
  // Одни и те же строки отпусков/больничных → и список, и график. Расхождение по
  // определению одно: машина на ходу без водителя на линии со стадией «Сервис»
  // стоит в графике, а в списке «Свободны сегодня» её нет — у неё плитка «Сервис».
  const leaves = [
    { employee_id: "a", starts_on: "2026-10-01", ends_on: "2026-10-09", leave_type: "vacation" },
    { employee_id: "b", starts_on: "2026-10-05", ends_on: "2026-10-05", leave_type: "other" },
  ];
  const sick = [{ employee_id: "c", starts_on: "2026-10-02", ends_on: null }];
  const fleet = [
    { id: "v1", driver: "a", status: "active" as const, health: "green" as const },
    { id: "v2", driver: "b", status: "active" as const, health: "green" as const },
    { id: "v3", driver: "c", status: "active" as const, health: "green" as const },
    { id: "v4", driver: null, status: "active" as const, health: "green" as const },
    { id: "v5", driver: "d", status: "active" as const, health: "green" as const },
    { id: "v6", driver: null, status: "in_maintenance" as const, health: "green" as const },
    { id: "v7", driver: "a", status: "out_of_service" as const, health: "green" as const },
  ];
  const awayMap = driversAwayOn(leaves, sick, TODAY);
  const stageOf = (v: (typeof fleet)[number]) => stageToFilter(resolveVehicleStage(v.status, v.health, driverOnDuty(v.driver, awayMap)), driverOnDuty(v.driver, awayMap));

  it("без машин «Сервис» числа сходятся", () => {
    const list = freeToday(fleet.map((v) => ({ id: v.id, plate: v.id, stage: stageOf(v), awayText: null })), "—");
    const [day0] = dailyFreeVehicles(
      fleet.map((v) => ({ id: v.id, driverId: v.driver, stage: stageOf(v) })),
      awayPeriods(leaves, sick),
      TODAY,
      { week: "mon_fri", holidays: noHol },
    );
    expect(list.map((r) => r.id)).toEqual(["v1", "v2", "v3", "v4"]);
    expect(day0).toMatchObject({ vacation: 1, absent: 2, none: 1 });
    expect(day0.vacation + day0.absent + day0.none).toBe(list.length);
  });
});

describe("awayPeriods — отпуск или нейтральное «отсутствует»", () => {
  it("отпуск и за свой счёт — vacation; «другое» и больничный — absent, без причины", () => {
    const p = awayPeriods(
      [
        { employee_id: "a", starts_on: "2026-10-01", ends_on: "2026-10-02", leave_type: "vacation" },
        { employee_id: "b", starts_on: "2026-10-01", ends_on: "2026-10-02", leave_type: "unpaid" },
        { employee_id: "c", starts_on: "2026-10-01", ends_on: "2026-10-02", leave_type: "other" },
      ],
      [{ employee_id: "d", starts_on: "2026-10-01", ends_on: null }],
    );
    expect(p.map((x) => [x.employeeId, x.kind])).toEqual([
      ["a", "vacation"],
      ["b", "vacation"],
      ["c", "absent"],
      ["d", "absent"],
    ]);
    expect(p[3].ends_on).toBeNull();
    expect(Object.keys(p[3]).sort()).toEqual(["employeeId", "ends_on", "kind", "starts_on"]);
  });
});

describe("«Все локации»: праздники — по земле депо машины", () => {
  // Депо H — без своей земли (земля компании NI), S — Бавария.
  const depots = [
    { id: "H", federal_state: null },
    { id: "S", federal_state: "BY" },
  ];
  const company = { federal_state: "NI" };

  it("holidaysByOrg: своя земля депо, иначе земля компании; день всех святых — только в BY, Реформации — только в NI", () => {
    const m = holidaysByOrg(["H", "S"], depots, company, 2026, 2026);
    expect(m.get("S")!.get("2026-11-01")).toBe("allSaints");
    expect(m.get("H")!.has("2026-11-01")).toBe(false);
    expect(m.get("H")!.get("2026-10-31")).toBe("reformation");
    expect(m.get("S")!.has("2026-10-31")).toBe(false);
  });

  it("holidaysByOrg: только депо из списка; у депо и компании без земли — пусто", () => {
    const m = holidaysByOrg(["S"], depots, company, 2026, 2026);
    expect([...m.keys()]).toEqual(["S"]);
    expect(holidaysByOrg(["H"], depots, null, 2026, 2026).get("H")!.size).toBe(0);
  });

  const byOrg = (h: [string, HolidayKey][], s: [string, HolidayKey][]) =>
    new Map<string, ReadonlyMap<string, HolidayKey>>([
      ["H", new Map(h)],
      ["S", new Map(s)],
    ]);
  const carAt = (id: string, orgId: string, driverId: string | null = null): FreeVehicleInput => ({ id, orgId, driverId, stage: driverId ? "working" : "free" });
  const runAll = (vehicles: FreeVehicleInput[], holidays: Map<string, ReadonlyMap<string, HolidayKey>>) =>
    dailyFreeVehicles(vehicles, [], TODAY, { week: "mon_fri", holidays: noHol, holidaysByOrg: holidays });

  it("праздник только в BY — праздник для машины S и не для H: день помечен праздником с депо S, но не выходным", () => {
    const days = runAll([carAt("h1", "H"), carAt("s1", "S")], byOrg([], [["2026-10-07", "reformation"]]));
    expect(at(days, "2026-10-07")).toMatchObject({ offDay: false, holiday: "reformation", holidayOrgs: ["S"] });
    // Числа те же: праздник лишь подписывает столбик, как в одной локации.
    expect(at(days, "2026-10-07").none).toBe(2);
    expect(at(days, "2026-10-06").holiday).toBeUndefined();
  });

  it("праздник во всех депо машин — обычный нерабочий день, без перечня депо", () => {
    const days = runAll([carAt("h1", "H"), carAt("s1", "S")], byOrg([["2026-10-07", "reformation"]], [["2026-10-07", "reformation"]]));
    const d = at(days, "2026-10-07");
    expect(d).toMatchObject({ offDay: true, holiday: "reformation" });
    expect(d.holidayOrgs).toBeUndefined();
  });

  it("машины только в S — праздник S касается всех машин графика", () => {
    const days = runAll([carAt("s1", "S")], byOrg([], [["2026-10-07", "reformation"]]));
    expect(at(days, "2026-10-07")).toMatchObject({ offDay: true, holiday: "reformation" });
    expect(at(days, "2026-10-07").holidayOrgs).toBeUndefined();
  });

  it("выходной остаётся выходным при празднике в одном депо", () => {
    const days = runAll([carAt("h1", "H"), carAt("s1", "S")], byOrg([], [["2026-10-10", "reformation"]]));
    expect(at(days, "2026-10-10")).toMatchObject({ offDay: true, holiday: "reformation", holidayOrgs: ["S"] });
  });

  it("обычный режим (без holidaysByOrg) не меняется: праздник из общей карты, локация машины не важна", () => {
    const hol = new Map<string, HolidayKey>([["2026-10-07", "reformation"]]);
    const days = dailyFreeVehicles([carAt("h1", "H")], [], TODAY, { week: "mon_fri", holidays: hol });
    expect(at(days, "2026-10-07")).toEqual({ date: "2026-10-07", vacation: 0, absent: 0, none: 1, offDay: true, holiday: "reformation" });
  });
});
