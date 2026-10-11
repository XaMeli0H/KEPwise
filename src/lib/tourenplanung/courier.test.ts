import { describe, expect, it, vi } from "vitest";
import { buildBoard, type BoardEmployee, type BoardLeave, type BoardTour } from "./board";
import { consecutiveRuns, courierDays, courierRowAction, dayList, offTourDays, tourDriversByDate, workdaySet, type CourierDay } from "./courier";
import { weekDays } from "./week";
import type { CourierDayEntry, TourPlanEntry } from "@/types/database";

// Неделя 12–18.10.2026: понедельник 12-е, воскресенье 18-е.
const MON = "2026-10-12";
const TUE = "2026-10-13";
const WED = "2026-10-14";
const THU = "2026-10-15";
const FRI = "2026-10-16";
const SUN = "2026-10-18";
const DAYS7 = [...weekDays(MON, "mon_sat"), SUN];
const ORG = "org";

const emp = (id: string, over: Partial<BoardEmployee> = {}): BoardEmployee => ({
  id,
  full_name: id,
  is_driver: true,
  is_flex: false,
  employed_since: "2024-01-01",
  internship_started_on: null,
  employed_until: null,
  archived_at: null,
  ...over,
});
const flex = (id: string, over: Partial<BoardEmployee> = {}) => emp(id, { is_flex: true, ...over });
const tour = (id: string, num: string, stamm: string | null): BoardTour => ({
  id, tour_number: num, zone: null, is_active: true, assigned_employee_id: stamm,
});
let seq = 0;
const planEntry = (over: Partial<TourPlanEntry> & { plan_date: string; employee_id: string; kind: TourPlanEntry["kind"] }): TourPlanEntry => ({
  id: `p${++seq}`,
  organization_id: ORG,
  tour_id: null,
  with_employee_id: null,
  created_by: null,
  created_at: "2026-10-11T10:00:00Z",
  removed_by: null,
  removed_at: null,
  ...over,
});
const entry = (over: Partial<CourierDayEntry> & { plan_date: string; employee_id: string; kind: CourierDayEntry["kind"] }): CourierDayEntry => ({
  id: `c${++seq}`,
  organization_id: ORG,
  origin_org_id: ORG,
  tour_id: null,
  place_org_id: null,
  label: "",
  note: "",
  created_by: null,
  created_at: "2026-10-11T10:00:00Z",
  removed_by: null,
  removed_at: null,
  ...over,
});
const leave = (employee_id: string, starts_on: string, ends_on: string | null, reason: BoardLeave["reason"] = "sick"): BoardLeave => ({
  employee_id, starts_on, ends_on, reason,
});

interface Scenario {
  employees: BoardEmployee[];
  tours?: BoardTour[];
  absences?: BoardLeave[];
  plan?: TourPlanEntry[];
  entries?: CourierDayEntry[];
  days?: string[];
  placeNames?: ReadonlyMap<string, string>;
}

function run(s: Scenario) {
  const days = s.days ?? DAYS7;
  const board = buildBoard({
    days, today: MON, tours: s.tours ?? [], employees: s.employees, vehicles: [], absences: s.absences ?? [], entries: s.plan ?? [],
  });
  const workdays = workdaySet(days, "mon_sat", new Map());
  const out = courierDays({ board, employees: s.employees, absences: s.absences ?? [], entries: s.entries ?? [], workdays, orgId: ORG, tz: null, placeNames: s.placeNames });
  return { board, out, workdays };
}
const at = (out: CourierDay[], id: string, date: string): CourierDay => {
  const d = out.find((x) => x.employee_id === id && x.date === date);
  if (!d) throw new Error(`нет ${id} ${date}`);
  return d;
};
const ids = (list: CourierDay[]) => list.map((d) => d.employee_id);

