import { describe, expect, it } from "vitest";
import { comparePlates } from "./sort";

describe("сортировка по цифрам госномера", () => {
  it("по числу, а не по буквам района; без цифр — в конец", () => {
    const plates = ["KW BL 200", "KW BL 11", "B-KEP 7", "KW BL 10", "OHNE", "B-KEP 10", "KW BL 100E"];
    expect([...plates].sort(comparePlates)).toEqual([
      "B-KEP 7", "B-KEP 10", "KW BL 10", "KW BL 11", "KW BL 100E", "KW BL 200", "OHNE",
    ]);
  });
});
