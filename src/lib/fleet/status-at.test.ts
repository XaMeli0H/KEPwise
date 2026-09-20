import { describe, expect, it } from "vitest";
import { vehicleStatusAt, type StatusEvent } from "./status-at";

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
