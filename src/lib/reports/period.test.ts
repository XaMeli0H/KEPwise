import { describe, expect, it } from "vitest";
import { asOfDate, eventInPeriod, stateIntersects } from "./period";

const day = { from: "2026-08-03", to: "2026-08-03" };
const all = { from: null, to: null };

describe("период: события", () => {
  it("вся история — любое событие", () => expect(eventInPeriod("2019-01-01", all)).toBe(true));
  it("день ДТП — только этот день, включительно", () => {
    expect(eventInPeriod("2026-08-03", day)).toBe(true);
    expect(eventInPeriod("2026-08-02", day)).toBe(false);
  });
  it("событие без даты в период не попадает", () => expect(eventInPeriod(null, day)).toBe(false));
  it("метка времени сравнивается по дате", () => expect(eventInPeriod("2026-08-03T23:10:00+02:00", day)).toBe(true));
});

describe("период: состояния", () => {
  it("полис с января по декабрь действует в день ДТП", () => {
    expect(stateIntersects("2026-01-01", "2026-12-31", day)).toBe(true);
  });
  it("бессрочное закрепление с весны действует", () => expect(stateIntersects("2026-04-01", null, day)).toBe(true));
  it("полис кончился накануне — не действует", () => expect(stateIntersects("2025-08-01", "2026-08-02", day)).toBe(false));
  it("без начала — считается с сотворения мира", () => expect(stateIntersects(null, "2026-09-01", day)).toBe(true));
});

describe("факты сводки", () => {
  it("на конец периода, если задан", () => expect(asOfDate(day, "2026-09-15")).toBe("2026-08-03"));
  it("на сегодня, если вся история", () => expect(asOfDate(all, "2026-09-15")).toBe("2026-09-15"));
});
