import { describe, expect, it } from "vitest";
import { vehicleStatusAt, vehicleStatusesOnDay, type StatusEvent } from "./status-at";
import { dateIn } from "@/lib/i18n/datetime";

describe("vehicleStatusAt", () => {
  const events: StatusEvent[] = [
    { createdAt: "2026-09-10T09:00:00Z", previousStatus: "active", newStatus: "repair" },
    { createdAt: "2026-09-15T12:00:00Z", previousStatus: "repair", newStatus: "active" },
  ];

  it("момент до всех событий — статус «до» первого события (его previousStatus)", () => {
    expect(vehicleStatusAt(events, "2026-09-01T00:00:00Z", "unknown")).toBe("active");
  });

  it("момент между событиями — статус, выставленный предыдущим событием", () => {
    expect(vehicleStatusAt(events, "2026-09-12T00:00:00Z", "unknown")).toBe("repair");
  });

  it("момент ровно в секунду события — уже его newStatus (граница включительно)", () => {
    expect(vehicleStatusAt(events, "2026-09-10T09:00:00Z", "unknown")).toBe("repair");
  });

  it("пустой список событий — fallback", () => {
    expect(vehicleStatusAt([], "2026-09-10T09:00:00Z", "unknown")).toBe("unknown");
  });

  it("события вперемешку по времени — функция сортирует их сама", () => {
    const shuffled: StatusEvent[] = [events[1], events[0]];
    expect(vehicleStatusAt(shuffled, "2026-09-12T00:00:00Z", "unknown")).toBe("repair");
    expect(vehicleStatusAt(shuffled, "2026-09-20T00:00:00Z", "unknown")).toBe("active");
  });

  // Правило A7: заправка ровно в минуту начала ремонта — уже находка (новый статус),
  // за минуту до — ещё нет. Ради этого функция и вынесена из отчёта на минутную точность.
  it("минута начала ремонта — уже repair, минута до — ещё active", () => {
    const repair: StatusEvent[] = [{ createdAt: "2026-09-10T09:00:00Z", previousStatus: "active", newStatus: "repair" }];
    expect(vehicleStatusAt(repair, "2026-09-10T08:59:00Z", "unknown")).toBe("active");
    expect(vehicleStatusAt(repair, "2026-09-10T09:00:00Z", "unknown")).toBe("repair");
  });

  it("нет before, а у ближайшего следующего не записан previousStatus — fallback", () => {
    const noPrev: StatusEvent[] = [{ createdAt: "2026-09-10T09:00:00Z", previousStatus: null, newStatus: "repair" }];
    expect(vehicleStatusAt(noPrev, "2026-09-01T00:00:00Z", "unknown")).toBe("unknown");
  });
});

describe("vehicleStatusesOnDay", () => {
  const berlin = (iso: string) => dateIn(iso, "Europe/Berlin");
  const ev: StatusEvent[] = [
    { createdAt: "2026-10-05T07:00:00Z", previousStatus: "active", newStatus: "in_maintenance" },
    { createdAt: "2026-10-05T15:00:00Z", previousStatus: "in_maintenance", newStatus: "active" },
    // 00:30 по Берлину 08.10 — в UTC это ещё 07.10.
    { createdAt: "2026-10-07T22:30:00Z", previousStatus: "active", newStatus: "out_of_service" },
  ];

  it("ремонт внутри дня виден, хотя к вечеру машина снова на ходу", () => {
    expect([...vehicleStatusesOnDay(ev, "2026-10-05", berlin, "active")].sort()).toEqual(["active", "in_maintenance"]);
  });

  it("день до событий — статус «до» ближайшего события", () => {
    expect([...vehicleStatusesOnDay(ev, "2026-10-02", berlin, "reserved")]).toEqual(["active"]);
  });

  it("день события считается в поясе фирмы", () => {
    expect([...vehicleStatusesOnDay(ev, "2026-10-07", berlin, "active")]).toEqual(["active"]);
    expect([...vehicleStatusesOnDay(ev, "2026-10-08", berlin, "active")].sort()).toEqual(["active", "out_of_service"]);
    expect([...vehicleStatusesOnDay(ev, "2026-10-09", berlin, "active")]).toEqual(["out_of_service"]);
  });

  it("без событий — текущий статус", () => {
    expect([...vehicleStatusesOnDay([], "2026-10-09", berlin, "in_maintenance")]).toEqual(["in_maintenance"]);
  });

  // Лист «Использование машин» читает события от начала месяца и без верхней границы:
  // события до окна в выборку не попадают — статус дня даёт следующее событие.
  it("в месяце событий нет, позже есть: статус дня — previous_status позднего события", () => {
    const later: StatusEvent[] = [{ createdAt: "2026-11-10T08:00:00Z", previousStatus: "out_of_service", newStatus: "active" }];
    expect([...vehicleStatusesOnDay(later, "2026-10-14", berlin, "active")]).toEqual(["out_of_service"]);
  });

  it("ремонт с июля по сентябрь → в августе W", () => {
    // Июльское событие «начат ремонт» до окна августа не читается; есть только сентябрьское.
    const window: StatusEvent[] = [{ createdAt: "2026-09-03T09:00:00Z", previousStatus: "in_maintenance", newStatus: "active" }];
    for (const day of ["2026-08-03", "2026-08-31"]) {
      expect(vehicleStatusesOnDay(window, day, berlin, "active").has("in_maintenance")).toBe(true);
    }
    expect([...vehicleStatusesOnDay(window, "2026-09-04", berlin, "in_maintenance")]).toEqual(["active"]);
  });
});
