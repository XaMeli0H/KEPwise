import { describe, expect, it } from "vitest";
import { beforeVehicleFloor, liveOrgToday, workDateFloor } from "./work-date";

describe("liveOrgToday — «сегодня» формы, открытой через полночь", () => {
  it("после полуночи по Берлину — уже новый день, хотя сервер прислал вчерашний", () => {
    // 22:30 UTC 17.10 = 00:30 18.10 по Берлину (летнее время).
    expect(liveOrgToday("2026-10-17", "Europe/Berlin", new Date("2026-10-17T22:30:00Z"))).toBe("2026-10-18");
  });

  it("днём — тот же день, что прислал сервер", () => {
    expect(liveOrgToday("2026-10-18", "Europe/Berlin", new Date("2026-10-18T10:00:00Z"))).toBe("2026-10-18");
  });

  it("часы устройства отстают — не раньше дня сервера", () => {
    expect(liveOrgToday("2026-10-18", "Europe/Berlin", new Date("2026-10-17T10:00:00Z"))).toBe("2026-10-18");
  });
});

describe("нижняя граница даты работы — год выпуска машины", () => {
  it("1 января года до года выпуска", () => {
    expect(workDateFloor(2024)).toBe("2023-01-01");
  });

  it("год неизвестен или неправдоподобен — границы нет", () => {
    expect(workDateFloor(null)).toBeNull();
    expect(workDateFloor(undefined)).toBeNull();
    expect(workDateFloor(24)).toBeNull();
    expect(workDateFloor(2024.5)).toBeNull();
  });

  it("опечатка в годе ловится, работа в год до выпуска — нет", () => {
    expect(beforeVehicleFloor("2006-03-01", 2024)).toBe(true);
    expect(beforeVehicleFloor("2023-12-20", 2024)).toBe(false);
    expect(beforeVehicleFloor("2006-03-01", null)).toBe(false);
  });
});
