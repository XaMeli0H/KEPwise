import { describe, expect, it } from "vitest";
import { filterProduct, matchesFilter, parseFilter, productFilter, transactionsHref, type FilterableRow } from "./filters";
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

  it("фильтр «все» не пишется в адрес", () => {
    expect(transactionsHref(resolvePeriod("month", "2026-09-20"))).not.toContain("filter");
    expect(transactionsHref(resolvePeriod("month", "2026-09-20"), "product:diesel")).toContain("filter=product%3Adiesel");
  });
});
