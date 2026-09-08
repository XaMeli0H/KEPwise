import { describe, expect, it } from "vitest";
import { applyCatalogSpelling } from "./catalog";

const catalog = { makes: ["BYD", "Mercedes-Benz"], models: ["Sprinter"] };

describe("applyCatalogSpelling", () => {
  it("pulls a spelling to the one already in the catalog", () => {
    expect(applyCatalogSpelling([{ make: "byd", model: "sprinter" }], catalog)).toEqual([
      { make: "BYD", model: "Sprinter" },
    ]);
    expect(applyCatalogSpelling([{ make: "mercedes benz" }], catalog)).toEqual([
      { make: "Mercedes-Benz" },
    ]);
  });

  it("leaves an unknown name and untouched rows exactly as they are", () => {
    const rows = [{ make: "Zaporozhets" }, { model: "Sprinter" }];
    const out = applyCatalogSpelling(rows, catalog);
    expect(out[0]).toBe(rows[0]); // ничего не менялось — та же ссылка
    expect(out[1]).toEqual({ model: "Sprinter" });
  });

  it("keeps other fields of the row", () => {
    expect(
      applyCatalogSpelling([{ make: "byd", plate_number: "B-KW 1" } as Record<string, string>], catalog),
    ).toEqual([{ make: "BYD", plate_number: "B-KW 1" }]);
  });
});
