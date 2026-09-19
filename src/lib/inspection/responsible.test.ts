// Кто отвечал за машину на дату обхода. Чистое правило без базы: именно оно
// решает, чьё имя встанет в историю обходов и в досье машины, а документ,
// назвавший не того человека, хуже документа без имени.
import { describe, it, expect } from "vitest";
import { responsibleOn } from "./query";

const period = (employee_id: string, assigned_at: string, released_at: string | null = null) => ({
  employee_id,
  assigned_at,
  released_at,
});

describe("responsibleOn", () => {
  it("берёт того, кто был закреплён В ЭТОТ день, а не текущего водителя", () => {
    // Иначе смена водителя переписывала бы прошлые обходы задним числом.
    const rows = [
      period("ion", "2026-01-10T08:00:00Z", "2026-05-01T08:00:00Z"),
      period("marius", "2026-05-01T08:00:00Z"),
    ];
    expect(responsibleOn(rows, "2026-03-15")).toBe("ion");
    expect(responsibleOn(rows, "2026-07-20")).toBe("marius");
  });

  it("день начала и день окончания считаются закреплёнными", () => {
    const rows = [period("ion", "2026-01-10T08:00:00Z", "2026-05-01T08:00:00Z")];
    expect(responsibleOn(rows, "2026-01-10")).toBe("ion");
    expect(responsibleOn(rows, "2026-05-01")).toBe("ion");
  });

  it("на дату записи нет — берём последнего известного ДО неё", () => {
    // Решение владельца: показывать последнего известного, а не пустоту.
    const rows = [period("ion", "2026-01-10T08:00:00Z", "2026-02-01T08:00:00Z")];
    expect(responsibleOn(rows, "2026-06-01")).toBe("ion");
  });

  it("обход раньше первого закрепления — никого не выдумываем", () => {
    const rows = [period("ion", "2026-01-10T08:00:00Z")];
    expect(responsibleOn(rows, "2025-12-31")).toBeNull();
  });

  it("машина не была закреплена ни за кем — null", () => {
    expect(responsibleOn([], "2026-03-01")).toBeNull();
  });

  it("при перекрытии периодов берёт начавшийся позже", () => {
    // В данных перекрытия случаются (перенос + ручная правка). Ближе к дню
    // обхода тот, кто сел за руль последним.
    const rows = [
      period("ion", "2026-01-10T08:00:00Z"),
      period("marius", "2026-03-01T08:00:00Z"),
    ];
    expect(responsibleOn(rows, "2026-04-01")).toBe("marius");
  });
});