describe("courierDays — кто и в каком состоянии", () => {
  it("FLEX без записи — unassigned; не FLEX без записи — нет в списке", () => {
    const { out } = run({ employees: [flex("f1"), emp("d1")] });
    expect(at(out, "f1", MON).state).toEqual({ kind: "unassigned" });
    expect(at(out, "f1", MON).entry).toBeNull();
    expect(at(out, "f1", MON).shadowed).toBe(false);
    expect(out.every((d) => d.employee_id !== "d1")).toBe(true);
    const list = dayList(out, MON);
    expect(ids(list.unassigned)).toEqual(["f1"]);
    expect(list.assigned).toEqual([]);
    expect(list.absent).toEqual([]);
    expect(list.exFlex).toEqual([]);
  });

  it("FLEX без галочки водителя, закреплённый за туром, — drives", () => {
    const f1 = flex("f1", { is_driver: false });
    const { board, out } = run({ employees: [f1], tours: [tour("t1", "07", "f1")] });
    // Доска держит только водителей: по ней он не нашёлся бы.
    expect(board.people.some((p) => p.employee.id === "f1")).toBe(false);
    expect(at(out, "f1", MON).state).toEqual({ kind: "drives", tours: [{ tour_id: "t1", tour_number: "07" }] });
  });

  it("замена на чужом туре — drives; вытесненный Stammfahrer — unassigned", () => {
    const { out } = run({
      employees: [flex("stamm"), flex("repl")],
      tours: [tour("t1", "07", "stamm")],
      plan: [planEntry({ plan_date: TUE, employee_id: "repl", kind: "replacement", tour_id: "t1" })],
    });
    expect(at(out, "stamm", MON).state.kind).toBe("drives");
    expect(at(out, "repl", MON).state.kind).toBe("unassigned");
    expect(at(out, "repl", TUE).state).toEqual({ kind: "drives", tours: [{ tour_id: "t1", tour_number: "07" }] });
    expect(at(out, "stamm", TUE).state).toEqual({ kind: "unassigned" });
  });

  it("два тура в день — оба в drives, по номеру", () => {
    const { out } = run({
      employees: [flex("f1"), emp("d1"), emp("d2")],
      tours: [tour("t9", "09", "d2"), tour("t7", "07", "d1")],
      plan: [
        planEntry({ plan_date: MON, employee_id: "f1", kind: "flex", tour_id: "t9" }),
        planEntry({ plan_date: MON, employee_id: "f1", kind: "flex", tour_id: "t7" }),
      ],
    });
    expect(at(out, "f1", MON).state).toEqual({
      kind: "drives",
      tours: [{ tour_id: "t7", tour_number: "07" }, { tour_id: "t9", tour_number: "09" }],
    });
  });

  it("Stammfahrer в воскресенье не drives; запись flex в воскресенье — drives", () => {
    const { out } = run({
      employees: [flex("f1"), flex("f2"), emp("d2")],
      tours: [tour("t1", "07", "f1"), tour("t2", "08", "d2")],
      plan: [planEntry({ plan_date: SUN, employee_id: "f2", kind: "flex", tour_id: "t2" })],
    });
    expect(at(out, "f1", SUN).state).toEqual({ kind: "unassigned" });
    expect(at(out, "f1", MON).state.kind).toBe("drives");
    expect(at(out, "f2", SUN).state).toEqual({ kind: "drives", tours: [{ tour_id: "t2", tour_number: "08" }] });
  });

  it("поставлен на тур после назначения в депо Köln — state drives, shadowed true, entry остался", () => {
    const koeln = entry({ plan_date: TUE, employee_id: "f1", kind: "other_place", place_org_id: "koeln", label: "Köln" });
    const { out } = run({
      employees: [flex("f1"), emp("d1")],
      tours: [tour("t1", "07", "d1")],
      plan: [planEntry({ plan_date: TUE, employee_id: "f1", kind: "flex", tour_id: "t1" })],
      entries: [koeln],
    });
    const d = at(out, "f1", TUE);
    expect(d.state.kind).toBe("drives");
    expect(d.shadowed).toBe(true);
    expect(d.entry).toBe(koeln);
    // В соседний день запись одна и не затенена.
    expect(at(out, "f1", WED).shadowed).toBe(false);
  });

  it("заболел после назначения — absent, shadowed true", () => {
    const own = entry({ plan_date: TUE, employee_id: "f1", kind: "own_depot", place_org_id: ORG, label: "Berlin" });
    const { out } = run({
      employees: [flex("f1")],
      absences: [leave("f1", TUE, WED)],
      entries: [own],
    });
    const d = at(out, "f1", TUE);
    expect(d.state).toEqual({ kind: "absent", absence: { reason: "sick", starts_on: TUE, ends_on: WED } });
    expect(d.shadowed).toBe(true);
    expect(d.entry).toBe(own);
    expect(at(out, "f1", THU).state.kind).toBe("unassigned");
  });

  it("FLEX-стажёр с живой парой — rides_with и туры водителя", () => {
    const { out } = run({
      employees: [
        flex("fi", { employed_since: null, internship_started_on: "2026-09-01" }),
        emp("kaya", { full_name: "Kaya" }),
      ],
      tours: [tour("t1", "07", "kaya")],
      plan: [planEntry({ plan_date: MON, employee_id: "fi", kind: "intern", with_employee_id: "kaya" })],
    });
    expect(at(out, "fi", MON).state).toEqual({
      kind: "rides_with",
      driver_name: "Kaya",
      tours: [{ tour_id: "t1", tour_number: "07" }],
    });
    // Без пары в другой день — стажёр не распределён.
    expect(at(out, "fi", TUE).state).toEqual({ kind: "unassigned" });
  });

  it("FLEX-стажёр с парой в воскресенье: водитель — Stammfahrer, rides_with несёт его тур", () => {
    const { out } = run({
      employees: [
        flex("fi", { employed_since: null, internship_started_on: "2026-09-01" }),
        emp("kaya", { full_name: "Kaya" }),
      ],
      tours: [tour("t1", "07", "kaya")],
      plan: [planEntry({ plan_date: SUN, employee_id: "fi", kind: "intern", with_employee_id: "kaya" })],
    });
    const s = at(out, "fi", SUN).state;
    expect(s.kind).toBe("rides_with");
    if (s.kind === "rides_with") expect(s.tours).toEqual([{ tour_id: "t1", tour_number: "07" }]);
  });

  it("tour_help: водитель тура в отпуске — no_driver true", () => {
    const help = (date: string) => entry({ plan_date: date, employee_id: "f1", kind: "tour_help", tour_id: "t1", label: "6405" });
    const { out } = run({
      employees: [flex("f1"), flex("sub"), emp("d1")],
      tours: [tour("t1", "07", "d1")],
      absences: [leave("d1", MON, WED, "vacation")],
      plan: [planEntry({ plan_date: TUE, employee_id: "sub", kind: "replacement", tour_id: "t1" })],
      entries: [help(MON), help(TUE), help(THU)],
    });
    // Водитель в отпуске, замены нет.
    expect(at(out, "f1", MON).state).toEqual({ kind: "tour_help", tour_id: "t1", tour_number: "07", no_driver: true });
    // Заменой поставили — на туре есть кому ехать.
    expect(at(out, "f1", TUE).state).toEqual({ kind: "tour_help", tour_id: "t1", tour_number: "07", no_driver: false });
    // Водитель вернулся.
    expect(at(out, "f1", THU).state).toMatchObject({ kind: "tour_help", no_driver: false });
  });

  it("tour_help: тура нет на доске — номер из снимка записи", () => {
    const { out } = run({
      employees: [flex("f1")],
      entries: [
        entry({ plan_date: MON, employee_id: "f1", kind: "tour_help", tour_id: "gone", label: "6405" }),
        entry({ plan_date: TUE, employee_id: "f1", kind: "tour_help", tour_id: null, label: "6405" }),
      ],
    });
    expect(at(out, "f1", MON).state).toEqual({ kind: "tour_help", tour_id: "gone", tour_number: "6405", no_driver: false });
    expect(at(out, "f1", TUE).state).toEqual({ kind: "tour_help", tour_id: null, tour_number: "6405", no_driver: false });
  });

  it("own_depot с чужим place_org_id — other_place с label", () => {
    const { out } = run({
      employees: [flex("f1")],
      entries: [
        entry({ plan_date: MON, employee_id: "f1", kind: "own_depot", place_org_id: ORG, label: "Berlin" }),
        entry({ plan_date: TUE, employee_id: "f1", kind: "own_depot", place_org_id: "old-depot", label: "Köln" }),
        entry({ plan_date: WED, employee_id: "f1", kind: "other_place", place_org_id: "x", label: "Leipzig" }),
        entry({ plan_date: THU, employee_id: "f1", kind: "frei" }),
      ],
    });
    expect(at(out, "f1", MON).state).toEqual({ kind: "own_depot" });
    // Имя локации из списка фирмы — не «вписано руками», и у переехавшего «своего депо» тоже.
    expect(at(out, "f1", TUE).state).toEqual({ kind: "other_place", label: "Köln", custom: false });
    expect(at(out, "f1", WED).state).toEqual({ kind: "other_place", label: "Leipzig", custom: false });
    expect(at(out, "f1", THU).state).toEqual({ kind: "frei" });
    expect(at(out, "f1", FRI).state).toEqual({ kind: "unassigned" });
  });

  it("место, вписанное руками (place_org_id пуст), помечено custom; локация из списка — нет", () => {
    const { out } = run({
      employees: [flex("f1")],
      entries: [
        entry({ plan_date: MON, employee_id: "f1", kind: "other_place", place_org_id: null, label: "Arzt / krank zu Hause" }),
        entry({ plan_date: TUE, employee_id: "f1", kind: "other_place", place_org_id: "loc-2", label: "Depot Nord" }),
      ],
    });
    expect(at(out, "f1", MON).state).toEqual({ kind: "other_place", label: "Arzt / krank zu Hause", custom: true });
    expect(at(out, "f1", TUE).state).toEqual({ kind: "other_place", label: "Depot Nord", custom: false });
  });

  it("локацию переименовали: у всех её дней живое имя, а не снимок на день записи", () => {
    const { out } = run({
      employees: [flex("f1")],
      placeNames: new Map([["loc-2", "Depot Nordstadt"], ["old-depot", "Köln-Porz"]]),
      entries: [
        // До переименования и после — снимки разные, локация одна.
        entry({ plan_date: MON, employee_id: "f1", kind: "other_place", place_org_id: "loc-2", label: "Depot Nord" }),
        entry({ plan_date: TUE, employee_id: "f1", kind: "other_place", place_org_id: "loc-2", label: "Depot Nordstadt" }),
        // «Своё депо» прежней локации после перевода — тоже по живому имени.
        entry({ plan_date: WED, employee_id: "f1", kind: "own_depot", place_org_id: "old-depot", label: "Köln" }),
      ],
    });
    expect(at(out, "f1", MON).state).toEqual({ kind: "other_place", label: "Depot Nordstadt", custom: false });
    expect(at(out, "f1", TUE).state).toEqual({ kind: "other_place", label: "Depot Nordstadt", custom: false });
    expect(at(out, "f1", WED).state).toEqual({ kind: "other_place", label: "Köln-Porz", custom: false });
  });

  it("локация не читается (нет в справочнике имён) — снимок; вписанное руками место справочник не трогает", () => {
    const { out } = run({
      employees: [flex("f1")],
      placeNames: new Map([["loc-2", "Depot Nordstadt"]]),
      entries: [
        entry({ plan_date: MON, employee_id: "f1", kind: "other_place", place_org_id: "hidden", label: "Depot West" }),
        entry({ plan_date: TUE, employee_id: "f1", kind: "other_place", place_org_id: null, label: "Depot Nord" }),
      ],
    });
    expect(at(out, "f1", MON).state).toEqual({ kind: "other_place", label: "Depot West", custom: false });
    expect(at(out, "f1", TUE).state).toEqual({ kind: "other_place", label: "Depot Nord", custom: true });
  });

  it("запись note — состояние unassigned, note заполнен", () => {
    const n = entry({ plan_date: MON, employee_id: "f1", kind: "note", note: "Schlüssel abholen" });
    const { out } = run({ employees: [flex("f1")], entries: [n] });
    const d = at(out, "f1", MON);
    expect(d.state).toEqual({ kind: "unassigned" });
    expect(d.note).toBe("Schlüssel abholen");
    expect(d.entry).toBe(n);
    expect(d.shadowed).toBe(false);
  });

  it("заметка не меняет состояние: на туре остаётся drives, у места — место", () => {
    const { out } = run({
      employees: [flex("f1"), flex("f2")],
      tours: [tour("t1", "07", "f1")],
      entries: [
        entry({ plan_date: MON, employee_id: "f1", kind: "note", note: "ключи" }),
        entry({ plan_date: MON, employee_id: "f2", kind: "frei", note: "Arzt" }),
      ],
    });
    expect(at(out, "f1", MON).state.kind).toBe("drives");
    expect(at(out, "f1", MON).note).toBe("ключи");
    expect(at(out, "f1", MON).shadowed).toBe(false);
    expect(at(out, "f2", MON).state).toEqual({ kind: "frei" });
    expect(at(out, "f2", MON).note).toBe("Arzt");
  });

  it("человек ушёл 15-го — 16-е outside и не в dayList", () => {
    const { out } = run({ employees: [flex("f1", { employed_until: THU })] });
    expect(at(out, "f1", THU).state).toEqual({ kind: "unassigned" });
    expect(at(out, "f1", FRI).state).toEqual({ kind: "outside" });
    expect(ids(dayList(out, THU).unassigned)).toEqual(["f1"]);
    const fri = dayList(out, FRI);
    expect([...fri.unassigned, ...fri.assigned, ...fri.absent, ...fri.exFlex]).toEqual([]);
  });

  it("ещё не вышел на работу — outside", () => {
    const { out } = run({ employees: [flex("f1", { employed_since: WED })] });
    expect(at(out, "f1", TUE).state).toEqual({ kind: "outside" });
    expect(at(out, "f1", WED).state).toEqual({ kind: "unassigned" });
  });

  it("outside сильнее отпуска и записи", () => {
    const { out } = run({
      employees: [flex("f1", { employed_until: THU })],
      absences: [leave("f1", FRI, null, "vacation")],
      entries: [entry({ plan_date: FRI, employee_id: "f1", kind: "frei" })],
    });
    const d = at(out, "f1", FRI);
    expect(d.state).toEqual({ kind: "outside" });
    expect(d.entry).not.toBeNull();
  });

  it("запись, снятая отменой, не учитывается", () => {
    const { out } = run({
      employees: [emp("e1")],
      entries: [entry({ plan_date: MON, employee_id: "e1", kind: "frei", removed_at: "2026-10-11T12:00:00Z" })],
    });
    expect(out).toEqual([]);
  });

  it("запись курьера из другой локации (нет среди сотрудников) не падает", () => {
    const { out } = run({ employees: [flex("f1")], entries: [entry({ plan_date: MON, employee_id: "stranger", kind: "frei" })] });
    expect(ids(out)).not.toContain("stranger");
  });
});

