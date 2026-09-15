import { describe, expect, it } from "vitest";
import { interpolate } from "./interpolate";
import { tFormat } from "./messages";

describe("interpolate", () => {
  it("подставляет все вхождения, не трогает неизвестные и не понимает $-шаблоны", () => {
    expect(interpolate("{n} · {n} · {x} · {date}", { n: 3, date: "10 $'dan $&" })).toBe("3 · 3 · {x} · 10 $'dan $&");
  });
  it("tFormat даёт то же, что interpolate поверх t()", () => {
    expect(tFormat("ru", "rptArchivedSince", { date: "01.03.2026" })).toBe("в архиве с 01.03.2026");
  });
});
