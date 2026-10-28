import { describe, expect, it } from "vitest";
import type { ServicePlanItem } from "@/types/database";
import { cents, dueDescriptor, formatQty, goesNegative, qtyStep, qtyValid, partCandidates, partsByCategory, planState, type StockPartOption } from "./repair-ui";

const vehicle = { id: "v1", make: "Ford", model: "Transit", year: 2020, current_odometer: 100_000 };

const opt = (over: Partial<StockPartOption>): StockPartOption => ({
  id: "i",
  name: "Позиция",
  partNumber: "",
  unit: "pcs",
  category: "other",
  balance: 5,
  lastUnitPrice: null,
  nextLot: null,
  nextLotAfter: null,
  compatibleModels: [],
  ...over,
});

const transit = { make: "Ford", model: "Transit", make_key: "ford", model_key: "transit" };
const sprinter = { make: "Mercedes", model: "Sprinter", make_key: "mercedes", model_key: "sprinter" };

describe("goesNegative", () => {
  it("списываете больше, чем на складе — минус; ровно остаток — нет", () => {
    expect(goesNegative(3, 5)).toBe(true);
    expect(goesNegative(3, 3)).toBe(false);
    expect(goesNegative(0, 1)).toBe(true);
    expect(goesNegative(-2, 1)).toBe(true);
  });
});

describe("partCandidates", () => {
  const items = [
    opt({ id: "a", name: "Масло универсальное" }),
    opt({ id: "b", name: "Фильтр Transit", compatibleModels: [transit] }),
    opt({ id: "c", name: "Фильтр Sprinter", compatibleModels: [sprinter] }),
  ];
  it("без запроса — только подходящие и универсальные", () => {
    const r = partCandidates(items, vehicle, "");
    expect(r.fitting.map((i) => i.id).sort()).toEqual(["a", "b"]);
    expect(r.other).toEqual([]);
  });
  it("с запросом — ищет и по остальным, подходящие отдельно", () => {
    const r = partCandidates(items, vehicle, "фильтр");
    expect(r.fitting.map((i) => i.id)).toEqual(["b"]);
    expect(r.other.map((i) => i.id)).toEqual(["c"]);
  });
  it("пустой склад — пустые списки", () => {
    expect(partCandidates([], vehicle, "")).toEqual({ fitting: [], other: [] });
  });
  it("машина без года не теряет позиции с диапазоном годов", () => {
    const ranged = opt({ id: "r", compatibleModels: [{ ...transit, year_from: 2019 }] });
    expect(partCandidates([ranged], { ...vehicle, year: null }, "").fitting).toHaveLength(1);
  });
});

describe("dueDescriptor", () => {
  it("км осталось / просрочено; просрочка по дням тоже", () => {
    expect(dueDescriptor({ state: "due", kmLeft: 300, daysLeft: null })).toEqual({ key: "left_km", n: 300 });
    expect(dueDescriptor({ state: "due", kmLeft: -1200, daysLeft: null })).toEqual({ key: "over_km", n: 1200 });
    expect(dueDescriptor({ state: "due", kmLeft: null, daysLeft: -4 })).toEqual({ key: "over_days", n: 4 });
    expect(dueDescriptor({ state: "due", kmLeft: null, daysLeft: 12 })).toEqual({ key: "left_days", n: 12 });
    expect(dueDescriptor({ state: "not_set", kmLeft: null, daysLeft: null }).key).toBe("not_set");
  });
});

describe("planState", () => {
  const item = (over: Partial<ServicePlanItem>) =>
    ({ id: "p", make_key: "ford", model_key: "transit", archived_at: null, ...over }) as ServicePlanItem;
  it("пункты есть — ok; регламента на модель нет — no_plan; есть, но не подходит — no_fit", () => {
    expect(planState([item({})], vehicle, 2)).toBe("ok");
    expect(planState([], vehicle, 0)).toBe("no_plan");
    expect(planState([item({ make_key: "opel" })], vehicle, 0)).toBe("no_plan");
    expect(planState([item({ year_from: 2019 })], vehicle, 0)).toBe("no_fit");
    expect(planState([item({ archived_at: "2026-01-01" })], vehicle, 0)).toBe("no_plan");
  });
});

describe("cents", () => {
  it("округляет хвосты float", () => {
    expect(cents(0.1 + 0.2)).toBe(0.3);
  });
});

describe("количества", () => {
  it("formatQty: до двух знаков без хвостовых нулей", () => {
    expect(formatQty(4.3, "ru")).toBe("4,3");
    expect(formatQty(0.25, "ru")).toBe("0,25");
    expect(formatQty(2, "ru")).toBe("2");
    expect(formatQty(3, "en")).toBe("3");
  });
  it("qtyValid / qtyStep: литры дробные, штуки и комплекты целые", () => {
    expect(qtyValid("liter", 4.3)).toBe(true);
    expect(qtyValid("liter", 0.25)).toBe(true);
    expect(qtyValid("pcs", 0.5)).toBe(false);
    expect(qtyValid("set", 2)).toBe(true);
    expect(qtyValid("pcs", 0)).toBe(false);
    expect(qtyStep("liter")).toBe("0.01");
    expect(qtyStep("pcs")).toBe("1");
  });
});

describe("partsByCategory", () => {
  it("делит по категориям в порядке экрана склада и не показывает пустые", () => {
    const groups = partsByCategory([
      opt({ id: "a", category: "other" }),
      opt({ id: "b", category: "fluids" }),
      opt({ id: "c", category: "brakes" }),
      opt({ id: "d", category: "fluids" }),
    ]);
    expect(groups.map((g) => g.category)).toEqual(["brakes", "fluids", "other"]);
    expect(groups[1].rows.map((r) => r.id)).toEqual(["b", "d"]);
  });
});

describe("planState: почему список регламента пуст", () => {
  it("машина не выбрана — «выбери машину», а не «регламент не заведён»", () => {
    expect(planState([], null, 0)).toBe("no_vehicle");
  });
  it("у машины нет марки или модели — «укажи марку и модель»", () => {
    expect(planState([], { ...vehicle, make: "", model: "" }, 0)).toBe("no_model");
  });
  it("марка и модель есть, пунктов для них нет — регламент не заведён", () => {
    expect(planState([], vehicle, 0)).toBe("no_plan");
  });
});