describe("dayList", () => {
  it("человек ушёл в среду, а записи на чт и пт остались — строки стоят в exFlex, иначе их нечем снять", () => {
    const { out } = run({
      employees: [flex("f1", { employed_until: WED }), flex("f2", { employed_until: WED }), flex("late", { employed_since: FRI })],
      entries: [
        entry({ plan_date: THU, employee_id: "f1", kind: "note", note: "krank bis Fr" }),
        entry({ plan_date: FRI, employee_id: "f1", kind: "other_place", label: "Köln" }),
        // Запись раньше первого рабочего дня — тот же случай с другой стороны.
        entry({ plan_date: THU, employee_id: "late", kind: "frei" }),
      ],
    });
    expect(at(out, "f1", THU).state).toEqual({ kind: "outside" });
    const thu = dayList(out, THU);
    expect(ids(thu.exFlex)).toEqual(["f1", "late"]);
    expect([...thu.unassigned, ...thu.assigned, ...thu.absent]).toEqual([]);
    expect(ids(dayList(out, FRI).exFlex)).toEqual(["f1"]);
    // Ушедший без записи по-прежнему не стоит нигде.
    expect(ids(dayList(out, THU).exFlex)).not.toContain("f2");
    // Пока он работал, он обычный курьер.
    expect(ids(dayList(out, WED).unassigned)).toEqual(["f1", "f2"]);
  });

  it("снята галочка FLEX, запись есть — dayList.exFlex", () => {
    const { out } = run({
      employees: [emp("e1"), flex("f1")],
      entries: [entry({ plan_date: TUE, employee_id: "e1", kind: "frei" })],
    });
    expect(ids(dayList(out, TUE).exFlex)).toEqual(["e1"]);
    expect(ids(dayList(out, TUE).unassigned)).toEqual(["f1"]);
    // В день без записи бывший FLEX в списке не появляется.
    const wed = dayList(out, WED);
    expect(ids([...wed.unassigned, ...wed.assigned, ...wed.absent, ...wed.exFlex])).toEqual(["f1"]);
  });

  it("раскладывает по четырём спискам; отсутствуют — и FLEX, и не FLEX; по имени", () => {
    const { out } = run({
      employees: [
        flex("zed"), flex("anna"), flex("sick-flex"), flex("helper"), emp("ex", { full_name: "Ex" }), emp("ex-sick"), emp("d1"),
      ],
      tours: [tour("t1", "07", "d1")],
      absences: [leave("sick-flex", MON, MON), leave("ex-sick", MON, MON, "vacation")],
      entries: [
        entry({ plan_date: MON, employee_id: "helper", kind: "tour_help", tour_id: "t1", label: "07" }),
        entry({ plan_date: MON, employee_id: "ex", kind: "frei" }),
        entry({ plan_date: MON, employee_id: "ex-sick", kind: "frei" }),
      ],
    });
    const list = dayList(out, MON);
    expect(ids(list.unassigned)).toEqual(["anna", "zed"]);
    expect(ids(list.assigned)).toEqual(["helper"]);
    expect(ids(list.absent)).toEqual(["ex-sick", "sick-flex"]);
    expect(ids(list.exFlex)).toEqual(["ex"]);
  });

  it("порядок имён — по одной локали «de», а не по локали машины: сервер и браузер сортируют одинаково", () => {
    // «Özdemir» / «Ozturk»: в немецкой сортировке Ö идёт как O, в турецкой — отдельной буквой после O.
    // Список пересортировывается и в браузере; без фиксированной локали порядок разошёлся бы с серверным.
    const { out } = run({ employees: [flex("oz", { full_name: "Ozturk" }), flex("oe", { full_name: "Özdemir" }), flex("st", { full_name: "Stan" }), flex("se", { full_name: "Șerban" })] });
    const compare = vi.spyOn(String.prototype, "localeCompare");
    try {
      expect(dayList(out, MON).unassigned.map((d) => d.name)).toEqual(["Özdemir", "Ozturk", "Șerban", "Stan"]);
      expect(compare).toHaveBeenCalled();
      for (const call of compare.mock.calls) expect(call[1]).toBe("de");
    } finally {
      compare.mockRestore();
    }
  });
});

