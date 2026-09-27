// Дробные дни отпуска в формате языка (ночной аудит 27.09, S1-M2): сырое
// `String(8.333…)` с точкой в немецкой или русской карточке читается как
// «восемь тысяч». Целые — без запятой, дробные — не больше двух знаков.
import { describe, expect, it } from "vitest";
import { formatDays } from "./datetime";

describe("formatDays", () => {
  it("дробные — запятой там, где так пишут", () => {
    for (const loc of ["de", "ru", "ro", "tr", "pl"]) expect(formatDays(8.3333, loc)).toBe("8,33");
    expect(formatDays(8.3333, "en")).toBe("8.33");
  });

  it("целые — без хвоста, отрицательные — со знаком", () => {
    expect(formatDays(24, "de")).toBe("24");
    expect(formatDays(-2, "ru")).toMatch(/^[-−]2$/);
  });
});
