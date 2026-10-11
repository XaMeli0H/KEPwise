import { describe, expect, it } from "vitest";
import { buildBoard, type BoardEmployee, type BoardLeave } from "./board";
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

});

// Владелец читает пул «Flex» как «кто на этой неделе свободен»: больной всю неделю курьер,
// напечатанный там с «voll», выглядел свободным. Кто недоступен ВСЕ показанные дни, стоит
// только в «Abwesend».
describe("пул «Flex» — недоступный всю неделю в нём не стоит", () => {
  const sick = (id: string, from: string, to: string): BoardLeave => ({ employee_id: id, starts_on: from, ends_on: to, reason: "sick" });
  function week(opts: { employees?: BoardEmployee[]; absences?: BoardLeave[]; tours?: { id: string; stamm: string }[]; entries?: CourierDayEntry[] }) {
    const employees = opts.employees ?? [flexEmp("kurier")];
    const absences = opts.absences ?? [];
    const tours = (opts.tours ?? []).map((t) => ({ id: t.id, tour_number: t.id, zone: null, is_active: true, assigned_employee_id: t.stamm }));
    const board = buildBoard({ days: DAYS, today: "2026-10-12", tours, employees, vehicles: [], absences, entries: [] });
    const courier = courierDays({ board, employees, absences, entries: opts.entries ?? [], workdays: new Set(DAYS), orgId: ORG, tz: "Europe/Berlin" });
    return { board, courier };
  }

  it("(a) без дней курьеров: FLEX болеет пн–пт — есть в «Abwesend», в «Flex» его нет", () => {
    const { board } = week({ absences: [sick("kurier", DAYS[0], DAYS[4])] });
    const pools = buildSheet(board).pools;
    expect(pools.absent).toEqual([{ name: "kurier", reason: "sick", days: [0, 1, 2, 3, 4] }]);
    expect(pools.flex).toEqual([]);
  });

  it("(b) с днями курьеров: то же — только «Abwesend»", () => {
    const { board, courier } = week({ absences: [sick("kurier", DAYS[0], DAYS[4])] });
    const pools = buildSheet(board, courier).pools;
    expect(pools.absent.map((a) => a.name)).toEqual(["kurier"]);
    expect(pools.flex).toEqual([]);
  });

  it("(b) отпуск всю неделю и FLEX без галочки «водитель» — то же правило", () => {
    const helper: BoardEmployee = { ...flexEmp("helfer"), is_driver: false };
    const absences = [{ employee_id: "kurier", starts_on: DAYS[0], ends_on: DAYS[4], reason: "vacation" as const }, sick("helfer", DAYS[0], DAYS[4])];
    const { board, courier } = week({ employees: [flexEmp("kurier"), helper, flexEmp("frei")], absences });
    expect(buildSheet(board, courier).pools.flex.map((f) => f.name)).toEqual(["frei"]);
  });

  // Список людей доски — только водители: FLEX без галочки «водитель» в «Abwesend» по нему
  // не попадал вовсе, и больной всю неделю курьер не стоял ни в одном пуле.
  describe("FLEX без галочки «водитель» в «Abwesend»", () => {
    const helper = (id: string, name = id): BoardEmployee => ({ ...flexEmp(id), full_name: name, is_driver: false });

    it("болеет всю неделю — в «Abwesend» со всеми пятью днями, в «Flex» его нет", () => {
      const { board, courier } = week({ employees: [helper("helfer")], absences: [sick("helfer", DAYS[0], DAYS[4])] });
      expect(board.people).toEqual([]);
      const pools = buildSheet(board, courier).pools;
      expect(pools.absent).toEqual([{ name: "helfer", reason: "sick", days: [0, 1, 2, 3, 4] }]);
      expect(pools.flex).toEqual([]);
    });

    it("болеет пн–вт — в «Abwesend» с этими двумя днями и в «Flex» с оставшимися", () => {
      const { board, courier } = week({ employees: [helper("helfer")], absences: [sick("helfer", DAYS[0], DAYS[1])] });
      const pools = buildSheet(board, courier).pools;
      expect(pools.absent).toEqual([{ name: "helfer", reason: "sick", days: [0, 1] }]);
      expect(pools.flex).toEqual([{ name: "helfer", free_days: [], open_days: [2, 3, 4] }]);
    });

    it("причина — как у людей доски: отпуск остаётся отпуском", () => {
      const absences: BoardLeave[] = [{ employee_id: "helfer", starts_on: DAYS[1], ends_on: DAYS[2], reason: "vacation" }];
      const { board, courier } = week({ employees: [helper("helfer")], absences });
      expect(buildSheet(board, courier).pools.absent).toEqual([{ name: "helfer", reason: "vacation", days: [1, 2] }]);
    });

    it("водитель-FLEX в «Abwesend» не задваивается; порядок — как у доски: сначала FLEX по имени", () => {
      const driver: BoardEmployee = { ...flexEmp("zed"), is_flex: false };
      const employees = [flexEmp("mia"), helper("bea"), driver];
      const absences = [sick("mia", DAYS[0], DAYS[4]), sick("bea", DAYS[0], DAYS[4]), sick("zed", DAYS[0], DAYS[4])];
      const { board, courier } = week({ employees, absences });
      const pools = buildSheet(board, courier).pools;
      expect(pools.absent.map((a) => a.name)).toEqual(["bea", "mia", "zed"]);
      expect(pools.absent.filter((a) => a.name === "mia")).toHaveLength(1);
    });

    it("не-FLEX без галочки водителя и ушедший курьер в «Abwesend» не появляются", () => {
      const office: BoardEmployee = { ...flexEmp("office"), is_flex: false, is_driver: false };
      const gone: BoardEmployee = { ...helper("gone"), employed_until: "2026-10-09" };
      const absences = [sick("office", DAYS[0], DAYS[4]), sick("gone", DAYS[0], DAYS[4])];
      const { board, courier } = week({ employees: [office, gone, flexEmp("kurier")], absences });
      const pools = buildSheet(board, courier).pools;
      expect(pools.absent).toEqual([]);
      expect(pools.flex.map((f) => f.name)).toEqual(["kurier"]);
    });

    it("дни курьеров приходят только рабочие: праздник внутри больничного у такого человека не перечислен", () => {
      const { board, courier } = week({ employees: [helper("helfer")], absences: [sick("helfer", DAYS[0], DAYS[4])] });
      const workdays = new Set(DAYS.filter((d) => d !== DAYS[2]));
      expect(buildSheet(board, workdayCourierDays(courier, workdays)).pools.absent).toEqual([{ name: "helfer", reason: "sick", days: [0, 1, 3, 4] }]);
    });

    it("без дней курьеров — как раньше: его нет ни в одном пуле", () => {
      const { board } = week({ employees: [helper("helfer")], absences: [sick("helfer", DAYS[0], DAYS[4])] });
      expect(buildSheet(board).pools).toEqual({ absent: [], flex: [], interns: [] });
    });
  });

  it("(c) болеет пн–ср, чт и пт пусто — в пуле с «offen Do–Fr», дни болезни не перечислены", () => {
    const absences = [sick("kurier", DAYS[0], DAYS[2])];
    const { board, courier } = week({ absences });
    const f = buildSheet(board, courier).pools.flex[0];
    expect(f).toEqual({ name: "kurier", free_days: [], open_days: [3, 4] });
    expect(flexPoolLabel(f, dl)).toBe("offen Do–Fr");
    // Без дней курьеров — прежняя подпись доски по оставшимся дням.
    expect(buildSheet(board).pools.flex).toEqual([{ name: "kurier", free_days: [3, 4], open_days: [] }]);
  });

  it("(c) болеет пн–ср, а чт и пт назначен — остаётся в пуле, подпись «voll»", () => {
    const { board, courier } = week({
      absences: [sick("kurier", DAYS[0], DAYS[2])],
      entries: [entry(DAYS[3], "kurier", "own_depot", { place_org_id: ORG, label: "Depot" }), entry(DAYS[4], "kurier", "own_depot", { place_org_id: ORG, label: "Depot" })],
    });
    const f = buildSheet(board, courier).pools.flex[0];
    expect(f).toEqual({ name: "kurier", free_days: [], open_days: [] });
    expect(flexPoolLabel(f, dl)).toBe("voll");
  });

  it("(d) FLEX каждый день на туре — в пуле, подпись «voll» (обоими путями)", () => {
    const { board, courier } = week({ tours: [{ id: "07", stamm: "kurier" }] });
    for (const pools of [buildSheet(board).pools, buildSheet(board, courier).pools]) {
      expect(pools.flex).toEqual([{ name: "kurier", free_days: [], open_days: [] }]);
      expect(flexPoolLabel(pools.flex[0], dl)).toBe("voll");
    }
  });

  it("ушёл до начала недели или ещё не вышел — в пуле его нет; ушёл в среду — остаётся с пн–ср", () => {
    const gone: BoardEmployee = { ...flexEmp("gone"), employed_until: "2026-10-09" };
    const later: BoardEmployee = { ...flexEmp("later"), employed_since: "2026-10-19" };
    const midweek: BoardEmployee = { ...flexEmp("midweek"), employed_until: DAYS[2] };
    const { board, courier } = week({ employees: [gone, later, midweek] });
    expect(buildSheet(board, courier).pools.flex).toEqual([{ name: "midweek", free_days: [], open_days: [0, 1, 2] }]);
    expect(buildSheet(board).pools.flex.map((f) => f.name)).toEqual(["midweek"]);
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