// Что можно сделать с днём курьера — одно правило на «День» и на клетку месячного листа.
describe("courierRowAction", () => {
  it("работает в фирме и не отсутствует — форма; ведёт тур — тоже форма (в ней только заметка)", () => {
    const { out } = run({
      employees: [flex("f1"), flex("f2"), emp("d1")],
      tours: [tour("t1", "07", "f2")],
      entries: [entry({ plan_date: TUE, employee_id: "f1", kind: "frei" })],
    });
    expect(courierRowAction(at(out, "f1", MON))).toBe("form");
    expect(courierRowAction(at(out, "f1", TUE))).toBe("form");
    expect(courierRowAction(at(out, "f2", MON))).toBe("form");
  });

  it("отсутствует: без записи — ничего, с записью — «убрать»", () => {
    const { out } = run({
      employees: [flex("f1"), flex("f2")],
      absences: [leave("f1", MON, TUE, "vacation"), leave("f2", MON, TUE)],
      entries: [entry({ plan_date: MON, employee_id: "f2", kind: "own_depot", place_org_id: ORG, label: "Berlin" })],
    });
    expect(courierRowAction(at(out, "f1", MON))).toBe("none");
    expect(courierRowAction(at(out, "f2", MON))).toBe("remove");
  });

  it("ушёл или ещё не вышел: без записи — ничего, с записью — «убрать»", () => {
    const { out } = run({
      employees: [flex("f1", { employed_until: MON }), flex("f2", { employed_since: FRI })],
      entries: [entry({ plan_date: TUE, employee_id: "f1", kind: "note", note: "krank bis Fr" })],
    });
    expect(courierRowAction(at(out, "f1", TUE))).toBe("remove");
    expect(courierRowAction(at(out, "f1", WED))).toBe("none");
    expect(courierRowAction(at(out, "f2", TUE))).toBe("none");
  });

  it("больше не FLEX: день с записью — «убрать», день без записи — ничего", () => {
    const { out } = run({ employees: [emp("e1")], entries: [entry({ plan_date: TUE, employee_id: "e1", kind: "frei" })] });
    expect(courierRowAction(at(out, "e1", TUE))).toBe("remove");
    expect(courierRowAction(at(out, "e1", WED))).toBe("none");
  });

  it("сходится со списками «Дня»: форма — у «Не распределены» и «Распределены», «убрать» — у остальных двух", () => {
    const { out } = run({
      employees: [flex("zed"), flex("sick-flex"), flex("helper"), emp("ex"), emp("d1"), flex("gone", { employed_until: "2026-10-01" })],
      tours: [tour("t1", "07", "d1")],
      absences: [leave("sick-flex", MON, MON)],
      entries: [
        entry({ plan_date: MON, employee_id: "helper", kind: "tour_help", tour_id: "t1", label: "07" }),
        entry({ plan_date: MON, employee_id: "ex", kind: "frei" }),
        entry({ plan_date: MON, employee_id: "gone", kind: "frei" }),
        entry({ plan_date: MON, employee_id: "sick-flex", kind: "frei" }),
      ],
    });
    const list = dayList(out, MON);
    for (const d of [...list.unassigned, ...list.assigned]) expect(courierRowAction(d)).toBe("form");
    for (const d of [...list.absent, ...list.exFlex]) expect(courierRowAction(d)).toBe("remove");
    const listed = new Set([...list.unassigned, ...list.assigned, ...list.absent, ...list.exFlex]);
    for (const d of out.filter((x) => x.date === MON && !listed.has(x))) expect(courierRowAction(d)).toBe("none");
  });
});

