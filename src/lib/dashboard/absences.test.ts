import { describe, it, expect } from "vitest";
import { todayIn } from "@/lib/i18n/datetime";
import { holidaysBetween, type HolidayKey } from "@/lib/scheduling/holidays";
import { dailyAbsences, type AbsenceRow } from "./absences";

// пн 05.10.2026; окно — пн 05.10 … вс 18.10
const TODAY = "2026-10-05";
const noHol = new Map<string, HolidayKey>();
const staff = (...ids: string[]) => ids.map((id) => ({ id, archived_on: null as string | null }));
const run = (rows: AbsenceRow[], employees = staff("a", "b", "c"), holidays = noHol, week: "mon_fri" | "mon_sat" = "mon_fri") =>
  dailyAbsences(rows, employees, TODAY, { week, holidays });
const at = (r: ReturnType<typeof run>, date: string) => r.days.find((d) => d.date === date)!;

describe("dailyAbsences — отсутствующие по дням на 14 дней", () => {
  it("14 дней с сегодня включительно, по возрастанию", () => {
    const r = run([]);
    expect(r.days).toHaveLength(14);
    expect(r.days[0].date).toBe("2026-10-05");
    expect(r.days[13].date).toBe("2026-10-18");
    expect(r.days.every((d) => d.vacation + d.sick + d.other === 0)).toBe(true);
    expect(r.openSick).toBe(false);
  });

  it("считает людей, а не записи; виды стопкой; unpaid и other — в «прочее»", () => {
    const r = run([
      { employee_id: "a", kind: "vacation", starts_on: "2026-10-01", ends_on: "2026-10-07" },
      { employee_id: "b", kind: "unpaid", starts_on: "2026-10-06", ends_on: "2026-10-06" },
      { employee_id: "c", kind: "other", starts_on: "2026-10-06", ends_on: "2026-10-09" },
    ]);
    expect(at(r, "2026-10-05")).toMatchObject({ vacation: 1, sick: 0, other: 0 });
    expect(at(r, "2026-10-06")).toMatchObject({ vacation: 1, sick: 0, other: 2 });
    expect(at(r, "2026-10-08")).toMatchObject({ vacation: 0, sick: 0, other: 1 });
    expect(at(r, "2026-10-10")).toMatchObject({ vacation: 0, sick: 0, other: 0 });
  });

  it("пересекающиеся записи одного человека — один раз, больничный > отпуск > прочее", () => {
    const r = run([
      { employee_id: "a", kind: "vacation", starts_on: "2026-10-05", ends_on: "2026-10-09" },
      { employee_id: "a", kind: "sick", starts_on: "2026-10-07", ends_on: "2026-10-08" },
      { employee_id: "a", kind: "other", starts_on: "2026-10-05", ends_on: "2026-10-12" },
      { employee_id: "a", kind: "vacation", starts_on: "2026-10-05", ends_on: "2026-10-05" },
    ]);
    expect(at(r, "2026-10-05")).toMatchObject({ vacation: 1, sick: 0, other: 0 });
    expect(at(r, "2026-10-07")).toMatchObject({ vacation: 0, sick: 1, other: 0 });
    expect(at(r, "2026-10-12")).toMatchObject({ vacation: 0, sick: 0, other: 1 });
  });

  it("открытый больничный тянется до конца окна и включает сноску", () => {
    const r = run([{ employee_id: "a", kind: "sick", starts_on: "2026-09-20", ends_on: null }]);
    expect(r.days.every((d) => d.sick === 1)).toBe(true);
    expect(r.openSick).toBe(true);
  });

  it("открытый больничный, начавшийся после окна или у человека в архиве, сноску не включает", () => {
    const r = run(
      [
        { employee_id: "a", kind: "sick", starts_on: "2026-10-20", ends_on: null },
        { employee_id: "b", kind: "sick", starts_on: "2026-09-01", ends_on: null },
      ],
      [
        { id: "a", archived_on: null },
        { id: "b", archived_on: "2026-10-01" },
      ],
    );
    expect(r.days.every((d) => d.sick === 0)).toBe(true);
    expect(r.openSick).toBe(false);
  });

  it("человек в архиве не считается с дня архива; неизвестная карточка — не считается вовсе", () => {
    const r = run(
      [
        { employee_id: "gone", kind: "vacation", starts_on: "2026-10-05", ends_on: "2026-10-16" },
        { employee_id: "ghost", kind: "vacation", starts_on: "2026-10-05", ends_on: "2026-10-16" },
      ],
      [{ id: "gone", archived_on: "2026-10-08" }],
    );
    expect(at(r, "2026-10-07").vacation).toBe(1);
    expect(at(r, "2026-10-08").vacation).toBe(0); // день архива
    expect(at(r, "2026-10-16").vacation).toBe(0);
  });

  it("выходные и праздники помечены offDay; суббота рабочая у mon_sat; праздник — с ключом", () => {
    const hol = new Map<string, HolidayKey>([["2026-10-06", "germanUnity"]]);
    const r = run([], staff("a"), hol);
    expect(at(r, "2026-10-05").offDay).toBe(false);
    expect(at(r, "2026-10-06")).toMatchObject({ offDay: true, holiday: "germanUnity" });
    expect(at(r, "2026-10-10").offDay).toBe(true); // сб
    expect(at(r, "2026-10-11").offDay).toBe(true); // вс
    expect(at(r, "2026-10-10").holiday).toBeUndefined();
    const sat = run([], staff("a"), noHol, "mon_sat");
    expect(at(sat, "2026-10-10").offDay).toBe(false);
    expect(at(sat, "2026-10-11").offDay).toBe(true); // воскресенье — всегда
  });

  it("отсутствие в выходной тоже считается: человек в отпуске и в субботу", () => {
    const r = run([{ employee_id: "a", kind: "vacation", starts_on: "2026-10-09", ends_on: "2026-10-12" }]);
    expect(at(r, "2026-10-10")).toMatchObject({ vacation: 1, offDay: true });
  });

  it("провайдер: строк больничных нет — слой больничных пуст, остальные как есть", () => {
    const r = run([{ employee_id: "a", kind: "vacation", starts_on: "2026-10-05", ends_on: "2026-10-05" }]);
    expect(r.days.every((d) => d.sick === 0)).toBe(true);
    expect(r.days[0].vacation).toBe(1);
    expect(r.openSick).toBe(false);
  });

  it("берлинская полночь: окно начинается с «сегодня» в поясе фирмы, а не по UTC", () => {
    // 22:30 UTC 05.10 = 00:30 06.10 в Берлине
    const today = todayIn("Europe/Berlin", new Date("2026-10-05T22:30:00Z"));
    expect(today).toBe("2026-10-06");
    const r = dailyAbsences(
      [{ employee_id: "a", kind: "vacation", starts_on: "2026-10-05", ends_on: "2026-10-05" }],
      staff("a"),
      today,
      { week: "mon_fri", holidays: noHol },
    );
    expect(r.days[0].date).toBe("2026-10-06");
    expect(r.days.every((d) => d.vacation === 0)).toBe(true);
  });
});

