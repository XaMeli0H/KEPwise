import { describe, expect, it } from "vitest";
import { allowedWarenschadenActions, isWarenschadenClosed } from "./status";

describe("allowedWarenschadenActions", () => {
  it("expected — действий нет, ждём бумагу", () => {
    expect(allowedWarenschadenActions("expected", { hasPaper: false })).toEqual([]);
  });
  it("open — найдено / потеряно / отклонено", () => {
    expect(allowedWarenschadenActions("open", { hasPaper: true })).toEqual(["found", "lost", "rejected"]);
  });
  it("закрытые — только вернуть в работу", () => {
    for (const s of ["found", "lost", "rejected", "no_consequence"] as const) {
      expect(allowedWarenschadenActions(s, { hasPaper: true })).toEqual(["reopen"]);
    }
  });
  it("«без последствий» без бумаги — в поиск не вернуть (искать нечего)", () => {
    expect(allowedWarenschadenActions("no_consequence", { hasPaper: false })).toEqual([]);
    expect(allowedWarenschadenActions("lost", { hasPaper: false })).toEqual(["reopen"]);
  });
});

describe("isWarenschadenClosed", () => {
  it("закрыты четыре итога, expected и open — нет", () => {
    expect(isWarenschadenClosed("found")).toBe(true);
    expect(isWarenschadenClosed("lost")).toBe(true);
    expect(isWarenschadenClosed("rejected")).toBe(true);
    expect(isWarenschadenClosed("no_consequence")).toBe(true);
    expect(isWarenschadenClosed("open")).toBe(false);
    expect(isWarenschadenClosed("expected")).toBe(false);
  });
});