describe("consecutiveRuns", () => {
  it("подряд идущие календарные дни", () => {
    expect(consecutiveRuns(["2026-10-12", "2026-10-13", "2026-10-15"])).toEqual([["2026-10-12", "2026-10-13"], ["2026-10-15"]]);
  });
  it("через границу месяца и года; порядок и повторы не мешают; пусто — пусто", () => {
    expect(consecutiveRuns(["2026-12-31", "2027-01-01"])).toEqual([["2026-12-31", "2027-01-01"]]);
    expect(consecutiveRuns(["2026-10-13", "2026-10-12", "2026-10-13"])).toEqual([["2026-10-12", "2026-10-13"]]);
    expect(consecutiveRuns([])).toEqual([]);
  });
});

describe("offTourDays — дни, которых нет в колонках «Туров»", () => {
  // Пн 12 – вс 18.10.2026.
  const week = ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16", "2026-10-17", "2026-10-18"];
  it("пятидневка — суббота и воскресенье; шестидневка — только воскресенье", () => {
    expect(offTourDays(week, "mon_fri")).toEqual(["2026-10-17", "2026-10-18"]);
    expect(offTourDays(week, "mon_sat")).toEqual(["2026-10-18"]);
  });
  it("праздник колонкой остаётся: правило — только день недели", () => {
    // 3 октября 2026 — суббота и праздник; 25 декабря 2026 — пятница и праздник.
    expect(offTourDays(["2026-12-25"], "mon_fri")).toEqual([]);
  });
});

