import { describe, expect, it } from "vitest";
import {
  filterProduct,
  matchesFilter,
  matchesQuery,
  parseFilter,
  parseQuery,
  productFilter,
  transactionsHref,
  type FilterableRow,
  type SearchableRow,
} from "./filters";
import { periodFromSearch, resolvePeriod } from "./period";

const row = (over: Partial<FilterableRow> = {}): FilterableRow => ({
  product: "diesel",
  resolution: "resolved",
  voided_at: null,
  ...over,
});

describe("parseFilter", () => {
  it("accepts the four shapes and falls back to all", () => {
    expect(parseFilter("unresolved")).toBe("unresolved");
    expect(parseFilter("voided")).toBe("voided");
    expect(parseFilter("product:adblue")).toBe("product:adblue");
    expect(parseFilter(undefined)).toBe("all");
    expect(parseFilter("product:kerosin")).toBe("all");
    expect(parseFilter("'; drop table")).toBe("all");
  });

  it("filterProduct reads the product back only for a product filter", () => {
    expect(filterProduct(productFilter("electric"))).toBe("electric");
    expect(filterProduct("unresolved")).toBeNull();
  });
});

describe("matchesFilter", () => {
  it("keeps voided rows out of every filter but their own — иначе список и итоги разойдутся", () => {
    const voided = row({ voided_at: "2026-09-10T08:00:00Z", resolution: "no_card" });
    expect(matchesFilter(voided, "all")).toBe(false);
    expect(matchesFilter(voided, "unresolved")).toBe(false);
    expect(matchesFilter(voided, "product:diesel")).toBe(false);
    expect(matchesFilter(voided, "voided")).toBe(true);
    expect(matchesFilter(row(), "voided")).toBe(false);
  });

  it("«без привязки» — всё, кроме resolved и ручной привязки", () => {
    expect(matchesFilter(row({ resolution: "no_card" }), "unresolved")).toBe(true);
    expect(matchesFilter(row({ resolution: "no_holder" }), "unresolved")).toBe(true);
    expect(matchesFilter(row({ resolution: "no_vehicle" }), "unresolved")).toBe(true);
    expect(matchesFilter(row({ resolution: "override" }), "unresolved")).toBe(false);
    expect(matchesFilter(row({ resolution: "resolved" }), "unresolved")).toBe(false);
  });

  it("продукт сравнивается точно", () => {
    expect(matchesFilter(row({ product: "adblue" }), "product:adblue")).toBe(true);
    expect(matchesFilter(row({ product: "diesel" }), "product:adblue")).toBe(false);
  });
});

const searchable = (over: Partial<SearchableRow> = {}): SearchableRow => ({
  card_number_raw: "7008 4412 0001",
  card_label_raw: "KURIER 2",
  employee: { full_name: "Mihai Ionescu" },
  vehicle: { fleet_number: "12", plate_number: "B-KE 1234" },
  station: { short_name: "Wildau", name_raw: "Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau" },
  ...over,
});

describe("parseQuery", () => {
  it("обрезает, складывает в нижний регистр и ограничивает длину", () => {
    expect(parseQuery("  Wildau ")).toBe("wildau");
    expect(parseQuery(undefined)).toBe("");
    expect(parseQuery(null)).toBe("");
    expect(parseQuery("x".repeat(200))).toHaveLength(60);
  });
});

describe("matchesQuery", () => {
  it("пустой поиск не прячет ничего", () => {
    expect(matchesQuery(searchable(), "")).toBe(true);
  });

  it("ищет по карте, водителю, машине и станции — куском и без учёта регистра", () => {
    for (const q of ["kurier", "4412", "ionescu", "b-ke", "12", "wildau", "chausseestr"]) {
      expect(matchesQuery(searchable(), q), q).toBe(true);
    }
    expect(matchesQuery(searchable(), "popescu")).toBe(false);
  });

  // Номер карты в базе с пробелами, а набирают его слитно; то же у госномера.
  it("пробелы внутри значения не мешают: «70084412» и «B-KE1234» находят", () => {
    expect(matchesQuery(searchable(), "70084412")).toBe(true);
    expect(matchesQuery(searchable({ vehicle: { fleet_number: "12", plate_number: "B-KE 1234" } }), "B-KE1234")).toBe(true);
    expect(matchesQuery(searchable(), "kurier2")).toBe(true);
    expect(matchesQuery(searchable(), "70084413")).toBe(false);
  });

  it("пустые поля строки не ломают поиск", () => {
    const bare = searchable({ employee: null, vehicle: null, station: null, card_label_raw: "" });
    expect(matchesQuery(bare, "4412")).toBe(true);
    expect(matchesQuery(bare, "wildau")).toBe(false);
  });
});

describe("transactionsHref", () => {
  it("возвращает адрес, из которого получается ТОТ ЖЕ период", () => {
    for (const preset of ["invoice_1_15", "invoice_16_end", "month", "quarter", "year"] as const) {
      const period = resolvePeriod(preset, "2026-09-20");
      const query = Object.fromEntries(new URLSearchParams(transactionsHref(period).split("?")[1]));
      expect(periodFromSearch(query, "2026-01-01"), preset).toEqual(period);
    }
  });

  it("свой период переживает ссылку целиком", () => {
    const period = resolvePeriod("custom", "2026-09-20", { from: "2026-08-03", to: "2026-08-19" });
    const query = Object.fromEntries(new URLSearchParams(transactionsHref(period, "unresolved").split("?")[1]));
    expect(periodFromSearch(query, "2026-01-01")).toEqual(period);
    expect(query.filter).toBe("unresolved");
  });

  it("поиск переживает смену периода и чипа, пустой в адрес не пишется", () => {
    const period = resolvePeriod("month", "2026-09-20");
    expect(transactionsHref(period, "all", "/fuel/transactions", " Wildau ")).toContain("q=wildau");
    expect(transactionsHref(period, "unresolved", "/fuel/transactions", "wildau")).toContain("filter=unresolved");
    expect(transactionsHref(period, "all", "/fuel/transactions", "   ")).not.toContain("q=");
    expect(transactionsHref(period)).not.toContain("q=");
  });

  it("фильтр «все» не пишется в адрес", () => {
    expect(transactionsHref(resolvePeriod("month", "2026-09-20"))).not.toContain("filter");
    expect(transactionsHref(resolvePeriod("month", "2026-09-20"), "product:diesel")).toContain("filter=product%3Adiesel");
  });
});
