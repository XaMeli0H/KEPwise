// Итоги по станциям: блок «Станции» на «Аналитике» отвечает на вопрос «где и почём».
// Ошибка здесь не падает и не видна: неверная средняя цена объявит дешёвой станцию, на
// которой просто не заведена договорная цена, — и по ней перестроят маршруты заправок.
import { describe, it, expect } from "vitest";
import { byStation, type StationInput } from "./by-station";

const row = (over: Partial<StationInput> = {}): StationInput => ({
  station_id: "s1",
  liters: 50,
  product: "diesel",
  net_amount: 75,
  voided_at: null,
  station: { short_name: "Wildau", name_raw: "Sprint Tankstelle (AP) - Chausseestr. 1" },
  ...over,
});

describe("byStation", () => {
  it("складывает литры, заправки и деньги по станции", () => {
    const [s] = byStation([row({ liters: 40, net_amount: 60 }), row({ liters: 60, net_amount: 90 })]);
    expect(s.count).toBe(2);
    expect(s.netAmount).toBe(150);
    expect(s.byProduct[0].liters).toBe(100);
    expect(s.byProduct[0].avgNetPrice).toBeCloseTo(1.5, 10);
  });

  it("аннулированная строка вне сумм и вне счётчика", () => {
    // Решение 15: «этой заправки не было» — иначе экран и счёт провайдера разойдутся,
    // и объяснить разницу будет нечем.
    const [s] = byStation([
      row({ liters: 40, net_amount: 60 }),
      row({ liters: 1000, net_amount: 1500, voided_at: "2026-09-18T10:00:00Z" }),
    ]);
    expect(s.count).toBe(1);
    expect(s.netAmount).toBe(60);
    expect(s.byProduct[0].liters).toBe(40);
  });

  it("станция, где остались только аннулированные строки, исчезает", () => {
    // Строка с нулями читалась бы как «заправлялись, но бесплатно».
    expect(byStation([row({ voided_at: "2026-09-18T10:00:00Z" })])).toEqual([]);
  });

  it("средняя цена считается только по строкам с ценой, и их нехватка названа", () => {
    // Строка без цены не должна занижать среднюю: 60 € за 40 л — это 1,50 €/л,
    // а не 60 € / 140 л.
    const [s] = byStation([
      row({ liters: 40, net_amount: 60 }),
      row({ liters: 100, net_amount: null }),
    ]);
    expect(s.byProduct[0].avgNetPrice).toBeCloseTo(1.5, 10);
    expect(s.byProduct[0].liters).toBe(140);
    expect(s.byProduct[0].unpriced).toBe(1);
    expect(s.unpriced).toBe(1);
  });

  it("ни одной цены — средней нет, а не ноль", () => {
    const [s] = byStation([row({ net_amount: null }), row({ net_amount: null })]);
    expect(s.byProduct[0].avgNetPrice).toBeNull();
    expect(s.netAmount).toBe(0);
    expect(s.unpriced).toBe(2);
  });

  it("продукты не складываются и идут в постоянном порядке", () => {
    // Решение 1: литры дизеля и AdBlue — разные литры, общей цифры у них нет.
    const [s] = byStation([
      row({ product: "adblue", liters: 10, net_amount: 8 }),
      row({ product: "diesel", liters: 40, net_amount: 60 }),
    ]);
    expect(s.byProduct.map((p) => p.product)).toEqual(["diesel", "adblue"]);
    expect(s.byProduct[1].liters).toBe(10);
    expect(s.netAmount).toBe(68);
  });

  it("имя — короткое, если оно есть, иначе из файла, иначе пусто", () => {
    const [named] = byStation([row({ station: { short_name: "", name_raw: "Sprint Wildau" } })]);
    expect(named.name).toBe("Sprint Wildau");
    const [blank] = byStation([row({ station: null })]);
    expect(blank.name).toBe("");
  });

  it("имя берётся из первой строки, где оно известно", () => {
    // Короткое имя вписывают руками, и часть строк приходит до этого.
    const [s] = byStation([
      row({ station: { short_name: "", name_raw: "" } }),
      row({ station: { short_name: "Wildau", name_raw: "Sprint Tankstelle" } }),
    ]);
    expect(s.name).toBe("Wildau");
  });

  it("станции идут по деньгам, при равных деньгах — по числу заправок", () => {
    const list = byStation([
      row({ station_id: "small", liters: 10, net_amount: 15, station: { short_name: "B", name_raw: "B" } }),
      row({ station_id: "big", liters: 100, net_amount: 150, station: { short_name: "A", name_raw: "A" } }),
    ]);
    expect(list.map((s) => s.stationId)).toEqual(["big", "small"]);

    const unpriced = byStation([
      row({ station_id: "one", net_amount: null, station: { short_name: "Z", name_raw: "Z" } }),
      row({ station_id: "two", net_amount: null, station: { short_name: "Y", name_raw: "Y" } }),
      row({ station_id: "two", net_amount: null, station: { short_name: "Y", name_raw: "Y" } }),
    ]);
    expect(unpriced.map((s) => s.stationId)).toEqual(["two", "one"]);
  });

  it("пустой список — пустой результат, без выдуманной станции", () => {
    expect(byStation([])).toEqual([]);
  });

  it("сумма не плывёт на длинном списке", () => {
    // float-сложение 176 × 0,07 уезжает за цент; считаем в целых сотых.
    const rows = Array.from({ length: 176 }, () => row({ liters: 1, net_amount: 0.07 }));
    expect(byStation(rows)[0].netAmount).toBe(12.32);
  });
});