describe("workdaySet", () => {
  const week = ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16", "2026-10-17", "2026-10-18"];
  it("суббота при mon_fri не рабочая, при mon_sat рабочая; воскресенье — никогда; праздник не рабочий", () => {
    const fri = workdaySet(week, "mon_fri", new Map());
    expect(fri.has("2026-10-16")).toBe(true);
    expect(fri.has("2026-10-17")).toBe(false);
    expect(fri.has("2026-10-18")).toBe(false);
    const sat = workdaySet(week, "mon_sat", new Map());
    expect(sat.has("2026-10-17")).toBe(true);
    expect(sat.has("2026-10-18")).toBe(false);
    const hol = workdaySet(week, "mon_sat", new Map([["2026-10-14", "x"]]));
    expect(hol.has("2026-10-14")).toBe(false);
    expect(hol.has("2026-10-13")).toBe(true);
  });
});

describe("tourDriversByDate", () => {
  it("тур с заболевшим водителем без замены — пустой список на этот день; с заменой — имя замены", () => {
    const { board, workdays } = run({
      employees: [emp("d1", { full_name: "Dora" }), flex("sub", { full_name: "Sub" })],
      tours: [tour("t1", "07", "d1")],
      absences: [leave("d1", TUE, WED)],
      plan: [planEntry({ plan_date: WED, employee_id: "sub", kind: "replacement", tour_id: "t1" })],
    });
    const by = tourDriversByDate(board, workdays);
    expect(by.t1[MON]).toEqual(["Dora"]);
    expect(by.t1[TUE]).toEqual([]);
    expect(by.t1[WED]).toEqual(["Sub"]);
    // Воскресенье: Stammfahrer не ведёт, ключ при этом есть.
    expect(by.t1[SUN]).toEqual([]);
  });
});
