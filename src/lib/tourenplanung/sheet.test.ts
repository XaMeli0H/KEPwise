import { describe, expect, it } from "vitest";
import { buildBoard, type BoardEmployee } from "./board";
import { courierDays } from "./courier";
import { flexPoolLabel, buildSheet, workdayCourierDays } from "./sheet";
import { weekDays } from "./week";
import type { CourierDayEntry } from "@/types/database";

// Неделя 12–16.10.2026, пятидневка.
const DAYS = weekDays("2026-10-12", "mon_fri");
const ORG = "org";
const dl = (idx: number[]) => idx.map((i) => ["Mo", "Di", "Mi", "Do", "Fr"][i]).join("–");

const flexEmp = (id: string): BoardEmployee => ({
  id, full_name: id, is_driver: true, is_flex: true,
  employed_since: "2024-01-01", internship_started_on: null, employed_until: null, archived_at: null,
});
let seq = 0;
const entry = (plan_date: string, employee_id: string, kind: CourierDayEntry["kind"], over: Partial<CourierDayEntry> = {}): CourierDayEntry => ({
  id: `c${++seq}`, organization_id: ORG, origin_org_id: ORG, plan_date, employee_id, kind, tour_id: null, place_org_id: null,
  label: "", note: "", created_by: null, created_at: "2026-10-11T10:00:00Z", removed_by: null, removed_at: null, ...over,
});

function setup(entries: CourierDayEntry[], employees = [flexEmp("kurier")]) {
  const board = buildBoard({ days: DAYS, today: "2026-10-12", tours: [], employees, vehicles: [], absences: [], entries: [] });
  const courier = courierDays({ board, employees, absences: [], entries, workdays: new Set(DAYS), orgId: ORG, tz: "Europe/Berlin" });
  return { board, courier };
}

describe("buildSheet — пул «Flex» и дни курьеров (спек § 6.6)", () => {
  it("без courier — как раньше: free_days по доске, open_days пуст", () => {
    const { board } = setup([]);
    expect(buildSheet(board).pools.flex).toEqual([{ name: "kurier", free_days: [0, 1, 2, 3, 4], open_days: [] }]);
  });

  it("курьер пн–ср в депо, чт Frei, пт без записи — free_days [3], open_days [4]", () => {
    const { board, courier } = setup([
      ...DAYS.slice(0, 3).map((d) => entry(d, "kurier", "other_place", { label: "KÖL" })),
      entry(DAYS[3], "kurier", "frei"),
    ]);
    expect(buildSheet(board, courier).pools.flex).toEqual([{ name: "kurier", free_days: [3], open_days: [4] }]);
  });

  it("день с чужой датой игнорируется", () => {
    const { board, courier } = setup([entry(DAYS[0], "kurier", "frei")]);
    const extra = { ...courier[0], date: "2026-11-02", state: { kind: "frei" as const } };
    expect(buildSheet(board, [...courier, extra]).pools.flex[0].free_days).toEqual([0]);
  });

  it("чужой курьер не попадает в пул другого", () => {
    const employees = [flexEmp("a"), flexEmp("b")];
    const { board, courier } = setup([entry(DAYS[0], "a", "frei")], employees);
    const flex = buildSheet(board, courier).pools.flex;
    expect(flex.find((f) => f.name === "a")).toMatchObject({ free_days: [0], open_days: [1, 2, 3, 4] });
    expect(flex.find((f) => f.name === "b")).toMatchObject({ free_days: [], open_days: [0, 1, 2, 3, 4] });
  });
});

