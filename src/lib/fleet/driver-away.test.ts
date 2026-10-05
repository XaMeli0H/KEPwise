import { describe, expect, it } from "vitest";
import { awayDay, driverAwayLabel, driverOnDuty, driversAwayOn, type AwayLeaveRow, type AwaySickRow } from "./driver-away";

const TODAY = "2026-10-05";
const leave = (employee_id: string, starts_on: string, ends_on: string, leave_type = "vacation"): AwayLeaveRow => ({
  employee_id,
  starts_on,
  ends_on,
  leave_type,
});
const sick = (employee_id: string, starts_on: string, ends_on: string | null): AwaySickRow => ({ employee_id, starts_on, ends_on });

describe("driversAwayOn", () => {
  it("пусто — никто не отсутствует", () => {
    expect(driversAwayOn([], [], TODAY).size).toBe(0);
  });

  it("отпуск, захвативший сегодня, — «в отпуске по» последний день; границы включительно", () => {
    expect(driversAwayOn([leave("a", "2026-10-01", "2026-10-12")], [], TODAY).get("a")).toEqual({ kind: "vacation", until: "2026-10-12" });
    expect(driversAwayOn([leave("a", TODAY, TODAY)], [], TODAY).get("a")).toEqual({ kind: "vacation", until: TODAY });
  });

  it("отпуск кончился вчера или начнётся завтра — машина на линии", () => {
    expect(driversAwayOn([leave("a", "2026-09-20", "2026-10-04"), leave("b", "2026-10-06", "2026-10-20")], [], TODAY).size).toBe(0);
  });

  it("за свой счёт — тоже отпуск; «другое» — нейтральное «отсутствует» со сроком", () => {
    expect(driversAwayOn([leave("a", TODAY, "2026-10-09", "unpaid")], [], TODAY).get("a")?.kind).toBe("vacation");
    expect(driversAwayOn([leave("a", TODAY, "2026-10-09", "other")], [], TODAY).get("a")).toEqual({
      kind: "absent",
      since: TODAY,
      until: "2026-10-09",
    });
  });

  it("больничный без конца и с концом — «отсутствует» с началом и концом, без причины", () => {
    expect(driversAwayOn([], [sick("a", "2026-10-01", null)], TODAY).get("a")).toEqual({ kind: "absent", since: "2026-10-01", until: null });
    expect(driversAwayOn([], [sick("a", "2026-10-01", TODAY)], TODAY).get("a")).toEqual({ kind: "absent", since: "2026-10-01", until: TODAY });
    expect(driversAwayOn([], [sick("a", "2026-09-01", "2026-10-04")], TODAY).size).toBe(0);
  });

  it("больничный посреди отпуска — сильнее отпуска, в любом порядке строк", () => {
    expect(driversAwayOn([leave("a", "2026-10-01", "2026-10-12")], [sick("a", TODAY, null)], TODAY).get("a")?.kind).toBe("absent");
    expect(
      driversAwayOn([leave("a", "2026-10-01", "2026-10-12", "other"), leave("a", "2026-10-01", "2026-10-20")], [], TODAY).get("a")?.kind,
    ).toBe("absent");
  });

  it("два отсутствия подряд — раннее начало; без даты выхода сильнее любой даты", () => {
    expect(
      driversAwayOn([leave("a", "2026-10-03", "2026-10-08", "other")], [sick("a", "2026-10-01", null)], TODAY).get("a"),
    ).toEqual({ kind: "absent", since: "2026-10-01", until: null });
    expect(
      driversAwayOn([leave("a", "2026-10-03", "2026-10-08", "other")], [sick("a", TODAY, "2026-10-10")], TODAY).get("a"),
    ).toEqual({ kind: "absent", since: "2026-10-03", until: "2026-10-10" });
  });

  it("два отпуска, захвативших сегодня, — самый поздний конец", () => {
    expect(
      driversAwayOn([leave("a", "2026-10-01", "2026-10-20"), leave("a", "2026-10-03", "2026-10-08")], [], TODAY).get("a"),
    ).toEqual({ kind: "vacation", until: "2026-10-20" });
  });
});