// «Все локации» (07.10): праздник — по земле депо сотрудника. Пн 25.05.2026 —
// Pfingstmontag везде; чт 04.06 — Fronleichnam только в BY (депо S), не в NI (H).
describe("dailyAbsences — праздники по депо («Все локации»)", () => {
  const today = "2026-05-25";
  const byOrg = new Map([
    ["H", holidaysBetween(2026, 2027, "NI")],
    ["S", holidaysBetween(2026, 2027, "BY")],
  ]);
  const people = [
    { id: "a", archived_on: null as string | null, orgId: "H" },
    { id: "b", archived_on: null as string | null, orgId: "S" },
  ];
  const runAll = (employees = people, rows: AbsenceRow[] = []) =>
    dailyAbsences(rows, employees, today, { week: "mon_fri", holidays: noHol, holidaysByOrg: byOrg });
  const day = (r: ReturnType<typeof runAll>, date: string) => r.days.find((d) => d.date === date)!;

  it("праздник во всех депо — обычный нерабочий день, без перечня депо", () => {
    expect(day(runAll(), "2026-05-25")).toEqual({ date: "2026-05-25", vacation: 0, sick: 0, other: 0, offDay: true, holiday: "whitMonday" });
  });

  it("праздник не во всех депо — день рабочий, праздник назван с депо; числа не меняются", () => {
    const r = runAll(people, [{ employee_id: "a", kind: "vacation", starts_on: "2026-06-04", ends_on: "2026-06-04" }]);
    expect(day(r, "2026-06-04")).toEqual({
      date: "2026-06-04",
      vacation: 1,
      sick: 0,
      other: 0,
      offDay: false,
      holiday: "corpusChristi",
      holidayOrgs: ["S"],
    });
  });

  it("депо графика — по людям в штате: ушедший из S не тянет праздник S", () => {
    const r = runAll([people[0], { id: "b", archived_on: "2026-05-01", orgId: "S" }]);
    expect(day(r, "2026-06-04")).toEqual({ date: "2026-06-04", vacation: 0, sick: 0, other: 0, offDay: false });
  });

  it("людей нет — депо карты: праздник во всех них общий", () => {
    const onlyS = new Map([["S", byOrg.get("S")!]]);
    const r = dailyAbsences([], [], today, { week: "mon_fri", holidays: noHol, holidaysByOrg: onlyS });
    expect(r.days.find((d) => d.date === "2026-06-04")).toMatchObject({ offDay: true, holiday: "corpusChristi" });
  });
});