describe("пул «Flex» — курьеры без галочки «водитель» (в списке людей доски их нет)", () => {
  const helper = (id: string, name = id): BoardEmployee => ({ ...flexEmp(id), full_name: name, is_driver: false });

  it("FLEX без галочки водителя стоит в пуле с днями из своих дней курьера", () => {
    const employees = [flexEmp("kurier"), helper("helfer")];
    const { board, courier } = setup([entry(DAYS[0], "helfer", "frei"), entry(DAYS[1], "helfer", "own_depot", { place_org_id: ORG, label: "Depot" })], employees);
    // Доска держит только водителей — по ней его в пуле не было бы.
    expect(board.people.some((p) => p.employee.id === "helfer")).toBe(false);
    expect(buildSheet(board, courier).pools.flex).toEqual([
      { name: "helfer", free_days: [0], open_days: [2, 3, 4] },
      { name: "kurier", free_days: [], open_days: [0, 1, 2, 3, 4] },
    ]);
  });

  it("без повторов: водитель-FLEX есть и на доске, и в днях курьеров — в пуле один раз", () => {
    const { board, courier } = setup([], [flexEmp("kurier")]);
    expect(buildSheet(board, courier).pools.flex.map((f) => f.name)).toEqual(["kurier"]);
  });

  it("порядок — по имени, локаль «de»: Özdemir перед Ozturk, как в «Дне»", () => {
    const employees = [helper("z", "Stan"), flexEmp("oz"), helper("oe", "Özdemir")];
    employees[1] = { ...employees[1], full_name: "Ozturk" };
    const { board, courier } = setup([], employees);
    expect(buildSheet(board, courier).pools.flex.map((f) => f.name)).toEqual(["Özdemir", "Ozturk", "Stan"]);
  });

  it("не-FLEX с записью дня (бывший FLEX) в пул не попадает", () => {
    const ex: BoardEmployee = { ...flexEmp("ex"), is_flex: false };
    const { board, courier } = setup([entry(DAYS[0], "ex", "frei")], [flexEmp("kurier"), ex]);
    expect(buildSheet(board, courier).pools.flex.map((f) => f.name)).toEqual(["kurier"]);
  });

  it("без дней курьеров — как раньше: только люди доски, порядок доски", () => {
    const employees = [flexEmp("b"), helper("helfer"), flexEmp("a")];
    const { board } = setup([], employees);
    expect(buildSheet(board).pools.flex).toEqual(board.people.filter((p) => p.group === "flex").map((p) => ({ name: p.employee.full_name, free_days: [0, 1, 2, 3, 4], open_days: [] })));
    expect(buildSheet(board).pools.flex.map((f) => f.name)).not.toContain("helfer");
  });
});

describe("пул «Flex» — рабочие дни, неделя пн–сб, отсутствие", () => {
  it("праздник (день вне workdays) — ни offen, ни frei, даже с записью frei", () => {
    const holiday = DAYS[2];
    const { board, courier } = setup([entry(holiday, "kurier", "frei"), entry(DAYS[3], "kurier", "frei")]);
    const workdays = new Set(DAYS.filter((d) => d !== holiday));
    expect(buildSheet(board, workdayCourierDays(courier, workdays)).pools.flex).toEqual([
      { name: "kurier", free_days: [3], open_days: [0, 1, 4] },
    ]);
    expect(workdayCourierDays(courier, workdays).some((d) => d.date === holiday)).toBe(false);
  });

  it("неделя пн–сб: индекс 5 (суббота) попадает в пул", () => {
    const days6 = weekDays("2026-10-12", "mon_sat");
    const employees = [flexEmp("kurier")];
    const board = buildBoard({ days: days6, today: "2026-10-12", tours: [], employees, vehicles: [], absences: [], entries: [] });
    const courier = courierDays({
      board, employees, absences: [], entries: [entry(days6[5], "kurier", "frei")],
      workdays: new Set(days6), orgId: ORG, tz: "Europe/Berlin",
    });
    expect(buildSheet(board, courier).pools.flex[0]).toMatchObject({ free_days: [5], open_days: [0, 1, 2, 3, 4] });
  });

  it("курьер в отпуске всю неделю — пул пуст, подпись «voll»", () => {
    const employees = [flexEmp("kurier")];
    const absences = [{ employee_id: "kurier", starts_on: DAYS[0], ends_on: DAYS[4], reason: "vacation" as const }];
    const board = buildBoard({ days: DAYS, today: "2026-10-12", tours: [], employees, vehicles: [], absences, entries: [] });
    const courier = courierDays({ board, employees, absences, entries: [], workdays: new Set(DAYS), orgId: ORG, tz: "Europe/Berlin" });
    const f = buildSheet(board, courier).pools.flex.find((x) => x.name === "kurier")!;
    expect(f).toEqual({ name: "kurier", free_days: [], open_days: [] });
    expect(flexPoolLabel(f, dl)).toBe("voll");
  });
});

describe("flexPoolLabel — одна подпись на экран, Excel и PDF", () => {
  it("frei и offen через «; »", () => {
    expect(flexPoolLabel({ free_days: [3], open_days: [4] }, dl)).toBe("frei Do; offen Fr");
  });
  it("диапазон дней", () => {
    expect(flexPoolLabel({ free_days: [0, 1], open_days: [2] }, dl)).toBe("frei Mo–Di; offen Mi");
  });
  it("только offen", () => {
    expect(flexPoolLabel({ free_days: [], open_days: [2] }, dl)).toBe("offen Mi");
  });
  it("ни того ни другого — voll", () => {
    expect(flexPoolLabel({ free_days: [], open_days: [] }, dl)).toBe("voll");
  });
});