describe("driverOnDuty", () => {
  const away = driversAwayOn([leave("a", TODAY, TODAY)], [], TODAY);
  it("без ответственного — не на линии; ответственный в отпуске — не на линии; иначе — на линии", () => {
    expect(driverOnDuty(null, away)).toBe(false);
    expect(driverOnDuty("a", away)).toBe(false);
    expect(driverOnDuty("b", away)).toBe(true);
  });
});

describe("driverAwayLabel — понятно, когда человек вернётся", () => {
  it("отпуск: «по» дату, а в последний день — «сегодня последний день»", () => {
    expect(driverAwayLabel({ kind: "vacation", until: "2026-10-12" }, TODAY)).toEqual({ key: "fleetDriverOnVacation", date: "2026-10-12" });
    expect(driverAwayLabel({ kind: "vacation", until: TODAY }, TODAY)).toEqual({ key: "fleetDriverVacationLastDay" });
  });

  it("отсутствие: только сегодня, по дату, без даты выхода — с начала", () => {
    expect(driverAwayLabel({ kind: "absent", since: TODAY, until: TODAY }, TODAY)).toEqual({ key: "fleetDriverAbsentToday" });
    expect(driverAwayLabel({ kind: "absent", since: "2026-10-01", until: "2026-10-08" }, TODAY)).toEqual({
      key: "fleetDriverAbsentUntil",
      date: "2026-10-08",
    });
    expect(driverAwayLabel({ kind: "absent", since: "2026-10-04", until: null }, TODAY)).toEqual({
      key: "fleetDriverAbsentOpen",
      date: "2026-10-04",
    });
  });
});

describe("awayDay", () => {
  it("в текущем году без года, в другом — с годом", () => {
    expect(awayDay("2026-10-12", TODAY, "de-DE")).toBe("12.10.");
    expect(awayDay("2026-10-12", TODAY, "ru-RU")).toBe("12.10");
    expect(awayDay("2027-01-12", TODAY, "ru-RU")).toBe("12.01.2027");
  });
});

describe("продление отдельной строкой — одна подпись до конца цепочки (QA 05.10, T2)", () => {
  it("отпуск, за ним «за свой счёт» со следующего дня — «в отпуске по» концу второго", () => {
    expect(
      driversAwayOn([leave("a", "2026-10-01", "2026-10-11"), leave("a", "2026-10-12", "2026-10-20", "unpaid")], [], TODAY).get("a"),
    ).toEqual({ kind: "vacation", until: "2026-10-20" });
  });

  it("разрыв в день — цепочка не продолжается", () => {
    expect(driversAwayOn([leave("a", "2026-10-01", "2026-10-11"), leave("a", "2026-10-13", "2026-10-20")], [], TODAY).get("a")).toEqual({
      kind: "vacation",
      until: "2026-10-11",
    });
  });

  it("отпуск, за ним больничный — разные виды, отпуск не продлевается", () => {
    expect(driversAwayOn([leave("a", "2026-10-01", "2026-10-11")], [sick("a", "2026-10-12", null)], TODAY).get("a")).toEqual({
      kind: "vacation",
      until: "2026-10-11",
    });
  });

  it("больничный, за ним продление без даты выхода — «без даты выхода»", () => {
    expect(driversAwayOn([], [sick("a", "2026-10-01", "2026-10-08"), sick("a", "2026-10-09", null)], TODAY).get("a")).toEqual({
      kind: "absent",
      since: "2026-10-01",
      until: null,
    });
  });

  it("будущий период без сегодняшнего — сегодня никто не отсутствует", () => {
    expect(driversAwayOn([leave("a", "2026-10-12", "2026-10-20")], [], TODAY).size).toBe(0);
  });
});
