// Сторож групп сравнения (§ 5.5 спека, решение 53).
//
// Группа — это ответ на «выше чего именно». Если в неё попадут машины другого
// класса, другого депо или другого продукта, находка будет неопровержима и
// неверна одновременно: человек увидит «выше группы» и не сможет проверить, из
// кого эта группа состояла.
import { describe, expect, it } from "vitest";
import { buildGroups, effectiveDriverId, groupKeyOf, lastYearBound, LAST_YEAR_FACTOR, type GroupVehicle } from "./groups";

const veh = (over: Partial<GroupVehicle> = {}): GroupVehicle => ({
  id: "veh-1",
  make: "Mercedes",
  model: "Sprinter",
  vehicleType: "van",
  locationId: "org-1",
  routeType: "via_depot",
  ...over,
});

describe("groupKeyOf", () => {
  it("марка и модель приводятся к принятому виду: «MB Sprinter» и «Mercedes-Benz Sprinter» — одна группа", () => {
    expect(groupKeyOf(veh({ make: "MB", model: "Sprinter" }), "diesel")).toBe(
      groupKeyOf(veh({ make: "Mercedes-Benz", model: "sprinter" }), "diesel"),
    );
  });

  it("электро и дизель никогда не в одной группе (решение 1)", () => {
    expect(groupKeyOf(veh(), "diesel")).not.toBe(groupKeyOf(veh(), "electric"));
  });

  it("разный тип машины, депо или маршрут — разные группы", () => {
    const base = groupKeyOf(veh(), "diesel");
    expect(groupKeyOf(veh({ vehicleType: "truck_small" }), "diesel")).not.toBe(base);
    expect(groupKeyOf(veh({ locationId: "org-2" }), "diesel")).not.toBe(base);
    expect(groupKeyOf(veh({ routeType: "direct_home" }), "diesel")).not.toBe(base);
  });

  it("маршрут не задан — это своя группа, а не отсутствие группы", () => {
    const key = groupKeyOf(veh({ routeType: null }), "diesel");
    expect(key).not.toBeNull();
    expect(key).not.toBe(groupKeyOf(veh(), "diesel"));
  });

  it("без марки группы нет: сравнение «всех со всеми» — это не группа", () => {
    expect(groupKeyOf(veh({ make: "" }), "diesel")).toBeNull();
    expect(groupKeyOf(veh({ make: null }), "diesel")).toBeNull();
  });

  it("без типа машины или без локации группы нет", () => {
    expect(groupKeyOf(veh({ vehicleType: null }), "diesel")).toBeNull();
    expect(groupKeyOf(veh({ locationId: null }), "diesel")).toBeNull();
  });
});

describe("buildGroups", () => {
  const member = (vehicleId: string, consumption: number, key = "g1") => ({ vehicleId, key, consumption });

  it("группа из четырёх: медиана и граница выброса посчитаны", () => {
    const groups = buildGroups([member("a", 10), member("b", 11), member("c", 12), member("d", 20)]);
    const g = groups.get("g1");
    expect(g?.size).toBe(4);
    expect(g?.median).toBeCloseTo(11.5, 6);
    // Q1 = 10,5; Q3 = 16; IQR = 5,5 → граница 24,25. Выброс 20 её не перешагивает —
    // и это правильно: четыре значения редко дают выброс по Тьюки.
    expect(g?.bound).toBeCloseTo(24.25, 6);
  });

  it("одна машина в группе — границы нет, сравнивать не с кем", () => {
    const g = buildGroups([member("a", 10)]).get("g1");
    expect(g?.size).toBe(1);
    expect(g?.bound).toBeNull();
  });

  it("разные ключи — разные группы, значения не перемешиваются", () => {
    const groups = buildGroups([member("a", 10), member("b", 30, "g2")]);
    expect(groups.get("g1")?.size).toBe(1);
    expect(groups.get("g2")?.median).toBe(30);
  });

  it("одинаковые значения дают границу, равную им самим", () => {
    const g = buildGroups([member("a", 12), member("b", 12), member("c", 12), member("d", 12)]).get("g1");
    expect(g?.bound).toBe(12);
  });
});

describe("effectiveDriverId", () => {
  it("водитель с наибольшим числом дней за период", () => {
    expect(
      effectiveDriverId([
        { employeeId: "emp-1" },
        { employeeId: "emp-2" },
        { employeeId: "emp-1" },
      ]),
    ).toBe("emp-1");
  });

  it("дни без водителя в счёт не идут", () => {
    expect(effectiveDriverId([{ employeeId: null }, { employeeId: null }, { employeeId: "emp-2" }])).toBe("emp-2");
  });

  it("ничья решается по идентификатору: два прогона дают один ответ", () => {
    const days = [{ employeeId: "emp-2" }, { employeeId: "emp-1" }];
    expect(effectiveDriverId(days)).toBe("emp-1");
    expect(effectiveDriverId([...days].reverse())).toBe("emp-1");
  });

  it("никто не вёл — null", () => {
    expect(effectiveDriverId([{ employeeId: null }])).toBeNull();
    expect(effectiveDriverId([])).toBeNull();
  });
});

describe("lastYearBound", () => {
  it("тот же период прошлого года с запасом (решение 53)", () => {
    expect(lastYearBound(10)).toBeCloseTo(10 * LAST_YEAR_FACTOR, 6);
  });

  it("прошлого года нет — границы нет, правило молчит", () => {
    expect(lastYearBound(null)).toBeNull();
    expect(lastYearBound(undefined)).toBeNull();
    expect(lastYearBound(0)).toBeNull();
  });
});
