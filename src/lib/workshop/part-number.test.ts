import { describe, expect, it } from "vitest";
import { nextPartNumber, nextPartNumbers, PART_NUMBER_PREFIX } from "./part-number";
import { WORKSHOP_ITEM_CATEGORIES } from "@/types/database";

describe("nextPartNumber — префикс категории + счётчик", () => {
  it("пустой склад — первый номер", () => {
    expect(nextPartNumber("REI", [])).toBe("REI-0001");
  });

  it("максимум хвоста + 1, а не количество: пропуски не переиспользуются", () => {
    expect(nextPartNumber("REI", ["REI-0001", "REI-0007", "REI-0003"])).toBe("REI-0008");
  });

  it("чужие префиксы и номера поставщика счётчик не трогают", () => {
    expect(nextPartNumber("BRE", ["REI-0040", "SW-60", "BRE 0099", "XBRE-0005", "0 986 494 123"])).toBe("BRE-0001");
  });

  it("регистр и пробелы по краям не мешают", () => {
    expect(nextPartNumber("FW", [" fw-0012 "])).toBe("FW-0013");
  });

  it("за 9999 — без обрезки", () => {
    expect(nextPartNumber("SON", ["SON-9999"])).toBe("SON-10000");
  });
});

describe("nextPartNumbers", () => {
  it("номер для каждой категории формы, без снятой «Расходники»", () => {
    const next = nextPartNumbers(["OEL-0002"]);
    expect(Object.keys(next).sort()).toEqual([...WORKSHOP_ITEM_CATEGORIES].sort());
    expect(next.fluids).toBe("OEL-0003");
    expect(next.tires).toBe("REI-0001");
    expect("consumables" in next).toBe(false);
  });

  it("префиксы — как решил владелец, у каждой показанной категории свой", () => {
    const shown = WORKSHOP_ITEM_CATEGORIES.map((c) => PART_NUMBER_PREFIX[c]);
    expect(shown).toEqual(["REI", "BRE", "OEL", "FIL", "FW", "MOT", "ELK", "SON"]);
    expect(new Set(shown).size).toBe(shown.length);
  });
});
