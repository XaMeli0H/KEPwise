import { describe, expect, it } from "vitest";
import { chunk, derivedChanged, scopeQueries, toNumOrNull, updatedHalves } from "./recompute-diff";
import type { Resolved } from "./resolve";

const fresh: Resolved = {
  card_id: "c1", employee_id: "e1", vehicle_id: "v1", resolution: "resolved",
  price_id: "p1", net_price: 1.7719, net_amount: 111.81,
};

describe("derivedChanged", () => {
  it("одинаковые значения — не пишем", () => {
    expect(derivedChanged({ ...fresh }, fresh)).toBe(false);
  });

  it("numeric строкой из PostgREST не считается изменением", () => {
    expect(derivedChanged({ ...fresh, net_price: "1.7719", net_amount: "111.81" }, fresh)).toBe(false);
    expect(derivedChanged({ ...fresh, net_amount: "111.810" }, fresh)).toBe(false);
  });

  it("цена пропала или поменялась — пишем", () => {
    expect(derivedChanged({ ...fresh, net_price: null, net_amount: null, price_id: null }, fresh)).toBe(true);
    expect(derivedChanged({ ...fresh, net_amount: 111.8 }, fresh)).toBe(true);
    expect(derivedChanged(fresh, { ...fresh, net_price: null, net_amount: null, price_id: null })).toBe(true);
  });

  it("сменилась привязка — пишем", () => {
    expect(derivedChanged({ ...fresh, vehicle_id: "v2" }, fresh)).toBe(true);
    expect(derivedChanged({ ...fresh, resolution: "no_holder", employee_id: null }, fresh)).toBe(true);
  });
});

describe("toNumOrNull", () => {
  it("null и пустое — null, строка — число", () => {
    expect(toNumOrNull(null)).toBeNull();
    expect(toNumOrNull(undefined)).toBeNull();
    expect(toNumOrNull("")).toBeNull();
    expect(toNumOrNull("63.10")).toBe(63.1);
    expect(toNumOrNull(0)).toBe(0);
  });
});

describe("chunk", () => {
  it("режет с хвостом и не создаёт пустых кусков", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 20)).toEqual([]);
  });
});

describe("scopeQueries", () => {
  it("пустая область — ни одного запроса", () => {
    expect(scopeQueries({})).toEqual([]);
    expect(scopeQueries({ employeeIds: [], cardNumbers: [null, undefined, "", "   "] })).toEqual([]);
  });

  // Дыра, которую закрывает это измерение: заправка, загруженная когда карты в реестре
  // ещё не было, лежит с card_id = null, и по card_id её не найти — значит, заведение
  // карты файлом не перепривязывало её никогда. Ищем по номеру, как сам резолвер.
  // С 07.10 резолвер находит карту и по второму значению документа (`cardByDocLabel`):
  // фирма завела карту под 2642290, а счёт печатает «Karte: 482856  2642290». Заведение
  // такой карты обязано перепривязать и строки, где номер стоит вторым значением.
  it("номера карт ищутся по card_number_raw и card_label_raw: обрезано по краям, без повторов", () => {
    expect(scopeQueries({ cardNumbers: [" 482682 ", "482682", null, "", "7008 4412 0001"] })).toEqual([
      { column: "card_number_raw", values: ["482682", "7008 4412 0001"] },
      { column: "card_label_raw", values: ["482682", "7008 4412 0001"] },
    ]);
  });

  it("каждое измерение — свой запрос, порядок устойчив", () => {
    const columns = scopeQueries({
      employeeIds: ["e1", "e1"],
      vehicleIds: ["v1"],
      cardIds: ["c1"],
      cardNumbers: ["482682"],
    });
    expect(columns.map((q) => q.column)).toEqual(["employee_id", "vehicle_id", "card_id", "card_number_raw", "card_label_raw"]);
    expect(columns[0].values).toEqual(["e1"]);
  });
});

describe("updatedHalves — половины счёта строк, которые пересчёт привязки ПЕРЕПИСАЛ", () => {
  it("по местному дню заправки, без повторов, по возрастанию", () => {
    expect(updatedHalves([
      { occurred_local: "2026-09-20T08:10" }, { occurred_local: "2026-09-03T07:00" },
      { occurred_local: "2026-09-15T23:59" }, { occurred_local: "2026-10-01T00:05" },
    ])).toEqual(["2026-09-H1", "2026-09-H2", "2026-10-H1"]);
  });
  it("граница половин — 15-е и 16-е; ночь на первое — уже следующий месяц", () => {
    expect(updatedHalves([{ occurred_local: "2026-09-16T00:00" }])).toEqual(["2026-09-H2"]);
    expect(updatedHalves([{ occurred_local: "2026-09-30T23:50" }])).toEqual(["2026-09-H2"]);
  });
  it("ничего не переписано или время испорчено — пусто: второго прохода не будет", () => {
    expect(updatedHalves([])).toEqual([]);
    expect(updatedHalves([{ occurred_local: "когда-то" }, { occurred_local: "" }])).toEqual([]);
  });
});
